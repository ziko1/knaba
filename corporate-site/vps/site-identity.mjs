import {createHash,createHmac,randomBytes,timingSafeEqual} from 'node:crypto';

const digest=value=>createHash('sha256').update(value).digest('hex');
const hmac=(key,value)=>createHmac('sha256',key).update(value).digest('hex');
const equal=(a,b)=>typeof a==='string'&&typeof b==='string'&&/^[a-f0-9]{64}$/.test(a)&&/^[a-f0-9]{64}$/.test(b)&&timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex'));
const modes=new Set(['DEMO','TEST','PRODUCTION']);
const subject=/^[A-Za-z0-9_-]{1,100}$/;
const code=/^[A-Za-z0-9_-]{43}$/;
export class SiteIdentityError extends Error{constructor(status,code){super(code);this.status=status;this.code=code;}}
const fail=(status,code)=>{throw new SiteIdentityError(status,code);};
export function parseSiteIdentityConfig(raw,origin){
  if(!raw)return null;
  let c;try{if(typeof raw!=='string'||raw.length>4096)throw Error();c=JSON.parse(raw);}catch{throw Error('SITE_IDENTITY_CONFIG_INVALID');}
  if(!c||Object.getPrototypeOf(c)!==Object.prototype||Object.keys(c).sort().join(',')!=='audience,companyId,enabled,environment,issuer,keyId,secret'||c.enabled!==true||!modes.has(c.environment)||typeof c.companyId!=='string'||!subject.test(c.companyId)||typeof c.keyId!=='string'||!subject.test(c.keyId)||typeof c.secret!=='string'||c.secret.length<32||c.secret.length>256)throw Error('SITE_IDENTITY_CONFIG_INVALID');
  for(const key of ['issuer','audience']){let u;try{u=new URL(c[key]);}catch{throw Error('SITE_IDENTITY_CONFIG_INVALID');}if(u.protocol!=='https:'||u.origin!==c[key]||u.username||u.password)throw Error('SITE_IDENTITY_CONFIG_INVALID');}
  if(c.issuer!==origin||c.issuer===c.audience)throw Error('SITE_IDENTITY_CONFIG_INVALID');
  return Object.freeze({...c,scopeHash:digest(JSON.stringify([c.issuer,c.audience,c.companyId,c.environment,c.keyId,c.secret]))});
}
export function siteIdentityCsrf(token){return hmac(token,'KNABA-SITE-IDENTITY-CSRF-v1');}
export function identityRequestSignature(config,path,timestamp,nonce,body){return hmac(config.secret,`KNABA-IDENTITY-v1\n${path}\n${timestamp}\n${nonce}\n${body}`);}
export function identityResponseSignature(config,nonce,status,body){return hmac(config.secret,`KNABA-IDENTITY-RESPONSE-v1\n${nonce}\n${status}\n${body}`);}

/** No browser-supplied email, role or company participates in identity resolution. */
export class SiteIdentityService{
  constructor(db,config,{eligible,now=()=>Date.now()}={}){this.db=db;this.config=config;this.eligible=eligible;this.now=now;}
  current(sessionHash){
    if(!/^[a-f0-9]{64}$/.test(sessionHash??''))return null;
    const u=this.db.prepare('SELECT u.id,u.email,u.disabled,s.expires_at FROM vps_sessions s JOIN vps_users u ON u.id=s.user_id WHERE s.token_hash=?').get(sessionHash);
    return u&&!u.disabled&&u.expires_at>Math.floor(this.now()/1000)&&this.eligible?.(u)?u:null;
  }
  limit(key,limit=12){const bucket=Math.floor(this.now()/60000),id=digest(`identity|${key}|${bucket}`);const row=this.db.prepare('INSERT INTO vps_login_limits(key,attempts,expires_at) VALUES (?,1,?) ON CONFLICT(key) DO UPDATE SET attempts=attempts+1 WHERE attempts<? RETURNING attempts').get(id,(bucket+1)*60,limit);if(!row)fail(429,'RATE_LIMITED');}
  issue(user,purpose,csrf){
    if(!this.config)fail(404,'NOT_FOUND');
    if(!user||!equal(siteIdentityCsrf(user.token),csrf)||!['LINK','LOGIN'].includes(purpose))fail(403,'ACCESS_DENIED');
    const sessionHash=digest(user.token);this.limit(`issue:${user.id}`);
    this.db.exec('BEGIN IMMEDIATE');
    try{
      const current=this.current(sessionHash);if(!current||current.id!==user.id)fail(403,'ACCESS_DENIED');
      const now=Math.floor(this.now()/1000),token=randomBytes(32).toString('base64url');
      this.db.prepare('DELETE FROM site_identity_proofs WHERE expires_at<=?').run(now);
      this.db.prepare('DELETE FROM site_identity_proofs WHERE subject_id=? AND purpose=?').run(user.id,purpose);
      this.db.prepare('INSERT INTO site_identity_proofs(token_hash,subject_id,session_hash,purpose,scope_hash,created_at,expires_at) VALUES(?,?,?,?,?,?,?)').run(digest(token),user.id,sessionHash,purpose,this.config.scopeHash,now,Math.min(now+300,current.expires_at));
      this.db.exec('COMMIT');return {code:token,purpose,expiresAt:new Date(Math.min(now+300,current.expires_at)*1000).toISOString(),issuer:this.config.issuer,audience:this.config.audience,subject:user.id};
    }catch(error){this.db.exec('ROLLBACK');throw error;}
  }
  handle(path,headers,raw){
    const c=this.config;if(!c)fail(404,'NOT_FOUND');
    if(!['/internal/identity/inspect','/internal/identity/consume','/internal/identity/introspect'].includes(path)||typeof raw!=='string'||Buffer.byteLength(raw)>4096)fail(400,'VALIDATION_ERROR');
    const timestamp=headers['x-knaba-identity-timestamp'],nonce=headers['x-knaba-identity-nonce'];
    if(headers['x-knaba-identity-key']!==c.keyId||typeof timestamp!=='string'||!/^\d{13}$/.test(timestamp)||Math.abs(this.now()-Number(timestamp))>30000||typeof nonce!=='string'||!code.test(nonce)||!equal(identityRequestSignature(c,path,timestamp,nonce,raw),headers['x-knaba-identity-signature']))fail(403,'ACCESS_DENIED');
    let status=200,result;
    try{
      this.limit(`service:${c.keyId}`,3000);
      const input=JSON.parse(raw),keys=Object.keys(input).sort().join(',');
      const introspect=path.endsWith('/introspect');
      if(!input||Object.getPrototypeOf(input)!==Object.prototype||keys!==(introspect?'audience,companyId,environment,issuer,sessionHash,subject':'audience,code,companyId,environment,issuer,purpose')||input.issuer!==c.issuer||input.audience!==c.audience||input.companyId!==c.companyId||input.environment!==c.environment)fail(403,'ACCESS_DENIED');
      if(introspect){
        if(typeof input.subject!=='string'||!subject.test(input.subject)||typeof input.sessionHash!=='string'||!/^[a-f0-9]{64}$/.test(input.sessionHash))fail(400,'VALIDATION_ERROR');
        const current=this.current(input.sessionHash);
        result={active:Boolean(current&&current.id===input.subject),issuer:c.issuer,subject:input.subject,sessionHash:input.sessionHash};
      }else{
        if(!code.test(input.code)||!['LINK','LOGIN'].includes(input.purpose))fail(400,'VALIDATION_ERROR');
        this.db.exec('BEGIN IMMEDIATE');
        try{
          const proof=this.db.prepare('SELECT * FROM site_identity_proofs WHERE token_hash=? AND purpose=? AND scope_hash=? AND consumed_at IS NULL AND expires_at>?').get(digest(input.code),input.purpose,c.scopeHash,Math.floor(this.now()/1000));
          const current=proof&&this.current(proof.session_hash);
          if(!proof||!current||current.id!==proof.subject_id)fail(401,'NEEDS_REAUTH');
          if(path.endsWith('/consume')){
            const changed=this.db.prepare('UPDATE site_identity_proofs SET consumed_at=? WHERE token_hash=? AND consumed_at IS NULL').run(Math.floor(this.now()/1000),digest(input.code));
            if(changed.changes!==1)fail(401,'NEEDS_REAUTH');
            this.db.prepare('INSERT INTO portal_audit(id,actor_id,action,entity_id,created_at) VALUES(?,?,?,?,?)').run(randomBytes(18).toString('base64url'),current.id,`identity.${input.purpose.toLowerCase()}_proof_consumed`,current.id,new Date(this.now()).toISOString());
          }
          result={issuer:c.issuer,audience:c.audience,companyId:c.companyId,environment:c.environment,subject:current.id,sessionHash:proof.session_hash,purpose:proof.purpose,expiresAt:new Date(proof.expires_at*1000).toISOString()};
          this.db.exec('COMMIT');
        }catch(error){this.db.exec('ROLLBACK');throw error;}
      }
    }catch(error){status=error instanceof SiteIdentityError?error.status:400;result={code:error instanceof SiteIdentityError?error.code:'VALIDATION_ERROR'};}
    const body=JSON.stringify(result);return {status,body,signature:identityResponseSignature(c,nonce,status,body)};
  }
}
