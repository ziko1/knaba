import {createECDH,createHash} from 'node:crypto';
import webpush from 'web-push';
import {z} from 'zod';
import {assert,DomainError} from '../domain/core.ts';

// Operator configuration selects only these providers, never arbitrary browser-supplied destinations.
const providerPaths:Record<string,RegExp>={
 'fcm.googleapis.com':/^\/(?:fcm\/send|wp)\/[A-Za-z0-9_:=-]{10,2048}$/,
 'updates.push.services.mozilla.com':/^\/wpush\/v2\/[A-Za-z0-9_=-]{10,2048}$/,
 'web.push.apple.com':/^\/[A-Za-z0-9_-]{10,2048}$/,
};
export type WebPushSubscription={endpoint:string;keys:{p256dh:string;auth:string};expirationTime?:number|null};
export interface WebPushConfig{
 enabled:true;publicOrigin:string;publicKey:string;privateKey:string;subject:string;providerHosts:string[];
 encryptionKey:string;mode:'DEMO'|'TEST'|'PRODUCTION';testUserIds:string[];ttlSeconds:number;
}
export function parseWebPushConfig(env:NodeJS.ProcessEnv=process.env):WebPushConfig|undefined{
 if(env.WEB_PUSH_ENABLED!=='true')return;
 assert(env.LIVE_SEND_ALLOWED==='true','MISSING_CONFIGURATION',{reason:'WEB_PUSH_SEND_NOT_APPROVED'});
 assert(['DEMO','TEST','PRODUCTION'].includes(env.APP_MODE??''),'MISSING_CONFIGURATION');
 const publicOrigin=env.PUBLIC_ORIGIN??'';let origin:URL|undefined;try{origin=new URL(publicOrigin);}catch{}
 assert(origin?.protocol==='https:'&&origin.origin===publicOrigin&&!origin.username&&!origin.password,'MISSING_CONFIGURATION',{reason:'WEB_PUSH_ORIGIN_INVALID'});
 const providerHosts=(env.WEB_PUSH_PROVIDER_HOSTS??'').split(',').map(s=>s.trim());
 assert(providerHosts.length>0&&providerHosts.every(h=>Object.hasOwn(providerPaths,h))&&new Set(providerHosts).size===providerHosts.length,'MISSING_CONFIGURATION',{reason:'WEB_PUSH_PROVIDER_NOT_APPROVED'});
 const publicKey=env.WEB_PUSH_VAPID_PUBLIC_KEY??'',privateKey=env.WEB_PUSH_VAPID_PRIVATE_KEY??'',subject=env.WEB_PUSH_VAPID_SUBJECT??'';
 assert(/^[A-Za-z0-9_-]{87}$/.test(publicKey)&&/^[A-Za-z0-9_-]{43}$/.test(privateKey),'MISSING_CONFIGURATION',{reason:'WEB_PUSH_KEY_INVALID'});
 try{const curve=createECDH('prime256v1');curve.setPrivateKey(Buffer.from(privateKey,'base64url'));assert(curve.getPublicKey().equals(Buffer.from(publicKey,'base64url')),'MISSING_CONFIGURATION');}catch{throw new DomainError('MISSING_CONFIGURATION',{reason:'WEB_PUSH_KEY_INVALID'});}
 assert(subject.length<=300&&(/^mailto:[^\s@]+@[^\s@]+\.[^\s@]+$/.test(subject)||(()=>{try{const u=new URL(subject);return u.protocol==='https:'&&!u.username&&!u.password&&!u.hash;}catch{return false;}})()),'MISSING_CONFIGURATION',{reason:'WEB_PUSH_SUBJECT_INVALID'});
 const encryptionKey=env.AUTH_ENCRYPTION_KEY??'';assert(encryptionKey.length>=32,'MISSING_CONFIGURATION',{reason:'WEB_PUSH_STORAGE_KEY_REQUIRED'});
 const testUserIds=(env.WEB_PUSH_TEST_USER_IDS??'').split(',').map(s=>s.trim()).filter(Boolean);
 assert(testUserIds.length<=50&&testUserIds.every(s=>/^[A-Za-z0-9_-]{1,100}$/.test(s))&&new Set(testUserIds).size===testUserIds.length&&(env.APP_MODE==='PRODUCTION'||testUserIds.length>0),'MISSING_CONFIGURATION',{reason:'WEB_PUSH_TEST_USERS_REQUIRED'});
 const ttlSeconds=Number(env.WEB_PUSH_TTL_SECONDS??600);assert(Number.isInteger(ttlSeconds)&&ttlSeconds>=60&&ttlSeconds<=3600,'MISSING_CONFIGURATION',{reason:'WEB_PUSH_TTL_INVALID'});
 return {enabled:true,publicOrigin,providerHosts,publicKey,privateKey,subject,encryptionKey,mode:env.APP_MODE as WebPushConfig['mode'],testUserIds,ttlSeconds};
}
export function validatePushEndpoint(endpoint:string,providerHosts:readonly string[]):string{
 assert(typeof endpoint==='string'&&endpoint.length<=2048,'VALIDATION_ERROR');
 let url:URL;try{url=new URL(endpoint);}catch{throw new DomainError('VALIDATION_ERROR');}
 assert(url.protocol==='https:'&&!url.username&&!url.password&&!url.port&&!url.search&&!url.hash&&url.href===endpoint&&
  providerHosts.includes(url.hostname)&&Object.hasOwn(providerPaths,url.hostname)&&providerPaths[url.hostname]!.test(url.pathname),
  'VALIDATION_ERROR',{reason:'PUSH_ENDPOINT_NOT_APPROVED'});
 return url.hostname;
}
const subscriptionSchema=z.object({endpoint:z.string().min(1).max(2048),expirationTime:z.number().int().positive().nullable().optional(),
 keys:z.object({p256dh:z.string().regex(/^[A-Za-z0-9_-]{87}$/),auth:z.string().regex(/^[A-Za-z0-9_-]{22}$/)}).strict()}).strict();
export function validatePushSubscription(value:unknown,providerHosts:readonly string[]):WebPushSubscription{
 const sub=subscriptionSchema.parse(value);validatePushEndpoint(sub.endpoint,providerHosts);
 const publicBytes=Buffer.from(sub.keys.p256dh,'base64url'),authBytes=Buffer.from(sub.keys.auth,'base64url');
 assert(publicBytes.length===65&&publicBytes[0]===4&&authBytes.length===16&&publicBytes.toString('base64url')===sub.keys.p256dh&&authBytes.toString('base64url')===sub.keys.auth,'VALIDATION_ERROR');
 try{webpush.encrypt(sub.keys.p256dh,sub.keys.auth,'KEY_VALIDATION_ONLY','aes128gcm');}catch{throw new DomainError('VALIDATION_ERROR',{reason:'PUSH_KEY_INVALID'});}
 return sub;
}
export type PushOutcome={status:'API_ACCEPTED'|'GONE'|'FAILED'|'UNKNOWN'|'RATE_LIMITED';code?:string;retryAfterSeconds?:number};
/** Maintained RFC8291/VAPID implementation, with our bounded no-redirect transport and no payload PII. */
export class WebPushAdapter{
 constructor(readonly config:WebPushConfig,private request:typeof fetch=fetch,private timeoutMs=10_000){}
 async send(subscription:WebPushSubscription,reference:string,ttlSeconds:number):Promise<PushOutcome>{
  assert(this.config.enabled===true&&/^[a-f0-9]{64}$/.test(reference)&&Number.isInteger(ttlSeconds)&&ttlSeconds>=1&&ttlSeconds<=this.config.ttlSeconds,'VALIDATION_ERROR');
  const sub=validatePushSubscription(subscription,this.config.providerHosts);
  let details:ReturnType<typeof webpush.generateRequestDetails>;
  try{details=webpush.generateRequestDetails(sub,JSON.stringify({v:1,ref:reference}),{vapidDetails:{subject:this.config.subject,publicKey:this.config.publicKey,privateKey:this.config.privateKey},TTL:ttlSeconds,contentEncoding:'aes128gcm',urgency:'normal',topic:createHash('sha256').update(reference).digest('base64url').slice(0,32)});}
  catch{return {status:'FAILED',code:'PUSH_ENCRYPTION_FAILED'};}
  assert(details.endpoint===sub.endpoint&&details.method==='POST'&&details.body.length<=4096,'VALIDATION_ERROR');
  const controller=new AbortController();let rejectDeadline:(error:Error)=>void=()=>{};
  const deadline=new Promise<never>((_resolve,reject)=>{rejectDeadline=reject;});
  const timer=setTimeout(()=>{controller.abort();rejectDeadline(new Error('PUSH_TIMEOUT'));},this.timeoutMs);
  let reader:ReadableStreamDefaultReader<Uint8Array>|undefined;
  try{
   const response=await Promise.race([this.request(details.endpoint,{method:'POST',headers:Object.fromEntries(Object.entries(details.headers).map(([k,v])=>[k,String(v)])),body:new Uint8Array(details.body),redirect:'error',signal:controller.signal,credentials:'omit',cache:'no-store'}),deadline]);
   const length=response.headers.get('content-length');
   if(response.redirected||(length!==null&&(!/^\d+$/.test(length)||Number(length)>4096)))return {status:'UNKNOWN',code:'PUSH_RECEIPT_INVALID'};
   reader=response.body?.getReader();let size=0;
   if(reader)while(true){const next=await Promise.race([reader.read(),deadline]);if(next.done)break;size+=next.value.byteLength;if(size>4096)return {status:'UNKNOWN',code:'PUSH_RECEIPT_TOO_LARGE'};}
   if(response.status===201)return {status:'API_ACCEPTED'};
   if(response.status===404||response.status===410)return {status:'GONE',code:'PUSH_SUBSCRIPTION_EXPIRED'};
   if(response.status===429){
    // RFC8030 §8.4 rate-limit response; require a finite, bounded delay before a safe retry.
    const after=response.headers.get('retry-after');
    if(after&&/^\d{1,3}$/.test(after)&&Number(after)>=1&&Number(after)<=900)return {status:'RATE_LIMITED',code:'PUSH_RATE_LIMITED',retryAfterSeconds:Number(after)};
    return {status:'FAILED',code:'PUSH_RATE_LIMITED'};
   }
   if(response.status>=400&&response.status<500)return {status:'FAILED',code:'PUSH_REJECTED'};
   return {status:'UNKNOWN',code:'PUSH_OUTCOME_UNKNOWN'};
  }catch{return {status:'UNKNOWN',code:'PUSH_OUTCOME_UNKNOWN'};}
  finally{clearTimeout(timer);controller.abort();if(reader)void reader.cancel().catch(()=>{});}
 }
}
