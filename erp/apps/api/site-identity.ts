import type {Request,Response} from 'express';
import {z} from 'zod';
import {assert,type Actor} from '../../packages/domain/core.ts';
import {AuthService,RateLimiter,csrfFor,hashToken,opaqueToken,openSecret,sameOrigin,sql,validateTotp,type SqlTransaction} from './auth.ts';
import {SiteIdentityClient,proofCode,type SiteIdentityProof} from './site-identity-client.ts';

const privileged=['OWNER','DIRECTOR','OPERATIONS_MANAGER','ACCOUNTANT','BOT_ADMIN','DISPATCHER'];
const inputSchema=z.object({code:proofCode}).strict();
const confirmationSchema=inputSchema.extend({subject:z.string().regex(/^[A-Za-z0-9_-]{1,100}$/),confirm:z.literal(true)}).strict();
const loginSchema=inputSchema.extend({otp:z.string().regex(/^\d{6}$/).optional()}).strict();

/** Explicit proof of two existing accounts. No user creation or email matching. */
export class SiteIdentityService{
 private limiter=new RateLimiter(12,60000);
 constructor(private auth:AuthService,private client:SiteIdentityClient){}
 private get company(){return this.auth.options.companyId;}
 private async actor(req:Request){
  const current=await this.auth.mutation(req);assert(!current.device&&!current.guest,'ACCESS_DENIED');
  assert(!current.actor.roles.some(r=>privileged.includes(r))||current.actor.mfaVerified===true,'NEEDS_REAUTH');
  this.limiter.check(hashToken(`link:${current.actor.userId}`));return current;
 }
 private async currentActor(tx:SqlTransaction,token:string,userId:string):Promise<Actor>{
  const row=(await sql(tx,'SELECT user_id,mfa_verified,created_at FROM auth_sessions WHERE token_hash=$1 AND company_id=$2 AND user_id=$3 AND revoked_at IS NULL AND expires_at>now()',[hashToken(token),this.company,userId])).rows[0];
  assert(row&&this.auth.engine.actorIn,'NEEDS_REAUTH');const actor=await this.auth.engine.actorIn(tx,userId);
  const age=Date.now()-new Date(row.created_at).getTime();assert(!actor.roles.some(r=>privileged.includes(r))||(row.mfa_verified===true&&age>=-30000&&age<=600000),'NEEDS_REAUTH');return actor;
 }
 private scopeParams(){const c=this.client.config;return [this.company,c.issuer,c.environment];}
 async preview(req:Request,input:unknown){await this.actor(req);const {code}=inputSchema.parse(input),p=await this.client.proof(code,'LINK');return {issuer:p.issuer,subject:p.subject,expiresAt:p.expiresAt,audience:p.audience};}
 async link(req:Request,input:unknown){
  const a=await this.actor(req),i=confirmationSchema.parse(input),p=await this.client.proof(i.code,'LINK',true);assert(p.subject===i.subject,'ACCESS_DENIED');
  return this.auth.db.transaction(this.company,a.actor.userId,async tx=>{
   await this.currentActor(tx,a.token,a.actor.userId);
   const old=(await sql(tx,'SELECT user_id,active FROM site_identity_links WHERE company_id=$1 AND issuer=$2 AND environment=$3 AND subject=$4 FOR UPDATE',[...this.scopeParams(),p.subject])).rows[0];
   assert(!old||old.user_id===a.actor.userId,'ACCESS_DENIED',{reason:'IDENTITY_ALREADY_LINKED'});
   const other=(await sql(tx,'SELECT subject FROM site_identity_links WHERE company_id=$1 AND issuer=$2 AND environment=$3 AND user_id=$4 AND subject<>$5 AND active=true',[...this.scopeParams(),a.actor.userId,p.subject])).rows[0];
   assert(!other,'ACCESS_DENIED',{reason:'IDENTITY_ALREADY_LINKED'});
   await sql(tx,'INSERT INTO site_identity_links(company_id,issuer,environment,subject,user_id,active) VALUES($1,$2,$3,$4,$5,true) ON CONFLICT(company_id,issuer,environment,subject) DO UPDATE SET active=true,updated_at=now() WHERE site_identity_links.user_id=EXCLUDED.user_id',[...this.scopeParams(),p.subject,a.actor.userId]);
   await sql(tx,"INSERT INTO audit_log(company_id,actor_id,action,aggregate_kind,aggregate_id,detail) VALUES($1,$2,'SITE_IDENTITY_LINKED','user',$2,$3)",[this.company,a.actor.userId,JSON.stringify({issuer:p.issuer,subject:p.subject,environment:this.client.config.environment})]);
   await tx.event('identity.site_linked',{userId:a.actor.userId,issuer:p.issuer,subject:p.subject});return {linked:true,issuer:p.issuer,subject:p.subject};
  });
 }
 async status(req:Request){const a=await this.auth.authenticate(req);assert(!a.device,'ACCESS_DENIED');const rows=await this.auth.db.query('SELECT subject,active FROM site_identity_links WHERE company_id=$1 AND issuer=$2 AND environment=$3 AND user_id=$4 AND active=true',[...this.scopeParams(),a.actor.userId]);return {enabled:true,issuer:this.client.config.issuer,subject:rows.rows[0]?.subject??null,active:rows.rows[0]?.active===true};}
 async unlink(req:Request,input:unknown){
  z.object({confirm:z.literal(true)}).strict().parse(input);const a=await this.actor(req);
  return this.auth.db.transaction(this.company,a.actor.userId,async tx=>{
   await this.currentActor(tx,a.token,a.actor.userId);
   await sql(tx,'UPDATE site_identity_links SET active=false,updated_at=now() WHERE company_id=$1 AND issuer=$2 AND environment=$3 AND user_id=$4',[...this.scopeParams(),a.actor.userId]);
   await sql(tx,'UPDATE auth_sessions SET revoked_at=now() WHERE company_id=$1 AND user_id=$2 AND site_issuer=$3',[this.company,a.actor.userId,this.client.config.issuer]);
   await sql(tx,"INSERT INTO audit_log(company_id,actor_id,action,aggregate_kind,aggregate_id,detail) VALUES($1,$2,'SITE_IDENTITY_UNLINKED','user',$2,$3)",[this.company,a.actor.userId,JSON.stringify({issuer:this.client.config.issuer})]);
   await tx.event('identity.site_unlinked',{userId:a.actor.userId,issuer:this.client.config.issuer});return {linked:false,reauthenticationRequired:Boolean((await sql(tx,'SELECT site_issuer FROM auth_sessions WHERE token_hash=$1',[hashToken(a.token)])).rows[0]?.site_issuer)};
  });
 }
 async revoke(req:Request,input:unknown){
  const i=z.object({userId:z.string().min(1).max(100),reason:z.string().trim().min(8).max(500),confirm:z.literal(true)}).strict().parse(input),a=await this.actor(req);
  assert(a.actor.roles.includes('OWNER')&&a.actor.permissions.includes('identity.manage'),'ACCESS_DENIED');
  return this.auth.db.transaction(this.company,a.actor.userId,async tx=>{
   const current=await this.currentActor(tx,a.token,a.actor.userId);assert(current.roles.includes('OWNER')&&current.permissions.includes('identity.manage'),'ACCESS_DENIED');await tx.get('user',i.userId);
   await sql(tx,'UPDATE site_identity_links SET active=false,updated_at=now() WHERE company_id=$1 AND issuer=$2 AND environment=$3 AND user_id=$4',[...this.scopeParams(),i.userId]);
   await sql(tx,'UPDATE auth_sessions SET revoked_at=now() WHERE company_id=$1 AND user_id=$2 AND site_issuer=$3',[this.company,i.userId,this.client.config.issuer]);
   await sql(tx,"INSERT INTO audit_log(company_id,actor_id,action,aggregate_kind,aggregate_id,detail) VALUES($1,$2,'SITE_IDENTITY_REVOKED','user',$3,$4)",[this.company,a.actor.userId,i.userId,JSON.stringify({issuer:this.client.config.issuer,reason:i.reason})]);
   await tx.event('identity.site_revoked',{userId:i.userId,issuer:this.client.config.issuer});return {revoked:true};
  });
 }
 private async mapping(p:SiteIdentityProof){const link=(await this.auth.db.query('SELECT user_id FROM site_identity_links WHERE company_id=$1 AND issuer=$2 AND environment=$3 AND subject=$4 AND active=true',[...this.scopeParams(),p.subject])).rows[0];assert(link,'NEEDS_REAUTH');return String(link.user_id);}
 async login(req:Request,res:Response,input:unknown){
  sameOrigin(req,this.auth.options.publicOrigin);assert(req.get('origin')===this.auth.options.publicOrigin,'ACCESS_DENIED');const i=loginSchema.parse(input);this.limiter.check(hashToken(`login:${req.ip??'unknown'}`));
  const inspected=await this.client.proof(i.code,'LOGIN'),userId=await this.mapping(inspected);
  const actor=await this.auth.engine.getActor(userId,this.company);
  const credentials=(await this.auth.db.query('SELECT password_hash,totp_secret,totp_last_counter FROM auth_credentials WHERE user_id=$1 AND company_id=$2',[userId,this.company])).rows[0];
  assert(credentials,'NEEDS_REAUTH');let counter:number|null=null;
  if(credentials.totp_secret){counter=validateTotp(openSecret(credentials.totp_secret,this.auth.options.encryptionKey),i.otp??'');assert(counter!==null&&counter>Number(credentials.totp_last_counter),'NEEDS_REAUTH');}
  else assert(!actor.roles.some(r=>privileged.includes(r)),'NEEDS_REAUTH');
  const consumed=await this.client.proof(i.code,'LOGIN',true);
  assert(consumed.subject===inspected.subject&&consumed.sessionHash===inspected.sessionHash,'NEEDS_REAUTH');
  const session=await this.auth.db.transaction(this.company,userId,async tx=>{
   assert(this.auth.engine.actorIn,'MISSING_CONFIGURATION');const current=await this.auth.engine.actorIn(tx,userId);
   const link=(await sql(tx,'SELECT user_id FROM site_identity_links WHERE company_id=$1 AND issuer=$2 AND environment=$3 AND subject=$4 AND active=true FOR UPDATE',[...this.scopeParams(),consumed.subject])).rows[0];assert(link?.user_id===userId,'NEEDS_REAUTH');
   const fresh=(await sql(tx,'SELECT password_hash,totp_secret,totp_last_counter FROM auth_credentials WHERE user_id=$1 AND company_id=$2 FOR UPDATE',[userId,this.company])).rows[0];
   assert(fresh&&fresh.password_hash===credentials.password_hash&&fresh.totp_secret===credentials.totp_secret,'NEEDS_REAUTH');
   if(counter!==null){const updated=await sql(tx,'UPDATE auth_credentials SET totp_last_counter=$3 WHERE user_id=$1 AND company_id=$2 AND totp_last_counter<$3 RETURNING user_id',[userId,this.company,counter]);assert(updated.rows.length===1,'NEEDS_REAUTH');}
   else assert(!current.roles.some(r=>privileged.includes(r))&&!fresh.totp_secret,'NEEDS_REAUTH');
   await sql(tx,"DELETE FROM site_identity_consumptions WHERE company_id=$1 AND created_at<now()-interval '1 day'",[this.company]);
   const inserted=await sql(tx,'INSERT INTO site_identity_consumptions(company_id,proof_hash,user_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING proof_hash',[this.company,hashToken(i.code),userId]);assert(inserted.rows.length===1,'NEEDS_REAUTH');
   const token=opaqueToken(),expiresAt=new Date(Date.now()+8*3600000).toISOString();
   await sql(tx,'INSERT INTO auth_sessions(token_hash,user_id,company_id,expires_at,mfa_verified,site_issuer,site_subject,site_session_hash,site_scope_hash) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',[hashToken(token),userId,this.company,expiresAt,counter!==null,consumed.issuer,consumed.subject,consumed.sessionHash,this.client.config.scopeHash]);
   await sql(tx,"INSERT INTO audit_log(company_id,actor_id,action,aggregate_kind,aggregate_id,detail) VALUES($1,$2,'SITE_IDENTITY_LOGIN','user',$2,$3)",[this.company,userId,JSON.stringify({issuer:consumed.issuer})]);
   return {token,expiresAt,actor:{...current,mfaVerified:counter!==null}};
  });
  this.auth.cookie(res,session.token);return {actor:session.actor,user:await this.auth.profile(session.actor),csrfToken:csrfFor(session.token),expiresAt:session.expiresAt,mode:this.auth.options.appMode};
 }
}
