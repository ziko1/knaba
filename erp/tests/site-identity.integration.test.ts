import {afterAll,afterEach,beforeAll,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import type {Request,Response} from 'express';
import * as OTPAuth from 'otpauth';
import {Database} from '../apps/api/database.ts';
import {Engine} from '../apps/api/engine.ts';
import {AuthService,csrfFor,hashPassword,hashToken,sealSecret} from '../apps/api/auth.ts';
import {SiteIdentityService} from '../apps/api/site-identity.ts';
import {parseSiteIdentityConfig} from '../apps/api/site-identity-client.ts';

// Real SQLite and PostgreSQL with injected in-process transport, not live HTTPS.
const postgres=process.env.DATABASE_URL?describe:describe.skip;
const issuer='https://site.example.test',audience='https://erp.example.test',secret='SYNTHETIC_IDENTITY_INTEGRATION_SECRET_123456789',encryptionKey='SYNTHETIC_IDENTITY_ENCRYPTION_KEY_123456789';
const cleanups:Array<()=>void>=[];
function req(token?:string,extra:Record<string,string>={}){const headers={origin:audience,...(token?{cookie:`knaba_session=${token}`,'x-csrf-token':csrfFor(token)}:{}),...extra};return {ip:'192.0.2.12',get:(name:string)=>headers[name.toLowerCase() as keyof typeof headers]} as unknown as Request;}
function response(){let token='';return {response:{cookie(_name:string,value:string){token=value;}} as unknown as Response,token:()=>token};}
postgres('site identity enrollment, session revocation and tenant isolation on real databases',()=>{
 let db:Database,siteModule:any,databaseModule:any,siteAuth:any;
 beforeAll(async()=>{siteModule=await import(new URL('../../corporate-site/vps/site-identity.mjs',import.meta.url).href);databaseModule=await import(new URL('../../corporate-site/vps/database.mjs',import.meta.url).href);siteAuth=await import(new URL('../../corporate-site/vps/auth.mjs',import.meta.url).href);db=new Database();await db.migrate();});
 afterEach(()=>{for(const cleanup of cleanups.splice(0))cleanup();});afterAll(()=>db?.close());
 async function fixture(roles=['EMPLOYEE']){
  const company='identity-'+randomUUID(),directory=mkdtempSync(join(tmpdir(),'knaba-identity-pg-')),sqlite=databaseModule.openLocalDatabase(join(directory,'site.sqlite')).db;cleanups.push(()=>{sqlite.close();rmSync(directory,{recursive:true,force:true});});
  const native=siteAuth.createCredentialsUser(sqlite,'site@example.test','Synthetic site password!'),siteSession=siteAuth.createSessionForUser(sqlite,native.id),user={...native,token:siteSession.token};
  const raw={enabled:true,issuer,audience,companyId:company,environment:'TEST',keyId:'test',secret},site=new siteModule.SiteIdentityService(sqlite,siteModule.parseSiteIdentityConfig(JSON.stringify(raw),issuer),{eligible:()=>true});
  const fetcher:typeof fetch=async(url,options)=>{const result=site.handle(new URL(String(url)).pathname,Object.fromEntries(new Headers(options?.headers)),options?.body);return new Response(result.body,{status:result.status,headers:{'X-Knaba-Identity-Response':result.signature}});};
  const engine=new Engine(db,'TEST'),auth=new AuthService(db,engine,{companyId:company,appMode:'TEST',publicOrigin:audience,encryptionKey,siteIdentity:parseSiteIdentityConfig(JSON.stringify(raw),company,'TEST',audience),siteIdentityFetch:fetcher});
  await db.transaction(company,'SYNTHETIC_IDENTITY_FIXTURE',async tx=>{await tx.add('company',{operatingMode:'TEST',synthetic:true},company);for(const id of ['erp-user','other-user','owner'])await tx.add('user',{name:'Synthetic '+id,email:id+'@different.example.test',roles:id==='owner'?['OWNER']:roles,permissions:id==='owner'?['identity.manage']:[],active:true,siteIds:[],customerIds:[],warehouseIds:[]},id);});
  const password=await hashPassword('Synthetic ERP password!');for(const id of ['erp-user','other-user','owner'])await db.query('INSERT INTO auth_credentials(user_id,company_id,password_hash,totp_last_counter) VALUES($1,$2,$3,-1)',[id,company,password]);
  const session=await auth.createSession('erp-user',false,roles.includes('OWNER')),other=await auth.createSession('other-user'),owner=await auth.createSession('owner',false,true),service=new SiteIdentityService(auth,auth.siteIdentityClient!);
  const issue=(purpose:'LINK'|'LOGIN')=>site.issue(user,purpose,siteModule.siteIdentityCsrf(user.token)).code;
  const link=async()=>service.link(req(session.token),{code:issue('LINK'),subject:user.id,confirm:true});
  const login=async(otp?:string)=>{const res=response(),data=await service.login(req(),res.response,{code:issue('LOGIN'),...(otp?{otp}:{})});return {data,token:res.token()};};
  return {company,sqlite,user,auth,service,session,other,owner,issue,link,login,engine,site,raw,fetcher};
 }
 it('links only explicit existing accounts, no email match or inferred privileges; replay has one effect',async()=>{
  const f=await fixture(),code=f.issue('LINK');const preview=await f.service.preview(req(f.session.token),{code});expect(preview).toMatchObject({subject:f.user.id,issuer});const linked=await f.service.link(req(f.session.token),{code,subject:f.user.id,confirm:true});expect(linked.linked).toBe(true);await expect(f.service.link(req(f.session.token),{code,subject:f.user.id,confirm:true})).rejects.toMatchObject({code:'NEEDS_REAUTH'});
  const mapping=(await db.query('SELECT * FROM site_identity_links WHERE company_id=$1',[f.company])).rows;expect(mapping).toHaveLength(1);expect(mapping[0]!.user_id).toBe('erp-user');const signed=await f.login();expect(signed.data.actor.roles).toEqual(['EMPLOYEE']);expect(signed.data.actor.mfaVerified).toBe(false);expect(signed.data.user.email).toBe('erp-user@different.example.test');
 });
 it('requires current ERP cookie/CSRF and does not link a raw device bearer or a foreign subject',async()=>{
  const f=await fixture();for(const request of [req(),req(f.session.token,{'x-csrf-token':'wrong'}),req(f.session.token,{origin:'https://evil.test'})])await expect(f.service.preview(request,{code:f.issue('LINK')})).rejects.toBeDefined();await expect(f.service.link(req(f.session.token),{code:f.issue('LINK'),subject:'OTHER',confirm:true})).rejects.toMatchObject({code:'ACCESS_DENIED'});expect((await db.query('SELECT * FROM site_identity_links WHERE company_id=$1',[f.company])).rows).toHaveLength(0);
 });
 it('concurrent redemption cannot bind one site identity to two ERP users',async()=>{
  const f=await fixture(),code=f.issue('LINK');const results=await Promise.allSettled([f.service.link(req(f.session.token),{code,subject:f.user.id,confirm:true}),f.service.link(req(f.other.token),{code,subject:f.user.id,confirm:true})]);expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1);expect((await db.query('SELECT * FROM site_identity_links WHERE company_id=$1',[f.company])).rows).toHaveLength(1);
 });
 it('refuses silent rebinding even with a fresh proof of another authenticated ERP account',async()=>{
  const f=await fixture();await f.link();await expect(f.service.link(req(f.other.token),{code:f.issue('LINK'),subject:f.user.id,confirm:true})).rejects.toMatchObject({code:'ACCESS_DENIED'});expect((await db.query('SELECT user_id FROM site_identity_links WHERE company_id=$1',[f.company])).rows[0]!.user_id).toBe('erp-user');
 });
 it('site logout invalidates the very next ERP request, and weak fallback remains unavailable',async()=>{
  const f=await fixture();await f.link();const login=await f.login();expect((await f.auth.authenticate(req(login.token))).actor.userId).toBe('erp-user');f.sqlite.prepare('DELETE FROM vps_sessions WHERE user_id=?').run(f.user.id);await expect(f.auth.authenticate(req(login.token))).rejects.toMatchObject({code:'NEEDS_REAUTH'});expect((await f.auth.authenticate(req(f.session.token))).actor.userId).toBe('erp-user');
 });
 it('self unlink revokes dependent sessions and rejects login until explicit link is restored',async()=>{
  const f=await fixture();await f.link();const login=await f.login();await f.service.unlink(req(f.session.token),{confirm:true});await expect(f.auth.authenticate(req(login.token))).rejects.toMatchObject({code:'NEEDS_REAUTH'});await expect(f.login()).rejects.toMatchObject({code:'NEEDS_REAUTH'});await f.link();expect((await f.login()).data.actor.userId).toBe('erp-user');
 });
 it('a newly linked subject is reported active despite older retained inactive links',async()=>{
  const f=await fixture();await f.link();await f.service.unlink(req(f.session.token),{confirm:true});
  const native=siteAuth.createCredentialsUser(f.sqlite,'new-site@example.test','Synthetic new site password!'),session=siteAuth.createSessionForUser(f.sqlite,native.id),user={...native,token:session.token};
  const issue=(purpose:'LINK'|'LOGIN')=>f.site.issue(user,purpose,siteModule.siteIdentityCsrf(user.token)).code;
  await f.service.link(req(f.session.token),{code:issue('LINK'),subject:user.id,confirm:true});
  expect(await f.service.status(req(f.session.token))).toMatchObject({active:true,subject:user.id});
  const res=response();await f.service.login(req(),res.response,{code:issue('LOGIN')});await f.service.unlink(req(f.session.token),{confirm:true});
  expect(await f.service.status(req(f.session.token))).toMatchObject({active:false,subject:null});await expect(f.auth.authenticate(req(res.token()))).rejects.toMatchObject({code:'NEEDS_REAUTH'});
 });
 it('owner revoke is scoped, MFA-protected and cannot be performed by an employee',async()=>{
  const f=await fixture();await f.link();const login=await f.login();await expect(f.service.revoke(req(f.session.token),{userId:'erp-user',reason:'Synthetic compromise investigation',confirm:true})).rejects.toMatchObject({code:'ACCESS_DENIED'});await f.service.revoke(req(f.owner.token),{userId:'erp-user',reason:'Synthetic compromise investigation',confirm:true});await expect(f.auth.authenticate(req(login.token))).rejects.toMatchObject({code:'NEEDS_REAUTH'});
 });
 it('privileged linking and sign-in retain ERP MFA and OTP replay protections',async()=>{
  const f=await fixture(['OWNER']);await db.query('UPDATE auth_sessions SET mfa_verified=false WHERE token_hash=$1',[hashToken(f.session.token)]);await expect(f.link()).rejects.toMatchObject({code:'NEEDS_REAUTH'});await db.query('UPDATE auth_sessions SET mfa_verified=true WHERE token_hash=$1',[hashToken(f.session.token)]);await f.link();await expect(f.login()).rejects.toMatchObject({code:'NEEDS_REAUTH'});
  const totpSecret='JBSWY3DPEHPK3PXP';await db.query('UPDATE auth_credentials SET totp_secret=$3 WHERE user_id=$1 AND company_id=$2',['erp-user',f.company,sealSecret(totpSecret,encryptionKey)]);const otp=new OTPAuth.TOTP({secret:OTPAuth.Secret.fromBase32(totpSecret),digits:6,period:30}).generate();expect((await f.login(otp)).data.actor.mfaVerified).toBe(true);await expect(f.login(otp)).rejects.toMatchObject({code:'NEEDS_REAUTH'});
 });
 it('configuration rotation, wrong company and current ERP disable reject existing federated sessions',async()=>{
  const f=await fixture();await f.link();const login=await f.login();const rotated=new AuthService(db,f.engine,{...f.auth.options,siteIdentity:{...f.auth.options.siteIdentity!,scopeHash:'0'.repeat(64)}});await expect(rotated.authenticate(req(login.token))).rejects.toMatchObject({code:'NEEDS_REAUTH'});const other=new AuthService(db,f.engine,{...f.auth.options,companyId:'other-company'});await expect(other.authenticate(req(login.token))).rejects.toMatchObject({code:'NEEDS_REAUTH'});await db.transaction(f.company,'SYNTHETIC_DISABLE',async tx=>{const row=await tx.get('user','erp-user');await tx.save(row,{...row.data,active:false});});await expect(f.auth.authenticate(req(login.token))).rejects.toBeDefined();
 });
 it('ERP revocation during live source introspection is rechecked before access is returned',async()=>{
  const f=await fixture();await f.link();const login=await f.login();let revoked=false;const fetcher:typeof fetch=async(url,options)=>{const result=await f.fetcher(url,options);if(String(url).endsWith('/introspect')&&!revoked){revoked=true;await db.query('UPDATE auth_sessions SET revoked_at=now() WHERE token_hash=$1',[hashToken(login.token)]);}return result;};const auth=new AuthService(db,f.engine,{...f.auth.options,siteIdentityFetch:fetcher});await expect(auth.authenticate(req(login.token))).rejects.toMatchObject({code:'NEEDS_REAUTH'});
 });
});
