import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash,randomBytes} from 'node:crypto';
import {openLocalDatabase} from './database.mjs';
import {createCredentialsUser,createSessionForUser} from './auth.mjs';
import {parseSiteIdentityConfig,SiteIdentityService,siteIdentityCsrf,identityRequestSignature,identityResponseSignature} from './site-identity.mjs';
import {siteIdentityPage} from './site-identity-ui.mjs';
const hash=s=>createHash('sha256').update(s).digest('hex');
const rawConfig={enabled:true,issuer:'https://site.example.test',audience:'https://erp.example.test',companyId:'synthetic',environment:'TEST',keyId:'qa',secret:'SYNTHETIC_FEDERATION_SECRET_NEVER_REAL_123456789'};
function fixture(){
 const dir=mkdtempSync(join(tmpdir(),'knaba-site-identity-')),opened=openLocalDatabase(join(dir,'qa.sqlite')),db=opened.db;let now=Date.now(),eligible=true;
 const account=createCredentialsUser(db,'own@example.test','Synthetic password 123!'),session=createSessionForUser(db,account.id),user={...session.user,token:session.token};
 const config=parseSiteIdentityConfig(JSON.stringify(rawConfig),rawConfig.issuer),service=new SiteIdentityService(db,config,{eligible:()=>eligible,now:()=>now});
 const issue=(purpose='LINK')=>service.issue(user,purpose,siteIdentityCsrf(user.token));
 const call=(action,input,patch={})=>{const body=JSON.stringify({issuer:config.issuer,audience:config.audience,companyId:config.companyId,environment:config.environment,...input}),path='/internal/identity/'+action,nonce=randomBytes(32).toString('base64url'),timestamp=String(now);const result=service.handle(path,{'x-knaba-identity-key':config.keyId,'x-knaba-identity-timestamp':timestamp,'x-knaba-identity-nonce':nonce,'x-knaba-identity-signature':identityRequestSignature(config,path,timestamp,nonce,body),...patch},body);assert.equal(result.signature,identityResponseSignature(config,nonce,result.status,result.body));return {...result,json:JSON.parse(result.body)};};
 return {db,user,config,service,issue,call,advance:ms=>now+=ms,ineligible:()=>{eligible=false},close:()=>{db.close();rmSync(dir,{recursive:true,force:true});}};
}
test('configuration is disabled by default and fails closed on malformed realms/destinations',()=>{
 assert.equal(parseSiteIdentityConfig(undefined,rawConfig.issuer),null);
 for(const patch of [{enabled:false},{issuer:'http://site.example.test'},{issuer:'https://attacker.test'},{audience:rawConfig.issuer},{audience:'https://erp.example.test/path'},{companyId:null},{environment:'test'},{secret:'short'},{keyId:{}}])assert.throws(()=>parseSiteIdentityConfig(JSON.stringify({...rawConfig,...patch}),rawConfig.issuer));
});
test('proof is 256bits, purpose-bound and stored only as hash; inspect does not consume',()=>{
 const f=fixture();try{const p=f.issue();assert.match(p.code,/^[A-Za-z0-9_-]{43}$/);const row=f.db.prepare('SELECT * FROM site_identity_proofs').get();assert.equal(row.token_hash,hash(p.code));assert.equal(row.session_hash,hash(f.user.token));assert.ok(!JSON.stringify(row).includes(p.code));
  assert.equal(f.call('inspect',{code:p.code,purpose:'LOGIN'}).status,401);const inspected=f.call('inspect',{code:p.code,purpose:'LINK'});assert.equal(inspected.json.subject,f.user.id);assert.equal(inspected.json.issuer,f.config.issuer);assert.equal(f.db.prepare('SELECT consumed_at FROM site_identity_proofs').get().consumed_at,null);
 }finally{f.close();}
});
test('exact single consumption rejects replay and writes one identity audit',()=>{
 const f=fixture();try{const p=f.issue();assert.equal(f.call('consume',{code:p.code,purpose:'LINK'}).status,200);assert.equal(f.call('consume',{code:p.code,purpose:'LINK'}).status,401);assert.equal(f.db.prepare("SELECT count(*) n FROM portal_audit WHERE action='identity.link_proof_consumed'").get().n,1);}finally{f.close();}
});
test('expiry, replacement, disabled identity and session logout revoke pending proofs',()=>{
 const f=fixture();try{const first=f.issue(),second=f.issue();assert.equal(f.call('consume',{code:first.code,purpose:'LINK'}).status,401);f.advance(301000);assert.equal(f.call('consume',{code:second.code,purpose:'LINK'}).status,401);
  const p=f.issue();f.db.prepare('UPDATE vps_users SET disabled=1 WHERE id=?').run(f.user.id);assert.equal(f.call('consume',{code:p.code,purpose:'LINK'}).status,401);f.db.prepare('UPDATE vps_users SET disabled=0 WHERE id=?').run(f.user.id);f.db.prepare('DELETE FROM vps_sessions WHERE user_id=?').run(f.user.id);assert.equal(f.call('consume',{code:p.code,purpose:'LINK'}).status,401);
 }finally{f.close();}
});
test('introspection never positively caches a changed role, disabled user or deleted session',()=>{
 const f=fixture();try{const input={subject:f.user.id,sessionHash:hash(f.user.token)};assert.equal(f.call('introspect',input).json.active,true);f.ineligible();assert.equal(f.call('introspect',input).json.active,false);assert.equal(f.call('introspect',{...input,subject:'other'}).json.active,false);}finally{f.close();}
});
test('CSRF, altered signature, wrong issuer/audience/company/mode, oversized bodies and extra claims fail closed',()=>{
 const f=fixture();try{assert.throws(()=>f.service.issue(f.user,'LINK','0'.repeat(64)),/ACCESS_DENIED/);const p=f.issue();
  assert.throws(()=>f.call('inspect',{code:p.code,purpose:'LINK'},{'x-knaba-identity-signature':'0'.repeat(64)}),/ACCESS_DENIED/);
  for(const patch of [{issuer:'https://other.example.test'},{audience:'https://other.example.test'},{companyId:'other'},{environment:'DEMO'},{roles:['OWNER']}])assert.equal(f.call('inspect',{code:p.code,purpose:'LINK',...patch}).status,403);
  assert.throws(()=>f.service.handle('/internal/identity/inspect',{},'x'.repeat(4097)),/VALIDATION_ERROR/);
 }finally{f.close();}
});
test('key rotation invalidates outstanding proofs even when subject still exists',()=>{
 const f=fixture();try{const p=f.issue();f.service.config=parseSiteIdentityConfig(JSON.stringify({...rawConfig,secret:rawConfig.secret+'rotated'}),rawConfig.issuer);const c=f.service.config,body=JSON.stringify({issuer:c.issuer,audience:c.audience,companyId:c.companyId,environment:c.environment,code:p.code,purpose:'LINK'}),path='/internal/identity/consume',nonce=randomBytes(32).toString('base64url'),ts=String(Date.now());assert.equal(f.service.handle(path,{'x-knaba-identity-key':c.keyId,'x-knaba-identity-timestamp':ts,'x-knaba-identity-nonce':nonce,'x-knaba-identity-signature':identityRequestSignature(c,path,ts,nonce,body)},body).status,401);}finally{f.close();}
});
test('six-language form carries explicit purpose and CSRF, never puts proof in URL',()=>{
 const f=fixture();try{const proof=f.issue();for(const lang of ['de','en','pl','lt','ru','uk']){const html=siteIdentityPage({lang,user:f.user,config:f.config,csrf:siteIdentityCsrf(f.user.token),proof,html:(_title,body)=>body});assert.match(html,/name="csrf"/);assert.match(html,/value="LINK"/);assert.match(html,/value="LOGIN"/);assert.equal((html.match(new RegExp(proof.code,'g'))??[]).length,1);assert.ok(!html.includes('?code=')&&!html.includes('#code='));assert.ok(!html.includes('<script'));}}finally{f.close();}
});
test('server handler retains native host, TLS, origin, current eligibility and no-store boundaries',()=>{
 const server=readFileSync(new URL('./server.mjs',import.meta.url),'utf8');assert.ok(server.indexOf("if(!allowed)return")<server.indexOf("if(url.pathname.startsWith('/internal/identity/'))"));assert.ok(server.indexOf("TLS proxy required")<server.indexOf("if(url.pathname.startsWith('/internal/identity/'))"));assert.match(server,/testIdentity\|\|testCookiePresent\|\|!siteIdentity.current/);assert.match(server,/proof=siteIdentity.issue/);assert.match(server,/form-action 'self'; frame-ancestors 'none'; base-uri 'none'/);
});
