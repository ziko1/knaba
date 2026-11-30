import { assistantAnswer, assistantLocale } from '../src/lib/assistant-knowledge';
import type { WorkerEnv, D1Database, WorkerContext } from './types';
import { ownerNotice,drainOwnerNotifications,notificationDeliveryEnabled } from './notifications';
import { captchaConfig, verifyCaptcha } from './turnstile';
import {assistantTransferView,assistantTransferAction} from './assistant-transfer';
import {ASSISTANT_CAPABILITY_TTL_MS,AssistantLifecycleError,activeAssistantCapability,assistantCommit,cancelAssistantTransferStatements,assistantInboxPage,currentAssistantOwner,type AssistantOwner} from './assistant-lifecycle';

/** Scoped public conversations + owner inbox. Never trust client-provided identity or role. */
type Row = Record<string, unknown>;
type Owner = AssistantOwner;
const MAX_BODY = 4096, MAX_HISTORY = 120;
const now = () => new Date().toISOString();
const newId = () => crypto.randomUUID();
const string = (value: unknown) => typeof value === 'string' ? value : '';
class Fault extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message); }
}
function fail(status: number, code: string, message: string): never { throw new Fault(status,code,message); }
function reply(body: unknown, status=200): Response {
  return new Response(JSON.stringify(body),{status,headers:{
    'Content-Type':'application/json; charset=utf-8',
    'Cache-Control':'private, no-store, max-age=0',
    'X-Robots-Tag':'noindex, nofollow','X-Content-Type-Options':'nosniff',
    'Referrer-Policy':'no-referrer','X-Frame-Options':'DENY',
    'Vary':'Cookie, Authorization, X-Knaba-Conversation',
  }});
}
function database(env: WorkerEnv): D1Database {
  if (!env.DB) fail(503,'unavailable','Die Unterhaltung ist derzeit nicht verfügbar.');
  return env.DB!;
}
async function digest(value: string): Promise<string> {
  const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)));
  return Array.from(bytes,part=>part.toString(16).padStart(2,'0')).join('');
}
function secret(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)),part=>part.toString(16).padStart(2,'0')).join('');
}
function guard(request: Request) {
  if(request.headers.get('origin')!==new URL(request.url).origin ||
     request.headers.get('sec-fetch-site')==='cross-site' ||
     request.headers.get('x-knaba-request')!=='portal-v1')
    fail(403,'origin','Die Anfrage muss von der KnaBa-Website kommen.');
  if(!(request.headers.get('content-type')||'').toLowerCase().startsWith('application/json'))
    fail(415,'content_type','JSON ist erforderlich.');
}
async function bodyOf(request: Request): Promise<Row> {
  guard(request);
  if(Number(request.headers.get('content-length')||0)>MAX_BODY) fail(413,'body_size','Nachricht zu lang.');
  if(!request.body) fail(400,'json','Nachricht fehlt.');
  const reader=request.body.getReader(); const chunks:Uint8Array[]=[];let size=0;
  try {
    while(true) {
      const part=await reader.read();if(part.done)break;
      size+=part.value.length;
      if(size>MAX_BODY){void reader.cancel().catch(()=>undefined);fail(413,'body_size','Nachricht zu lang.');}
      chunks.push(part.value);
    }
  } finally {reader.releaseLock();}
  const bytes=new Uint8Array(size);let offset=0;
  for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
  let json:unknown;
  try{json=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}
  catch{fail(400,'json','Ungültige JSON-Nachricht.');}
  if(!json||typeof json!=='object'||Array.isArray(json))fail(400,'json','Ungültige JSON-Nachricht.');
  return json as Row;
}
function fields(body:Row, allowed:string[]) {
  if(Object.keys(body).some(key=>!allowed.includes(key)))fail(422,'unknown_field','Unbekanntes Datenfeld.');
}
function text(value:unknown,max:number,required=true):string {
  if(typeof value!=='string'||value.length>max||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value)|| (required&&!value.trim()))fail(422,'validation','Bitte Eingaben prüfen.');
  return value.trim();
}
function key(value:unknown):string {
  if(typeof value!=='string'||!/^[a-zA-Z0-9_-]{16,100}$/.test(value))fail(422,'idempotency','Ungültige Anfragekennung.');
  return value;
}
function uuid(value: string): boolean { return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value); }
const requireOwner=currentAssistantOwner;
async function throttle(db:D1Database,request:Request,operation:string,limit:number,seconds:number) {
  const ip=request.headers.get('cf-connecting-ip')?.trim().slice(0,64);
  // Never put unrelated visitors into one global 'unknown IP' quota bucket.
  if(!ip)return;
  const bucket=Math.floor(Date.now()/1000/seconds);
  const scope=await digest(operation+':'+ip+':'+bucket);
  const sql='INSERT INTO portal_rate_limits (key,count,expires_at) VALUES (?,1,?) ON CONFLICT(key) DO UPDATE SET count=count+1 WHERE count<? RETURNING count';
  const accepted=await db.prepare(sql).bind('assistant:'+scope,(bucket+1)*seconds,limit).first<Row>();
  if(!accepted)fail(429,'rate_limit','Zu viele Nachrichten. Bitte später erneut versuchen.');
}
async function requireConversation(db:D1Database,id:string,request:Request,owner:Owner,asOwner=false):Promise<Row> {
  if(!uuid(id))fail(404,'not_found','Gespräch nicht gefunden.');
  const row=await db.prepare('SELECT * FROM assistant_conversations WHERE id=?').bind(id).first<Row>();
  if(!row)fail(404,'not_found','Gespräch nicht gefunden.');
  if(asOwner){await requireOwner(owner);return row!;}
  const token=request.headers.get('x-knaba-conversation');
  if(!token || !/^[0-9a-f]{64}$/.test(token) || await digest(token)!==string(row!.token_hash) || !activeAssistantCapability(row!))
    fail(404,'not_found','Gespräch nicht gefunden.');
  return row!;
}
async function thread(db:D1Database,row:Row):Promise<Response> {
  const conversation={id:row.id,locale:row.locale,status:row.status,contactName:row.contact_name,contactEmail:row.contact_email,contactPhone:row.contact_phone,createdAt:row.created_at,updatedAt:row.updated_at,expiresAt:row.capability_expires_at,capabilityRevoked:Boolean(row.capability_revoked_at)};
  const messages=(await db.prepare('SELECT id,sender,kind,content,created_at AS createdAt FROM assistant_messages WHERE conversation_id=? ORDER BY created_at ASC,rowid ASC LIMIT ?').bind(row.id,MAX_HISTORY).all<Row>()).results||[];
  const offers=(await db.prepare('SELECT id,content,state,created_at AS createdAt,decided_at AS decidedAt FROM assistant_offers WHERE conversation_id=? ORDER BY created_at DESC,rowid DESC LIMIT 20').bind(row.id).all<Row>()).results||[];
  return reply({conversation,messages,offers,erpTransfer:await assistantTransferView(db,String(row.id))});
}
async function createConversation(request:Request,env:WorkerEnv) {
  const db=database(env),b=await bodyOf(request);
  fields(b,['locale','privacyAccepted','website','captchaToken']);
  if(b.privacyAccepted!==true)fail(422,'privacy','Datenschutzhinweise bitte bestätigen.');
  if(b.website!==undefined && b.website!=='')fail(422,'validation','Anfrage ungültig.');
  await throttle(db,request,'create',10,3600);
  const captcha=await verifyCaptcha(request,env,b.captchaToken);
  if(captcha==='unavailable')fail(503,'captcha_unavailable','Sicherheitsprüfung ist derzeit nicht erreichbar.');
  if(captcha!=='ok')fail(422,'captcha_required','Bitte die Sicherheitsprüfung abschließen.');
  // Expired buckets can be removed without touching active requests or chat records.
  await db.prepare('DELETE FROM portal_rate_limits WHERE expires_at < ?').bind(Math.floor(Date.now()/1000)-3600).run();
  const token=secret(),id=newId(),time=now(),locale=assistantLocale(b.locale),expiresAt=new Date(Date.parse(time)+ASSISTANT_CAPABILITY_TTL_MS).toISOString();
  await db.prepare('INSERT INTO assistant_conversations (id,token_hash,locale,status,contact_name,contact_email,contact_phone,privacy_version,created_at,updated_at,capability_expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(id,await digest(token),locale,'assistant','','','','2026-10-28',time,time,expiresAt).run();
  return reply({id,token,locale,status:'assistant',expiresAt},201);
}
async function guestMessage(request:Request,env:WorkerEnv,id:string,owner:Owner) {
  const db=database(env),row=await requireConversation(db,id,request,owner);
  const b=await bodyOf(request);fields(b,['content','idempotencyKey']);
  const content=text(b.content,1000),requestKey=key(b.idempotencyKey);
  if(row.status==='closed')fail(409,'closed','Dieses Gespräch ist geschlossen.');
  const existing=await db.prepare('SELECT content FROM assistant_messages WHERE conversation_id=? AND request_key=?').bind(id,requestKey).first<Row>();
  if(existing){if(existing.content!==content)fail(409,'idempotency_conflict','Diese Anfragekennung gehört zu einer anderen Nachricht.');return thread(db,row);}
  await throttle(db,request,'message',45,3600);
  const count=await db.prepare('SELECT COUNT(*) AS n FROM assistant_messages WHERE conversation_id=?').bind(id).first<Row>();
  if(Number(count?.n)>=MAX_HISTORY-2)fail(429,'limit','Gesprächslimit erreicht. Bitte kontaktieren Sie KnaBa direkt.');
  const time=now(),statements=[db.prepare("INSERT OR IGNORE INTO assistant_messages (id,conversation_id,sender,kind,content,request_key,created_at) VALUES (?,?,'customer','text',?,?,?)").bind(newId(),id,content,requestKey,time)];
  if(row.status==='human')statements.push(ownerNotice(db,id,`message:${id}:${requestKey}`,'customer_message'));
  if(row.status==='assistant'){
    const answer=assistantAnswer(content,assistantLocale(row.locale));
    statements.push(db.prepare("INSERT OR IGNORE INTO assistant_messages (id,conversation_id,sender,kind,content,request_key,created_at) VALUES (?,?,'assistant','text',?,?,?)").bind(newId(),id,answer.text,'reply:'+requestKey,time));
    if(answer.handoff)statements.push(db.prepare("UPDATE assistant_conversations SET status='human' WHERE id=?").bind(id),ownerNotice(db,id,`handoff:${id}`,'owner_handoff'));
  }
  statements.push(db.prepare('UPDATE assistant_conversations SET updated_at=? WHERE id=?').bind(time,id));
  await assistantCommit(db,env,owner,row,statements,{guest:true,condition:"EXISTS (SELECT 1 FROM assistant_conversations WHERE id=? AND status=?) AND NOT EXISTS (SELECT 1 FROM assistant_messages WHERE conversation_id=? AND request_key=? AND content!=?) AND (SELECT COUNT(*) FROM assistant_messages WHERE conversation_id=?)<?",values:[id,row.status,id,requestKey,content,id,MAX_HISTORY-2]});
  return thread(db,(await db.prepare('SELECT * FROM assistant_conversations WHERE id=?').bind(id).first<Row>())!);
}
async function handoff(request:Request,env:WorkerEnv,id:string,owner:Owner) {
  const db=database(env),row=await requireConversation(db,id,request,owner);
  if(row.status==='closed')fail(409,'closed','Dieses Gespräch ist geschlossen.');
  const b=await bodyOf(request);fields(b,['name','email','phone']);
  const name=text(b.name??'',80,false),email=text(b.email??'',254,false),phone=text(b.phone??'',35,false);
  if(email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))fail(422,'validation','Ungültige E-Mail.');
  if(phone && !/^\+?[0-9().\s-]{5,35}$/.test(phone))fail(422,'validation','Ungültige Telefonnummer.');
  await throttle(db,request,'handoff',12,3600);
  const time=now();
  await assistantCommit(db,env,owner,row,[
    db.prepare("UPDATE assistant_conversations SET status='human',contact_name=?,contact_email=?,contact_phone=?,updated_at=? WHERE id=? AND status!='closed'")
      .bind(name,email.toLowerCase(),phone,time,id),
    db.prepare("INSERT OR IGNORE INTO assistant_messages (id,conversation_id,sender,kind,content,request_key,created_at) VALUES (?,?,'assistant','text',?,'handoff',?)")
      .bind(newId(),id,assistantAnswer('human',assistantLocale(row.locale)).text,time),
    ownerNotice(db,id,`handoff:${id}`,'owner_handoff'),
  ],{guest:true,condition:"EXISTS (SELECT 1 FROM assistant_conversations WHERE id=? AND status!='closed')",values:[id]});
  return thread(db,(await db.prepare('SELECT * FROM assistant_conversations WHERE id=?').bind(id).first<Row>())!);
}
async function inbox(request:Request,env:WorkerEnv,owner:Owner) {
  return reply(await assistantInboxPage(request,database(env),owner));
}
async function ownerMessage(request:Request,env:WorkerEnv,id:string,owner:Owner) {
  const db=database(env),row=await requireConversation(db,id,request,owner,true);
  if(row.status==='closed')fail(409,'closed','Dieses Gespräch ist geschlossen.');
  const b=await bodyOf(request);fields(b,['content','idempotencyKey']);
  const content=text(b.content,1200),requestKey=key(b.idempotencyKey);
  const existing=await db.prepare('SELECT content FROM assistant_messages WHERE conversation_id=? AND request_key=?').bind(id,requestKey).first<Row>();
  if(existing){if(existing.content!==content)fail(409,'idempotency_conflict','Diese Anfragekennung gehört zu einer anderen Nachricht.');return thread(db,row);}
  const results=await assistantCommit(db,env,owner,row,[
    db.prepare("INSERT OR IGNORE INTO assistant_messages (id,conversation_id,sender,kind,content,request_key,created_at) VALUES (?,?,'owner','text',?,?,?)").bind(newId(),id,content,requestKey,now()),
    db.prepare("UPDATE assistant_conversations SET status='human',updated_at=? WHERE id=?").bind(now(),id),
  ],{condition:"EXISTS (SELECT 1 FROM assistant_conversations WHERE id=? AND status!='closed') AND (SELECT COUNT(*) FROM assistant_messages WHERE conversation_id=?)<? AND NOT EXISTS (SELECT 1 FROM assistant_messages WHERE conversation_id=? AND request_key=? AND content!=?)",values:[id,id,MAX_HISTORY-1,id,requestKey,content]});
  if(!results[0]?.meta?.changes){const existing=await db.prepare('SELECT content FROM assistant_messages WHERE conversation_id=? AND request_key=?').bind(id,requestKey).first<Row>();if(existing?.content!==content)fail(409,'conflict','Bitte neu laden.');}
  return thread(db,(await db.prepare('SELECT * FROM assistant_conversations WHERE id=?').bind(id).first<Row>())!);
}
async function ownerOffer(request:Request,env:WorkerEnv,id:string,owner:Owner) {
  const db=database(env),row=await requireConversation(db,id,request,owner,true);
  if(row.status==='closed')fail(409,'closed','Dieses Gespräch ist geschlossen.');
  const b=await bodyOf(request);fields(b,['content','idempotencyKey']);
  const content=text(b.content,1400),requestKey=key(b.idempotencyKey);
  const duplicate=await db.prepare('SELECT id,content FROM assistant_offers WHERE conversation_id=? AND request_key=?').bind(id,requestKey).first<Row>();
  if(duplicate){if(duplicate.content!==content)fail(409,'conflict','Anfragekennung wurde für andere Bedingungen verwendet.');return thread(db,row);}
  const pending=await db.prepare("SELECT id FROM assistant_offers WHERE conversation_id=? AND state='pending'").bind(id).first<Row>();
  if(pending)fail(409,'pending_offer','Ein Angebot wartet bereits auf Entscheidung.');
  const result=(await assistantCommit(db,env,owner,row,[db.prepare("INSERT OR IGNORE INTO assistant_offers (id,conversation_id,content,state,request_key,created_at,decided_at) SELECT ?,?,?,'pending',?,?,NULL WHERE NOT EXISTS (SELECT 1 FROM assistant_offers WHERE conversation_id=? AND state='pending')")
    .bind(newId(),id,content,requestKey,now(),id),db.prepare("UPDATE assistant_conversations SET status='human',updated_at=? WHERE id=?").bind(now(),id)],{condition:"EXISTS (SELECT 1 FROM assistant_conversations WHERE id=? AND status!='closed')",values:[id]}))[0];
  if(!result.meta?.changes)fail(409,'conflict','Bitte laden Sie die Angebote neu.');
  return thread(db,(await db.prepare('SELECT * FROM assistant_conversations WHERE id=?').bind(id).first<Row>())!);
}
async function decide(request:Request,env:WorkerEnv,id:string,offerId:string,owner:Owner) {
  const db=database(env),row=await requireConversation(db,id,request,owner);
  if(row.status==='closed')fail(409,'closed','Dieses Gespräch ist geschlossen.');
  if(!uuid(offerId))fail(404,'not_found','Angebot nicht gefunden.');
  const b=await bodyOf(request);fields(b,['decision']);
  if(b.decision!=='accepted'&&b.decision!=='declined')fail(422,'validation','Entscheidung ungültig.');
  const offer=await db.prepare('SELECT state FROM assistant_offers WHERE id=? AND conversation_id=?').bind(offerId,id).first<Row>();
  if(!offer||!['pending',b.decision].includes(String(offer.state)))fail(409,'conflict','Angebot wurde bereits entschieden.');
  await assistantCommit(db,env,owner,row,[
    db.prepare("UPDATE assistant_offers SET state=?,decided_at=? WHERE id=? AND conversation_id=? AND state='pending'").bind(b.decision,now(),offerId,id),
    db.prepare('UPDATE assistant_conversations SET updated_at=? WHERE id=?').bind(now(),id),
    ownerNotice(db,id,`decision:${offerId}`,'offer_decision'),
  ],{guest:true,condition:"EXISTS (SELECT 1 FROM assistant_conversations WHERE id=? AND status!='closed') AND EXISTS (SELECT 1 FROM assistant_offers WHERE id=? AND conversation_id=? AND state IN ('pending',?))",values:[id,offerId,id,b.decision]});
  return thread(db,(await db.prepare('SELECT * FROM assistant_conversations WHERE id=?').bind(id).first<Row>())!);
}
async function ownerStatus(request:Request,env:WorkerEnv,id:string,owner:Owner) {
  const db=database(env),row=await requireConversation(db,id,request,owner,true);
  const b=await bodyOf(request);fields(b,['status']);
  if(b.status!=='human'&&b.status!=='closed')fail(422,'validation','Status ungültig.');
  await assistantCommit(db,env,owner,row,[db.prepare('UPDATE assistant_conversations SET status=?,updated_at=? WHERE id=?').bind(b.status,now(),id)]);
  return thread(db,(await db.prepare('SELECT * FROM assistant_conversations WHERE id=?').bind(id).first<Row>())!);
}
async function revokeCapability(request:Request,env:WorkerEnv,id:string,owner:Owner,asOwner=false){
  const db=database(env),row=await requireConversation(db,id,request,owner,asOwner),b=await bodyOf(request);
  fields(b,['confirm']);if(b.confirm!==true)fail(422,'validation','Bitte den Widerruf bestätigen.');
  const time=now();
  await assistantCommit(db,env,owner,row,[
    db.prepare('UPDATE assistant_conversations SET capability_revoked_at=COALESCE(capability_revoked_at,?),capability_version=capability_version+1,previous_token_hash=NULL,rotation_key=NULL,updated_at=? WHERE id=? AND capability_revoked_at IS NULL').bind(time,time,id),
    ...cancelAssistantTransferStatements(db,id,time),
    db.prepare('INSERT INTO portal_audit(id,actor_id,action,entity_id,created_at) VALUES (?,?,?,?,?)').bind(newId(),asOwner?owner.id:'assistant-capability','assistant.capability_revoked',id,time),
  ],{guest:!asOwner});
  return reply({revoked:true,expiresAt:row.capability_expires_at});
}
async function rotateCapability(request:Request,env:WorkerEnv,id:string,owner:Owner){
  const db=database(env),b=await bodyOf(request);fields(b,['nextToken','idempotencyKey']);
  const requestKey=key(b.idempotencyKey),nextToken=string(b.nextToken),oldToken=request.headers.get('x-knaba-conversation')??'';
  if(!/^[0-9a-f]{64}$/.test(nextToken)||!/^[0-9a-f]{64}$/.test(oldToken)||nextToken===oldToken)fail(422,'validation','Ungültiger neuer Zugangscode.');
  const nextHash=await digest(nextToken),oldHash=await digest(oldToken);
  const existing=await db.prepare('SELECT * FROM assistant_conversations WHERE id=?').bind(id).first<Row>();
  // Retrying rotation requires BOTH credentials; the old token alone cannot recover its replacement.
  if(existing&&activeAssistantCapability(existing)&&existing.rotation_key===requestKey&&existing.previous_token_hash===oldHash&&existing.token_hash===nextHash)return reply({rotated:true,expiresAt:existing.capability_expires_at});
  const row=await requireConversation(db,id,request,owner);
  await assistantCommit(db,env,owner,row,[
    db.prepare('UPDATE assistant_conversations SET previous_token_hash=token_hash,token_hash=?,rotation_key=?,capability_version=capability_version+1 WHERE id=?').bind(nextHash,requestKey,id),
    db.prepare('INSERT INTO portal_audit(id,actor_id,action,entity_id,created_at) VALUES (?,?,?,?,?)').bind(newId(),'assistant-capability','assistant.capability_rotated',id,now()),
  ],{guest:true});
  return reply({rotated:true,expiresAt:row.capability_expires_at});
}
async function flushAfter(response:Promise<Response>,env:WorkerEnv,ctx?:WorkerContext):Promise<Response> {
  const result=await response;
  if(result.ok && ctx && notificationDeliveryEnabled(env)){
    ctx.waitUntil(drainOwnerNotifications(env).then(()=>undefined).catch(()=>undefined));
  }
  return result;
}

async function routeAssistant(request:Request,env:WorkerEnv,owner:Owner,ctx?:WorkerContext):Promise<Response>{
    const path=new URL(request.url).pathname.replace(/\/$/,'');
    if(path==='/api/assistant/captcha'&&request.method==='GET'){
      const config=captchaConfig(env);
      return reply(config,config.unavailable?503:200);
    }
    if(path==='/api/assistant/conversations'&&request.method==='POST')return await createConversation(request,env);
    if(path==='/api/assistant/owner/notifications'&&request.method==='GET'){
      await requireOwner(owner);
      const rows=(await database(env).prepare('SELECT status,COUNT(*) AS count FROM assistant_notifications GROUP BY status').all<{status:string;count:number}>()).results??[];
      return reply({enabled:notificationDeliveryEnabled(env),counts:Object.fromEntries(rows.map(r=>[r.status,r.count]))});
    }
    if(path==='/api/assistant/owner/notifications/dispatch'&&request.method==='POST'){
      await requireOwner(owner);
      const b=await bodyOf(request);fields(b,[]);
      return reply({...await drainOwnerNotifications(env),enabled:notificationDeliveryEnabled(env)});
    }
    if(path==='/api/assistant/owner/conversations'&&request.method==='GET')return await inbox(request,env,owner);
    const transferMatch=path.match(/^\/api\/assistant\/(owner\/)?conversations\/([0-9a-f-]{36})\/erp-(draft|consent|queue|cancel)$/i);
    if(transferMatch&&request.method==='POST'){
      const asOwner=Boolean(transferMatch[1]),action=transferMatch[3] as 'draft'|'consent'|'queue'|'cancel';
      if((asOwner&&action==='consent')||(!asOwner&&!['consent','cancel'].includes(action)))fail(404,'not_found','Nicht verfügbar.');
      const db=database(env),row=await requireConversation(db,transferMatch[2],request,owner,asOwner),body=await bodyOf(request);
      await assistantTransferAction(db,env,owner,row,action,body,!asOwner);
      return thread(db,(await db.prepare('SELECT * FROM assistant_conversations WHERE id=?').bind(row.id).first<Row>())!);
    }
    const ownerThread=path.match(/^\/api\/assistant\/owner\/conversations\/([0-9a-f-]{36})$/i);
    if(ownerThread&&request.method==='GET'){
      const db=database(env);return thread(db,await requireConversation(db,ownerThread[1],request,owner,true));
    }
    const ownerMatch=path.match(/^\/api\/assistant\/owner\/conversations\/([0-9a-f-]{36})\/(messages|offers|status|revoke)$/i);
    if(ownerMatch&&request.method==='POST'){
      if(ownerMatch[2]==='revoke')return await revokeCapability(request,env,ownerMatch[1],owner,true);
      if(ownerMatch[2]==='messages')return await ownerMessage(request,env,ownerMatch[1],owner);
      if(ownerMatch[2]==='offers')return await ownerOffer(request,env,ownerMatch[1],owner);
      return await ownerStatus(request,env,ownerMatch[1],owner);
    }
    const capabilityMatch=path.match(/^\/api\/assistant\/conversations\/([0-9a-f-]{36})\/(revoke|rotate)$/i);
    if(capabilityMatch&&request.method==='POST')return capabilityMatch[2]==='revoke'?revokeCapability(request,env,capabilityMatch[1],owner):rotateCapability(request,env,capabilityMatch[1],owner);
    const threadMatch=path.match(/^\/api\/assistant\/conversations\/([0-9a-f-]{36})$/i);
    if(threadMatch&&request.method==='GET'){
      const db=database(env);return thread(db,await requireConversation(db,threadMatch[1],request,owner));
    }
    const messageMatch=path.match(/^\/api\/assistant\/conversations\/([0-9a-f-]{36})\/(messages|handoff)$/i);
    if(messageMatch&&request.method==='POST')return await flushAfter(messageMatch[2]==='messages'?guestMessage(request,env,messageMatch[1],owner):handoff(request,env,messageMatch[1],owner),env,ctx);
    const decisionMatch=path.match(/^\/api\/assistant\/conversations\/([0-9a-f-]{36})\/offers\/([0-9a-f-]{36})\/decision$/i);
    if(decisionMatch&&request.method==='POST')return await flushAfter(decide(request,env,decisionMatch[1],decisionMatch[2],owner),env,ctx);
    return reply({error:{code:'not_found',message:'Nicht verfügbar.'}},404);
}
export async function handleAssistant(request:Request,env:WorkerEnv,owner:Owner,ctx?:WorkerContext):Promise<Response>{
  try{
    const result=await routeAssistant(request,env,owner,ctx),path=new URL(request.url).pathname.replace(/\/$/,'');
    if(result.ok&&path.startsWith('/api/assistant/owner/'))await requireOwner(owner);
    const guest=path.match(/^\/api\/assistant\/conversations\/([0-9a-f-]{36})(?:\/(.*))?$/i);
    if(result.ok&&guest&&!['rotate','revoke'].includes(guest[2]??''))await requireConversation(database(env),guest[1],request,owner);
    return result;
  }catch(error){
    if(error instanceof Fault||error instanceof AssistantLifecycleError)return reply({error:{code:error.code,message:error.message}},error.status);
    return reply({error:{code:'unavailable',message:'Der Dienst ist derzeit nicht verfügbar.'}},503);
  }
}
