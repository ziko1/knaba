import type {D1Database,D1Statement,WorkerEnv} from './types';

export type AssistantRow=Record<string,unknown>;
export type AssistantOwner={isOwner:boolean;id:string|null;recheck:()=>Promise<boolean>};
export const ASSISTANT_CAPABILITY_TTL_MS=7*24*60*60*1000;
export class AssistantLifecycleError extends Error{
  constructor(readonly status:number,readonly code:string,message:string){super(message);}
}
export function assistantFail(status:number,code:string,message:string):never{throw new AssistantLifecycleError(status,code,message);}
export async function currentAssistantOwner(owner:AssistantOwner):Promise<void>{
  if(!owner.isOwner||!owner.id||typeof owner.recheck!=='function'||await owner.recheck()!==true)assistantFail(403,'forbidden','Die Inhabersitzung ist nicht mehr gültig.');
}
export function activeAssistantCapability(row:AssistantRow,at=Date.now()):boolean{
  return !row.capability_revoked_at&&typeof row.capability_expires_at==='string'&&Number.isFinite(Date.parse(row.capability_expires_at))&&Date.parse(row.capability_expires_at)>at&&Number.isSafeInteger(row.capability_version)&&Number(row.capability_version)>0;
}
export async function assistantDigest(value:string):Promise<string>{
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))),part=>part.toString(16).padStart(2,'0')).join('');
}
export function assistantSecret():string{return Array.from(crypto.getRandomValues(new Uint8Array(32)),part=>part.toString(16).padStart(2,'0')).join('');}

/** Assertion insert and all mutations share D1's transaction. A false CHECK
 * rolls back messages, consent, queue and audit together. No guard row persists. */
export async function assistantCommit(db:D1Database,env:WorkerEnv,owner:AssistantOwner,row:AssistantRow,statements:D1Statement[],options:{guest?:boolean;active?:boolean;condition?:string;values?:unknown[]}={}){
  if(!options.guest)await currentAssistantOwner(owner);
  const guard=crypto.randomUUID();
  let condition='EXISTS (SELECT 1 FROM assistant_conversations WHERE id=?';
  const values:unknown[]=[row.id];
  if(options.guest||options.active){
    condition+=" AND token_hash=? AND capability_version=? AND capability_revoked_at IS NULL AND capability_expires_at>strftime('%Y-%m-%dT%H:%M:%fZ','now')";
    values.push(row.token_hash,row.capability_version);
  }
  condition+=')';
  if(options.condition){condition+=' AND ('+options.condition+')';values.push(...options.values??[]);}
  const batch=[db.prepare(`INSERT INTO assistant_transaction_guards(id,valid) VALUES (?,CASE WHEN ${condition} THEN 1 ELSE 0 END)`).bind(guard,...values),...statements,db.prepare('DELETE FROM assistant_transaction_guards WHERE id=?').bind(guard)];
  let result;
  try{result=!options.guest&&env.ASSISTANT_OWNER_BATCH?await env.ASSISTANT_OWNER_BATCH(batch):await db.batch(batch);}
  catch(error){
    if(String(error).includes('assistant_guard_valid')){
      const current=options.guest?await db.prepare('SELECT * FROM assistant_conversations WHERE id=?').bind(row.id).first<AssistantRow>():null;
      const invalid=options.guest&&(!current||!activeAssistantCapability(current)||current.token_hash!==row.token_hash||current.capability_version!==row.capability_version);
      assistantFail(invalid?404:409,invalid?'not_found':'conflict','Die Freigabe oder der Datensatz wurde inzwischen geändert.');
    }
    throw error;
  }
  if(!result)assistantFail(403,'forbidden','Die Inhabersitzung wurde widerrufen.');
  return result.slice(1,-1);
}

const CURSOR_TTL=15*60*1000;
type Cursor={v:1;owner:string;snapshot:number;created:string;id:string;expires:number};
const iso=(value:unknown):value is string=>typeof value==='string'&&value.length===24&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString()===value;
const uuid=(value:unknown):value is string=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
const encode=(value:string)=>btoa(value).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
const decode=(value:string)=>atob(value.replaceAll('-','+').replaceAll('_','/'));
async function cursorKey(db:D1Database):Promise<CryptoKey>{
  await db.prepare("INSERT OR IGNORE INTO assistant_cursor_keys(id,secret) VALUES ('inbox-v1',?)").bind(assistantSecret()).run();
  const row=await db.prepare("SELECT secret FROM assistant_cursor_keys WHERE id='inbox-v1'").first<{secret:string}>();
  if(!row||!/^[0-9a-f]{64}$/.test(row.secret))assistantFail(503,'unavailable','Postfach derzeit nicht verfügbar.');
  return crypto.subtle.importKey('raw',new TextEncoder().encode(row.secret),{name:'HMAC',hash:'SHA-256'},false,['sign','verify']);
}
async function signCursor(value:Cursor,key:CryptoKey):Promise<string>{
  const body=encode(JSON.stringify(value)),signature=new Uint8Array(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(body)));
  return body+'.'+encode(String.fromCharCode(...signature));
}
async function readCursor(raw:string,key:CryptoKey,owner:string):Promise<Cursor>{
  if(raw.length>1000||!/^[-A-Za-z0-9_]+\.[-A-Za-z0-9_]{43}$/.test(raw))return assistantFail(422,'cursor','Ungültige Seitenkennung.');
  try{
    const [body,signature]=raw.split('.'),mac=Uint8Array.from(decode(signature),char=>char.charCodeAt(0));
    if(await crypto.subtle.verify('HMAC',key,mac,new TextEncoder().encode(body))!==true)throw Error();
    const value=JSON.parse(decode(body)) as Cursor;
    if(!value||Object.keys(value).sort().join(',')!=='created,expires,id,owner,snapshot,v'||value.v!==1||value.owner!==owner||!Number.isSafeInteger(value.snapshot)||value.snapshot<0||!iso(value.created)||!uuid(value.id)||!Number.isSafeInteger(value.expires)||value.expires<=Date.now()||value.expires>Date.now()+CURSOR_TTL)throw Error();
    return value;
  }catch{return assistantFail(422,'cursor','Die Seitenkennung ist ungültig oder abgelaufen. Bitte aktualisieren.');}
}
/** Newest conversation first, not mutable last-message order. A first-handoff
 * AUTOINCREMENT registry freezes membership without a capped materialized list. */
export async function assistantInboxPage(request:Request,db:D1Database,owner:AssistantOwner){
  await currentAssistantOwner(owner);
  const params=new URL(request.url).searchParams;
  if([...params.keys()].some(key=>key!=='cursor')||params.getAll('cursor').length>1)assistantFail(422,'cursor','Unbekannte Seitenparameter.');
  const key=await cursorKey(db),ownerHash=await assistantDigest(owner.id!);
  const raw=params.get('cursor'),cursor=raw?await readCursor(raw,key,ownerHash):null;
  const snapshot=cursor?.snapshot??Number((await db.prepare('SELECT COALESCE(MAX(sequence),0) AS maximum FROM assistant_inbox_order').first<{maximum:number}>())?.maximum??0);
  const after=cursor?' AND (i.created_at<? OR (i.created_at=? AND i.conversation_id<?))':'';
  const rows=(await db.prepare(`SELECT c.id,c.locale,c.status,c.contact_name AS contactName,c.contact_email AS contactEmail,c.contact_phone AS contactPhone,c.created_at AS createdAt,c.updated_at AS updatedAt,i.created_at AS sortCreatedAt,
    (SELECT content FROM assistant_messages WHERE conversation_id=c.id ORDER BY created_at DESC,rowid DESC LIMIT 1) AS preview
    FROM assistant_inbox_order i JOIN assistant_conversations c ON c.id=i.conversation_id WHERE i.sequence<=?${after}
    ORDER BY i.created_at DESC,i.conversation_id DESC LIMIT 101`).bind(snapshot,...(cursor?[cursor.created,cursor.created,cursor.id]:[])).all<AssistantRow>()).results??[];
  await currentAssistantOwner(owner);
  const page=rows.slice(0,100),last=page.at(-1);
  const nextCursor=rows.length>100&&last?await signCursor({v:1,owner:ownerHash,snapshot,created:String(last.sortCreatedAt),id:String(last.id),expires:cursor?.expires??Date.now()+CURSOR_TTL},key):null;
  return {conversations:page.map(({sortCreatedAt:_,...row})=>row),limited:!!nextCursor,nextCursor,order:'created_desc',snapshot};
}

/** A withdrawal stops future attempts. A confirmed prior receipt is retained;
 * an in-flight lease finishes through the dispatcher's reconciliation path. */
export function cancelAssistantTransferStatements(db:D1Database,id:string,time:string):D1Statement[]{
  return [
    db.prepare("UPDATE cleaning_requests SET status='cancelled',version=version+1,updated_at=? WHERE id=(SELECT request_id FROM assistant_erp_transfers WHERE conversation_id=?) AND status!='cancelled' AND NOT EXISTS (SELECT 1 FROM site_erp_outbox o WHERE o.request_id=cleaning_requests.id AND o.status='APPLIED')").bind(time,id),
    db.prepare("UPDATE site_erp_outbox SET status=CASE WHEN envelope_sha256 IS NOT NULL OR attempts>0 THEN 'UNKNOWN' ELSE 'BLOCKED' END,last_error='ASSISTANT_CONSENT_REVOKED',updated_at=?,completed_at=? WHERE request_id=(SELECT request_id FROM assistant_erp_transfers WHERE conversation_id=?) AND status='PENDING'").bind(time,time,id),
    db.prepare("UPDATE assistant_erp_transfers SET state='CANCELLED',consent_revoked_at=COALESCE(consent_revoked_at,?),updated_at=?,version=version+1 WHERE conversation_id=? AND state!='CANCELLED'").bind(time,time,id),
  ];
}
