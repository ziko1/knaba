import {ApiController} from '../apps/api/http.ts';
import {afterEach,beforeAll,describe,expect,it,vi} from 'vitest';
import {createHmac,randomBytes} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {SiteIdentityClient,parseSiteIdentityConfig,identityDigest} from '../apps/api/site-identity-client.ts';

const raw={enabled:true,issuer:'https://site.example.test',audience:'https://erp.example.test',companyId:'synthetic',environment:'TEST',keyId:'test',secret:'SYNTHETIC_IDENTITY_KEY_NEVER_FOR_PRODUCTION_1234'};
const configuration=()=>parseSiteIdentityConfig(JSON.stringify(raw),raw.companyId,'TEST',raw.audience)!;
let siteModule:any,databaseModule:any,authModule:any;const cleanups:Array<()=>void>=[];
beforeAll(async()=>{siteModule=await import(new URL('../../corporate-site/vps/site-identity.mjs',import.meta.url).href);databaseModule=await import(new URL('../../corporate-site/vps/database.mjs',import.meta.url).href);authModule=await import(new URL('../../corporate-site/vps/auth.mjs',import.meta.url).href);});
afterEach(()=>{vi.useRealTimers();for(const cleanup of cleanups.splice(0))cleanup();});
function fixture(){
 const directory=mkdtempSync(join(tmpdir(),'knaba-identity-client-')),db=databaseModule.openLocalDatabase(join(directory,'site.sqlite')).db;cleanups.push(()=>{db.close();rmSync(directory,{recursive:true,force:true});});
 const user=authModule.createCredentialsUser(db,'synthetic@example.test','Synthetic password 123!'),session=authModule.createSessionForUser(db,user.id),current={...user,token:session.token};
 const site=new siteModule.SiteIdentityService(db,siteModule.parseSiteIdentityConfig(JSON.stringify(raw),raw.issuer),{eligible:()=>true});
 const transport:typeof fetch=async(url,options)=>{expect(String(url).startsWith(raw.issuer+'/internal/identity/')).toBe(true);expect(options).toMatchObject({redirect:'error',credentials:'omit',cache:'no-store'});const headers=Object.fromEntries(new Headers(options?.headers));const result=site.handle(new URL(String(url)).pathname,headers,options?.body);return new Response(result.body,{status:result.status,headers:{'X-Knaba-Identity-Response':result.signature}});};
 const client=new SiteIdentityClient(configuration(),transport),issue=(purpose='LINK')=>site.issue(current,purpose,siteModule.siteIdentityCsrf(current.token));return {db,current,site,client,transport,issue};
}
describe('site identity fixed signed transport with real local SQLite',()=>{
 it('defaults disabled and rejects malformed/wrong company, environment and audience config',()=>{
  expect(parseSiteIdentityConfig(undefined,'synthetic','TEST',raw.audience)).toBeUndefined();
  for(const patch of [{enabled:false},{companyId:'other'},{environment:'PRODUCTION'},{audience:'https://evil.test'},{issuer:'http://site.example.test'},{issuer:raw.audience},{extra:'claim'}])expect(()=>parseSiteIdentityConfig(JSON.stringify({...raw,...patch}),'synthetic','TEST',raw.audience)).toThrow();
 });
 it('proves only stable subject, purpose, fixed realm and current source session',async()=>{const f=fixture(),issued=f.issue();const p=await f.client.proof(issued.code,'LINK');expect(p).toMatchObject({subject:f.current.id,purpose:'LINK',companyId:'synthetic',sessionHash:identityDigest(f.current.token)});expect(p).not.toHaveProperty('email');expect(p).not.toHaveProperty('roles');await expect(f.client.proof(issued.code,'LOGIN')).rejects.toMatchObject({code:'NEEDS_REAUTH'});});
 it('single consume persists across independent clients and preserves unknown result without replay',async()=>{const f=fixture(),p=f.issue();await f.client.proof(p.code,'LINK',true);await expect(new SiteIdentityClient(configuration(),f.transport).proof(p.code,'LINK',true)).rejects.toMatchObject({code:'NEEDS_REAUTH'});});
 it('source logout revokes the next introspection, no positive cache',async()=>{const f=fixture();await f.client.active(f.current.id,identityDigest(f.current.token));f.db.prepare('DELETE FROM vps_sessions WHERE user_id=?').run(f.current.id);await expect(f.client.active(f.current.id,identityDigest(f.current.token))).rejects.toMatchObject({code:'NEEDS_REAUTH'});});
 it('fails closed if the response signature or body is altered',async()=>{const f=fixture(),p=f.issue();for(const fetcher of [async()=>new Response('{}',{headers:{'X-Knaba-Identity-Response':'0'.repeat(64)}}),async(url:any,options:any)=>{const res=await f.transport(url,options);return new Response((await res.text()).replace(f.current.id,'OTHER'),{headers:res.headers});}])await expect(new SiteIdentityClient(configuration(),fetcher as typeof fetch).proof(p.code,'LINK')).rejects.toMatchObject({code:'MISSING_CONFIGURATION'});});
 it('rejects oversized Content-Length before reading body and oversized streaming bodies while reading',async()=>{
  for(const response of [new Response('{}',{headers:{'Content-Length':'4097'}}),new Response('x'.repeat(4097))])await expect(new SiteIdentityClient(configuration(),async()=>response).active('subject','a'.repeat(64))).rejects.toMatchObject({code:'MISSING_CONFIGURATION'});
 });
 it('signed foreign subject/issuer/session fields cannot satisfy introspection',async()=>{
  for(const patch of [{subject:'other'},{issuer:'https://evil.test'},{sessionHash:'b'.repeat(64)},{active:false}]){const transport:typeof fetch=async(_url,options)=>{const body=JSON.stringify({active:true,issuer:raw.issuer,subject:'subject',sessionHash:'a'.repeat(64),...patch}),nonce=new Headers(options?.headers).get('x-knaba-identity-nonce'),signature=createHmac('sha256',raw.secret).update(`KNABA-IDENTITY-RESPONSE-v1\n${nonce}\n200\n${body}`).digest('hex');return new Response(body,{headers:{'X-Knaba-Identity-Response':signature}});};await expect(new SiteIdentityClient(configuration(),transport).active('subject','a'.repeat(64))).rejects.toMatchObject({code:'NEEDS_REAUTH'});}
 });
 it('times out even if an injected transport ignores abort rather than silently falling back',async()=>{
  vi.useFakeTimers();const fetcher:typeof fetch=()=>new Promise(()=>{}),promise=new SiteIdentityClient(configuration(),fetcher).active('subject','a'.repeat(64));const rejection=expect(promise).rejects.toMatchObject({code:'MISSING_CONFIGURATION'});await vi.advanceTimersByTimeAsync(5001);await rejection;
 });
 it('times out a stalled response stream and cancels it',async()=>{
  vi.useFakeTimers();let cancelled=false;const stream=new ReadableStream<Uint8Array>({pull(){return new Promise(()=>{});},cancel(){cancelled=true;}});const promise=new SiteIdentityClient(configuration(),async()=>new Response(stream)).active('subject','a'.repeat(64));const rejection=expect(promise).rejects.toMatchObject({code:'MISSING_CONFIGURATION'});await vi.advanceTimersByTimeAsync(5001);await rejection;expect(cancelled).toBe(true);
 });
 it('never follows a redirect or retries an ambiguous consume',async()=>{let calls=0;const fetcher:typeof fetch=async(_url,options)=>{calls++;expect(options?.redirect).toBe('error');throw new Error('Synthetic connection lost');};await expect(new SiteIdentityClient(configuration(),fetcher).proof(randomBytes(32).toString('base64url'),'LOGIN',true)).rejects.toMatchObject({code:'MISSING_CONFIGURATION'});expect(calls).toBe(1);});
});

 describe('identity additive schema is an auth readiness dependency',()=>{
  it('does not report ready on pre-migration auth columns even when federation is disabled',async()=>{
   const statements:string[]=[];const db:any={async query(statement:string){statements.push(statement);if(statement.includes('site_issuer'))throw new Error('Synthetic missing column');return {rows:[]};},async transaction(){throw new Error('Must not reach company read after schema failure');}};
   const engine:any={};const api=new ApiController({db,engine,companyId:'synthetic',appMode:'TEST',buildSha:'0'.repeat(40)});let status=200;const response:any={status(value:number){status=value;return this;}};
   expect(await api.ready(response)).toMatchObject({ready:false});expect(status).toBe(503);expect(statements.some(s=>s.includes('site_issuer'))).toBe(true);
  });
 });
