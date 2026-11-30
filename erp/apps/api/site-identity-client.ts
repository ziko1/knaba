import {createHash,createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
import {z} from 'zod';
import {assert,DomainError} from '../../packages/domain/core.ts';

const origin=z.string().max(300).refine(value=>{try{const url=new URL(value);return url.protocol==='https:'&&url.origin===value&&!url.username&&!url.password;}catch{return false;}});
const identifier=z.string().regex(/^[A-Za-z0-9_-]{1,100}$/);
const configSchema=z.object({enabled:z.literal(true),issuer:origin,audience:origin,companyId:identifier,environment:z.enum(['DEMO','TEST','PRODUCTION']),keyId:identifier,secret:z.string().min(32).max(256)}).strict();
export type SiteIdentityConfig=z.infer<typeof configSchema>&{scopeHash:string};
export type IdentityPurpose='LINK'|'LOGIN';
export const proofCode=z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const identityDigest=(value:string)=>createHash('sha256').update(value).digest('hex');
const digest=z.string().regex(/^[a-f0-9]{64}$/);
const proofSchema=z.object({issuer:origin,audience:origin,companyId:identifier,environment:z.enum(['DEMO','TEST','PRODUCTION']),subject:identifier,sessionHash:digest,purpose:z.enum(['LINK','LOGIN']),expiresAt:z.string().datetime()}).strict();
export type SiteIdentityProof=z.infer<typeof proofSchema>;
const hmac=(key:string,value:string)=>createHmac('sha256',key).update(value).digest('hex');
const unavailable=()=>new DomainError('MISSING_CONFIGURATION',{reason:'SITE_IDENTITY_UNAVAILABLE'});
export function parseSiteIdentityConfig(raw:string|undefined,companyId:string,mode:string,publicOrigin?:string):SiteIdentityConfig|undefined{
 if(!raw)return undefined;
 assert(raw.length<=4096,'MISSING_CONFIGURATION',{reason:'SITE_IDENTITY_CONFIG_INVALID'});
 let config:z.infer<typeof configSchema>;try{config=configSchema.parse(JSON.parse(raw));}catch{throw new DomainError('MISSING_CONFIGURATION',{reason:'SITE_IDENTITY_CONFIG_INVALID'});}
 assert(config.companyId===companyId&&config.environment===mode&&config.audience===publicOrigin&&config.issuer!==config.audience,'MISSING_CONFIGURATION',{reason:'SITE_IDENTITY_CONFIG_INVALID'});
 return {...config,scopeHash:identityDigest(JSON.stringify([config.issuer,config.audience,config.companyId,config.environment,config.keyId,config.secret]))};
}
/** Fixed HTTPS destination, no redirects, no retries and no positive revocation cache. */
export class SiteIdentityClient{
 constructor(public config:SiteIdentityConfig,private fetcher:typeof fetch=fetch,private now=()=>Date.now()){}
 private async request(action:'inspect'|'consume'|'introspect',input:Record<string,string>):Promise<unknown>{
  const c=this.config,path='/internal/identity/'+action,nonce=randomBytes(32).toString('base64url'),timestamp=String(this.now());
  const body=JSON.stringify({issuer:c.issuer,audience:c.audience,companyId:c.companyId,environment:c.environment,...input});
  const signature=hmac(c.secret,`KNABA-IDENTITY-v1\n${path}\n${timestamp}\n${nonce}\n${body}`);
  const controller=new AbortController();let rejectDeadline:(error:Error)=>void=()=>{};const deadline=new Promise<never>((_resolve,reject)=>{rejectDeadline=reject;});const timer=setTimeout(()=>{controller.abort();rejectDeadline(unavailable());},5000);let reader:ReadableStreamDefaultReader<Uint8Array>|undefined;
  try{
   const response=await Promise.race([this.fetcher(c.issuer+path,{method:'POST',redirect:'error',cache:'no-store',credentials:'omit',signal:controller.signal,headers:{'Content-Type':'application/json','X-Knaba-Identity-Key':c.keyId,'X-Knaba-Identity-Timestamp':timestamp,'X-Knaba-Identity-Nonce':nonce,'X-Knaba-Identity-Signature':signature},body}),deadline]);
   const contentLength=response.headers.get('content-length');
   if(response.redirected||!response.body||(contentLength!==null&&(!/^\d+$/.test(contentLength)||Number(contentLength)>4096)))throw unavailable();
   reader=response.body.getReader();let size=0;const chunks:Uint8Array[]=[];
   while(true){const part=await Promise.race([reader.read(),deadline]);if(part.done)break;size+=part.value.byteLength;if(size>4096)throw unavailable();chunks.push(part.value);}
   const raw=Buffer.concat(chunks).toString('utf8'),actual=response.headers.get('x-knaba-identity-response')??'',expected=hmac(c.secret,`KNABA-IDENTITY-RESPONSE-v1\n${nonce}\n${response.status}\n${raw}`);
   if(!/^[a-f0-9]{64}$/.test(actual)||!timingSafeEqual(Buffer.from(actual,'hex'),Buffer.from(expected,'hex')))throw unavailable();
   if(!response.ok){if(response.status===401||response.status===403)throw new DomainError('NEEDS_REAUTH');if(response.status===429)throw new DomainError('RATE_LIMITED');throw unavailable();}
   try{return JSON.parse(raw);}catch{throw unavailable();}
  }catch(error){controller.abort();if(error instanceof DomainError)throw error;throw unavailable();}
  finally{clearTimeout(timer);void reader?.cancel().catch(()=>{});}
 }
 async proof(code:string,purpose:IdentityPurpose,consume=false):Promise<SiteIdentityProof>{
  proofCode.parse(code);const data=await this.request(consume?'consume':'inspect',{code,purpose});const parsed=proofSchema.safeParse(data);
  assert(parsed.success,'MISSING_CONFIGURATION',{reason:'SITE_IDENTITY_INVALID_RESPONSE'});const p=parsed.data,c=this.config;
  assert(p.issuer===c.issuer&&p.audience===c.audience&&p.companyId===c.companyId&&p.environment===c.environment&&p.purpose===purpose&&Date.parse(p.expiresAt)>this.now()&&Date.parse(p.expiresAt)<=this.now()+301000,'NEEDS_REAUTH');return p;
 }
 async active(subject:string,sessionHash:string):Promise<void>{
  identifier.parse(subject);digest.parse(sessionHash);
  const data=await this.request('introspect',{subject,sessionHash});
  const parsed=z.object({active:z.boolean(),issuer:origin,subject:identifier,sessionHash:digest}).strict().safeParse(data);
  assert(parsed.success,'MISSING_CONFIGURATION',{reason:'SITE_IDENTITY_INVALID_RESPONSE'});
  assert(parsed.data.active&&parsed.data.issuer===this.config.issuer&&parsed.data.subject===subject&&parsed.data.sessionHash===sessionHash,'NEEDS_REAUTH');
 }
}
