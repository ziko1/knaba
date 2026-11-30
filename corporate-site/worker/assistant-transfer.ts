import {validateInquiry,type InquiryData} from '../src/lib/inquiry';
import {assistantLocale} from '../src/lib/assistant-knowledge';
import type {D1Database,WorkerEnv} from './types';
import {assistantCommit,assistantDigest,assistantFail,cancelAssistantTransferStatements,type AssistantOwner,type AssistantRow} from './assistant-lifecycle';

export type AssistantLeadDraft=Omit<InquiryData,'message'>&{address:string};
const columns=['service','objectType','postcode','area','frequency','name','email','phone','address'] as const;
function exact(value:unknown,allowed:readonly string[]):Record<string,unknown>{
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==allowed.length||Object.keys(value).some(key=>!allowed.includes(key)))return assistantFail(422,'validation','Bitte den vollständigen Datensatz prüfen.');
  return value as Record<string,unknown>;
}
export function normalizeAssistantLeadDraft(value:unknown):AssistantLeadDraft{
  const data=exact(value,columns),out={} as AssistantLeadDraft;
  for(const column of columns){if(typeof data[column]!=='string'||String(data[column]).length>300||/[\u0000-\u001f\u007f]/.test(String(data[column])))return assistantFail(422,'validation','Bitte die Eingaben prüfen.');out[column]=String(data[column]).trim();}
  out.email=out.email.toLowerCase();
  if(out.address.length>200||Object.keys(validateInquiry({...out,message:''})).length)assistantFail(422,'validation','Bitte Kontakt, Leistung und Objektdaten prüfen.');
  return out;
}
const version=(value:unknown)=>{if(!Number.isSafeInteger(value)||Number(value)<0)assistantFail(422,'version','Bitte die aktuelle Version laden.');return Number(value);};
const key=(value:unknown)=>{if(typeof value!=='string'||!/^[a-zA-Z0-9_-]{16,100}$/.test(value))return assistantFail(422,'idempotency','Ungültige Anfragekennung.');return value;};
const hash=(value:unknown)=>{if(typeof value!=='string'||!/^[0-9a-f]{64}$/.test(value))return assistantFail(422,'validation','Ungültiger Datenfingerabdruck.');return value;};
const current=(db:D1Database,id:string)=>db.prepare('SELECT * FROM assistant_erp_transfers WHERE conversation_id=?').bind(id).first<AssistantRow>();
async function checkedDraft(row:AssistantRow):Promise<AssistantLeadDraft>{
  let draft;try{draft=normalizeAssistantLeadDraft(JSON.parse(String(row.draft_json)));}catch{return assistantFail(503,'unavailable','Der Datensatz muss geprüft werden.');}
  if(await assistantDigest(JSON.stringify(draft))!==row.draft_hash)return assistantFail(503,'unavailable','Der Datenfingerabdruck wurde geändert.');
  return draft;
}
export async function assistantTransferView(db:D1Database,id:string){
  const row=await current(db,id);if(!row)return null;
  const draft=await checkedDraft(row),delivery=row.request_id?await db.prepare('SELECT status,last_error,erp_effect_id FROM site_erp_outbox WHERE request_id=?').bind(row.request_id).first<AssistantRow>():null;
  return {draft,hash:row.draft_hash,version:row.version,state:row.state,consentedAt:row.consented_at,consentRevokedAt:row.consent_revoked_at,requestId:row.request_id,
    delivery:delivery?{status:delivery.status,error:delivery.last_error,effectId:delivery.erp_effect_id}:null};
}

/** Only these reviewed facts cross the ERP boundary. No transcript, inferred
 * summary, permission, money, worker assignment or location trace is copied. */
export async function assistantTransferAction(db:D1Database,env:WorkerEnv,owner:AssistantOwner,conversation:AssistantRow,action:'draft'|'consent'|'queue'|'cancel',body:Record<string,unknown>,guest=false){
  const id=String(conversation.id),time=new Date().toISOString();
  if(action==='draft'){
    exact(body,['version','idempotencyKey','draft']);
    const expected=version(body.version),mutation=key(body.idempotencyKey),draft=normalizeAssistantLeadDraft(body.draft),json=JSON.stringify(draft),digest=await assistantDigest(json),requestHash=await assistantDigest(JSON.stringify([expected,draft]));
    const old=await current(db,id);
    if(old?.last_mutation===mutation){if(old.request_hash!==requestHash)assistantFail(409,'idempotency_conflict','Die Anfragekennung gehört zu anderen Daten.');return assistantTransferView(db,id);}
    if(old?.request_id||(old?old.version!==expected:expected!==0))assistantFail(409,'conflict','Bitte die aktuelle Version laden. Bereits übertragene Daten werden hier nicht ersetzt.');
    await assistantCommit(db,env,owner,conversation,[
      db.prepare("INSERT INTO assistant_erp_transfers(conversation_id,draft_json,draft_hash,version,state,created_at,updated_at,last_mutation,request_hash) VALUES (?,?,?,1,'DRAFT',?,?,?,?) ON CONFLICT(conversation_id) DO UPDATE SET draft_json=excluded.draft_json,draft_hash=excluded.draft_hash,version=assistant_erp_transfers.version+1,state='DRAFT',consented_at=NULL,consent_token_version=NULL,consent_revoked_at=NULL,updated_at=excluded.updated_at,last_mutation=excluded.last_mutation,request_hash=excluded.request_hash").bind(id,json,digest,time,time,mutation,requestHash),
      db.prepare('INSERT INTO portal_audit(id,actor_id,action,entity_id,created_at) VALUES (?,?,?,?,?)').bind(crypto.randomUUID(),owner.id,'assistant.erp_draft',id,time),
    ],{active:true,condition:"EXISTS (SELECT 1 FROM assistant_conversations WHERE id=? AND status!='closed') AND ((?=0 AND NOT EXISTS (SELECT 1 FROM assistant_erp_transfers WHERE conversation_id=?)) OR EXISTS (SELECT 1 FROM assistant_erp_transfers WHERE conversation_id=? AND version=? AND request_id IS NULL))",values:[id,expected,id,id,expected]});
    return assistantTransferView(db,id);
  }
  const row=await current(db,id);if(!row)assistantFail(404,'not_found','Kein Datensatz zur Übertragung vorhanden.');
  if(action==='cancel'){
    exact(body,['version','hash']);const expected=version(body.version),digest=hash(body.hash);
    if(row.draft_hash!==digest)assistantFail(409,'conflict','Bitte die aktuelle Version laden.');
    if(row.state==='CANCELLED')return assistantTransferView(db,id);
    if(row.version!==expected)assistantFail(409,'conflict','Bitte die aktuelle Version laden.');
    await assistantCommit(db,env,owner,conversation,[...cancelAssistantTransferStatements(db,id,time),db.prepare('INSERT INTO portal_audit(id,actor_id,action,entity_id,created_at) VALUES (?,?,?,?,?)').bind(crypto.randomUUID(),guest?'assistant-capability':owner.id,'assistant.erp_consent_revoked',id,time)],{guest,condition:'EXISTS (SELECT 1 FROM assistant_erp_transfers WHERE conversation_id=? AND version=? AND draft_hash=?)',values:[id,expected,digest]});
    return assistantTransferView(db,id);
  }
  if(action==='consent'){
    exact(body,['version','hash','decision']);const expected=version(body.version),digest=hash(body.hash);
    if(body.decision!=='approved'&&body.decision!=='declined')assistantFail(422,'validation','Bitte zustimmen oder ablehnen.');
    const target=body.decision==='approved'?'APPROVED':'DECLINED';
    if(row.draft_hash!==digest)assistantFail(409,'conflict','Die geprüften Daten wurden inzwischen geändert.');
    if(row.state===target&&row.version===expected+1)return assistantTransferView(db,id);
    if(row.state!=='DRAFT'||row.version!==expected)assistantFail(409,'conflict','Bitte den aktuellen Entwurf prüfen.');
    await assistantCommit(db,env,owner,conversation,[
      db.prepare('UPDATE assistant_erp_transfers SET state=?,version=version+1,consented_at=?,consent_token_version=?,updated_at=? WHERE conversation_id=?').bind(target,target==='APPROVED'?time:null,target==='APPROVED'?conversation.capability_version:null,time,id),
      db.prepare('INSERT INTO portal_audit(id,actor_id,action,entity_id,created_at) VALUES (?,?,?,?,?)').bind(crypto.randomUUID(),'assistant-capability',target==='APPROVED'?'assistant.erp_consent_approved':'assistant.erp_consent_declined',id,time),
    ],{guest:true,condition:"EXISTS (SELECT 1 FROM assistant_erp_transfers WHERE conversation_id=? AND version=? AND draft_hash=? AND state='DRAFT' AND request_id IS NULL)",values:[id,expected,digest]});
    return assistantTransferView(db,id);
  }
  exact(body,['version','hash','idempotencyKey']);const expected=version(body.version),digest=hash(body.hash),mutation=key(body.idempotencyKey);
  if(row.draft_hash!==digest)assistantFail(409,'conflict','Die geprüften Daten wurden inzwischen geändert.');
  if(row.state==='QUEUED'&&row.request_id)return assistantTransferView(db,id);
  if(row.version!==expected||row.state!=='APPROVED'||!row.consented_at||row.consent_revoked_at)assistantFail(409,'consent_required','Der Besucher muss genau diesen Entwurf freigeben.');
  const draft=await checkedDraft(row),requestId=crypto.randomUUID(),scope='assistant:'+id,locale=assistantLocale(conversation.locale).toUpperCase();
  await assistantCommit(db,env,owner,conversation,[
    db.prepare("INSERT INTO cleaning_requests (id,client_id,service,object_type,postcode,area,frequency,message,contact_name,email,phone,address,status,dedupe_scope,idempotency_key,payload_hash,privacy_version,created_at,updated_at,last_mutation) VALUES (?,NULL,?,?,?,?,?,'',?,?,?,?,'new',?,?,?,?,?,?,?)")
      .bind(requestId,draft.service,draft.objectType,draft.postcode,draft.area,draft.frequency,draft.name,draft.email,draft.phone,draft.address,scope,mutation,digest,conversation.privacy_version,time,time,mutation),
    db.prepare("UPDATE assistant_erp_transfers SET request_id=?,state='QUEUED',version=version+1,updated_at=? WHERE conversation_id=?").bind(requestId,time,id),
    db.prepare('INSERT INTO site_erp_outbox(id,request_id,locale,source_json,created_at,updated_at) VALUES (?,?,?,?,?,?)').bind(requestId,requestId,locale,JSON.stringify({referralCode:'assistant-'+id}),time,time),
    db.prepare('INSERT INTO portal_audit(id,actor_id,action,entity_id,created_at) VALUES (?,?,?,?,?)').bind(crypto.randomUUID(),owner.id,'assistant.erp_queued',id,time),
  ],{active:true,condition:"EXISTS (SELECT 1 FROM assistant_erp_transfers WHERE conversation_id=? AND version=? AND draft_hash=? AND state='APPROVED' AND consented_at IS NOT NULL AND consent_revoked_at IS NULL AND request_id IS NULL) AND EXISTS (SELECT 1 FROM assistant_conversations WHERE id=? AND status!='closed')",values:[id,expected,digest,id]});
  return assistantTransferView(db,id);
}
