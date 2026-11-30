import {createHash,createHmac,randomBytes,randomUUID,timingSafeEqual} from 'node:crypto';
import {z} from 'zod';
import {assert,DomainError,type Actor,type CommandContext,type CommandRegistry,type Data,type Entity,type Transaction} from '../../packages/domain/core.ts';
import {batchInputSchema,importDefinitions,type ImportType} from '../../packages/imports/batch.ts';

const processKey=randomBytes(32);
function canonical(value:any):string{if(value===null||typeof value!=='object')return JSON.stringify(value);if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';return '{'+Object.keys(value).sort().filter(k=>value[k]!==undefined).map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}';}
const digest=(value:unknown)=>createHash('sha256').update(canonical(value)).digest('hex');
const mapId=(i:Data,key:string)=>digest({source:i.source,type:i.type,externalKey:key});
const authority=(a:Actor)=>digest({user:a.userId,company:a.companyId,roles:[...a.roles].sort(),permissions:[...a.permissions].sort(),sites:[...a.siteIds].sort(),warehouses:[...a.warehouseIds].sort(),customers:[...a.customerIds].sort()});
const tokenSchema=z.object({v:z.literal(1),nonce:z.string().uuid(),actor:z.string(),company:z.string(),authority:z.string(),input:z.string(),state:z.string(),issued:z.number().int(),expires:z.number().int()}).strict();
function immutable<T>(value:T):T{const pending:object[]=[value as object];while(pending.length){const item=pending.pop()!;if(!item||typeof item!=='object'||Object.isFrozen(item))continue;for(const child of Object.values(item))if(child&&typeof child==='object')pending.push(child);Object.freeze(item);}return value;}

/** Domain handlers run unchanged in this isolated preview overlay. No writes or events reach PostgreSQL. */
class PreviewTransaction implements Transaction{
 private snapshots=new Map<string,Entity[]>();private changes=new Map<string,Entity>();
 constructor(private base:Transaction,private company:string,private now:string){}
 private async snapshot(kind:string){if(!this.snapshots.has(kind))this.snapshots.set(kind,(await this.base.list(kind)).map(immutable));return this.snapshots.get(kind)!;}
 async list<T extends Data=Data>(kind:string):Promise<Entity<T>[]>{const values=new Map((await this.snapshot(kind)).map(e=>[e.id,e]));for(const e of this.changes.values())if(e.kind===kind)values.set(e.id,e);return [...values.values()] as Entity<T>[];}
 async get<T extends Data=Data>(kind:string,id:string):Promise<Entity<T>>{const e=(await this.list<T>(kind)).find(e=>e.id===id);assert(e,'NOT_FOUND_SAFE');return e;}
 async add<T extends Data=Data>(kind:string,data:T,id=randomUUID()):Promise<Entity<T>>{assert(!(await this.list(kind)).some(e=>e.id===id),'VERSION_CONFLICT');const e:Entity<T>={kind,id,companyId:this.company,version:1,data:structuredClone(data),createdAt:this.now,updatedAt:this.now};this.changes.set(kind+':'+id,immutable(e));return structuredClone(e);}
 async save(e:Entity,data:Data,version=e.version){const old=await this.get(e.kind,e.id);assert(old.companyId===this.company&&old.version===version,'VERSION_CONFLICT');const next={...old,data:structuredClone(data),version:old.version+1,updatedAt:this.now};this.changes.set(e.kind+':'+e.id,immutable(next));return structuredClone(next);}
 async event(_type:string,_data:Data){}
 checkpoint(){return new Map(this.changes);}
 rollback(checkpoint:Map<string,Entity>){this.changes=checkpoint;}
 fingerprint(){return digest([...this.snapshots.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([kind,rows])=>({kind,versions:rows.map(e=>[e.id,e.version]).sort(([a],[b])=>String(a).localeCompare(String(b)))})));}
}

/** Read each source collection once in the locked commit transaction and keep
 * its cache consistent with canonical writes. No cache survives the request. */
class ImportWriteCache implements Transaction{
 private collections=new Map<string,Map<string,Entity>>();
 constructor(private base:Transaction){}
 async list<T extends Data=Data>(kind:string):Promise<Entity<T>[]>{if(!this.collections.has(kind))this.collections.set(kind,new Map((await this.base.list(kind)).map(e=>[e.id,immutable(e)])));return [...this.collections.get(kind)!.values()] as Entity<T>[];}
 get<T extends Data=Data>(kind:string,id:string){return this.base.get<T>(kind,id);}
 async add<T extends Data=Data>(kind:string,data:T,id?:string){const result=await this.base.add(kind,data,id);this.collections.get(kind)?.set(result.id,immutable(structuredClone(result)));return result;}
 async save(e:Entity,data:Data,version?:number){const result=await this.base.save(e,data,version);this.collections.get(e.kind)?.set(e.id,immutable(structuredClone(result)));return result;}
 event(type:string,data:Data){return this.base.event(type,data);}
}

/** Repeated imports and cached receipts never bypass the current entity scope. */
export async function authorizeImportedEntity(c:CommandContext,type:ImportType,entity:Entity){
 const definition=importDefinitions[type];assert(entity.companyId===c.actor.companyId&&entity.kind===definition.kind,'NOT_FOUND_SAFE');
 if(type==='SITE')c.requireSite(entity.id);
 if(type==='PAYROLL'){assert(c.actor.roles.includes('ACCOUNTANT'),'ACCESS_DENIED');c.requireOwn(entity.data.employeeId);}
 if(type==='EMPLOYEE'){
  const sites=entity.data.userId?(await c.tx.get('user',entity.data.userId)).data.siteIds:entity.data.siteIds;
  assert(c.actor.permissions.includes('scope.company')||Array.isArray(sites)&&sites.length>0,'ACCESS_DENIED');for(const siteId of sites??[])c.requireSite(siteId);
 }
}
export async function authorizeBatchImportReceipt(c:CommandContext,input:Data,result:Data){
 const definition=importDefinitions[input.type as ImportType];assert(definition&&Array.isArray(result.rows)&&result.type===input.type&&result.source===input.source,'ACCESS_DENIED');
 const current=c.forPermission?await c.forPermission(definition.permission):c;assert(current.actor.permissions.includes(definition.permission),'ACCESS_DENIED');
 assert(!current.actor.roles.some(r=>['CLIENT','CUSTOMER','EXTERNAL_BAULEITER','GUEST','SERVICE_ACCOUNT'].includes(r)),'ACCESS_DENIED');
 for(const row of result.rows){assert(row.kind===definition.kind,'ACCESS_DENIED');await authorizeImportedEntity(current,input.type,await current.tx.get(definition.kind,row.entityId));}
}

export function createBatchImportCommands(commands:CommandRegistry,mode:string,configuredKey?:string):CommandRegistry{
 function key(){const value=configuredKey??process.env.AUTH_ENCRYPTION_KEY??process.env.SESSION_SECRET;assert(mode!=='PRODUCTION'||Boolean(value&&value.length>=32),'MISSING_CONFIGURATION',{reason:'IMPORT_CONFIRMATION_SIGNING_KEY_REQUIRED'});return value?createHmac('sha256',value).update('knaba-file-import-confirmation-v1').digest():processKey;}
 function sign(payload:Data){const body=Buffer.from(JSON.stringify(payload)).toString('base64url');return body+'.'+createHmac('sha256',key()).update(body).digest('base64url');}
 function verify(token:string){const [body,signature,...rest]=token.split('.');assert(body&&signature&&!rest.length,'INVALID_STATE',{reason:'IMPORT_CONFIRMATION_INVALID'});const expected=createHmac('sha256',key()).update(body).digest(),actual=Buffer.from(signature,'base64url');assert(actual.length===expected.length&&timingSafeEqual(actual,expected),'INVALID_STATE',{reason:'IMPORT_CONFIRMATION_INVALID'});try{return tokenSchema.parse(JSON.parse(Buffer.from(body,'base64url').toString('utf8')));}catch{throw new DomainError('INVALID_STATE',{reason:'IMPORT_CONFIRMATION_INVALID'});}}
 async function scoped(c:CommandContext,type:ImportType){const d=importDefinitions[type],current=c.forPermission?await c.forPermission(d.permission):c;assert(current.actor.permissions.includes(d.permission)&&!current.actor.roles.some(r=>['CLIENT','CUSTOMER','EXTERNAL_BAULEITER','GUEST','SERVICE_ACCOUNT'].includes(r)),'ACCESS_DENIED');return current;}
 async function normalized(i:Data):Promise<Data>{return {...i,rows:i.rows.map((r:Data)=>({externalKey:r.externalKey,input:importDefinitions[i.type as ImportType].schema.parse(r.input)}))};}
 async function executeRow(c:CommandContext,i:Data,row:Data){
  const d=importDefinitions[i.type as ImportType],mapping=(await c.tx.list('file_import_mapping')).find(e=>e.id===mapId(i,row.externalKey)),hash=digest(row.input);
  if(mapping){assert(mapping.companyId===c.actor.companyId&&mapping.data.inputHash===hash&&mapping.data.type===i.type&&mapping.data.source===i.source&&mapping.data.kind===d.kind,'INVALID_STATE',{reason:'EXTERNAL_KEY_CONFLICT'});const existing=await c.tx.get(d.kind,mapping.data.entityId);assert(existing.companyId===c.actor.companyId,'NOT_FOUND_SAFE');await authorizeImportedEntity(c,i.type,existing);return {action:'UNCHANGED',entityId:existing.id,kind:existing.kind};}
  const result=await commands[d.command]!.handler(c,row.input);
  assert(typeof result.id==='string','INVALID_STATE');
  await c.tx.add('file_import_mapping',{source:i.source,type:i.type,externalKey:row.externalKey,inputHash:hash,kind:d.kind,entityId:result.id},mapId(i,row.externalKey));
  return {action:'CREATE',entityId:result.id,kind:d.kind,...i.type==='EMPLOYEE'?{state:result.state,invitation:result.invitation}:{}};
 }
 async function inspect(c:CommandContext,i:Data){
  const overlay=new PreviewTransaction(c.tx,c.actor.companyId,c.now),rows:Data[]=[],seen=new Set<string>();
  for(const [index,row]of i.rows.entries()){
   const checkpoint=overlay.checkpoint();
   try{assert(!seen.has(row.externalKey),'VALIDATION_ERROR',{reason:'EXTERNAL_KEY_DUPLICATE'});seen.add(row.externalKey);const result=await executeRow({...c,tx:overlay},i,row);rows.push({row:index+1,externalKey:row.externalKey,action:result.action});}
   catch(error){overlay.rollback(checkpoint);if(!(error instanceof DomainError))throw error;rows.push({row:index+1,externalKey:row.externalKey,action:'ERROR',code:error.code,reason:error.details.reason});}
  }
  return {rows,state:overlay.fingerprint(),canCommit:rows.every(r=>r.action!=='ERROR'),createCount:rows.filter(r=>r.action==='CREATE').length,unchangedCount:rows.filter(r=>r.action==='UNCHANGED').length};
 }
 return {
  'import.batch.preview':{permission:'identity.self',schema:batchInputSchema,handler:async(c,input)=>{
   const i=await normalized(input),current=await scoped(c,i.type),preview=await inspect(current,i),issued=Date.parse(c.now),expires=issued+600000;
   return {...preview,type:i.type,source:i.source,rowCount:i.rows.length,expiresAt:new Date(expires).toISOString(),confirmationToken:preview.canCommit?sign({v:1,nonce:randomUUID(),actor:c.actor.userId,company:c.actor.companyId,authority:authority(current.actor),input:digest(i),state:preview.state,issued,expires}):null};
  }},
  'import.batch.commit':{permission:'identity.self',highRisk:true,schema:batchInputSchema.extend({confirmationToken:z.string().min(50).max(2048),confirmed:z.literal(true)}).strict(),handler:async(c,input)=>{
   const {confirmationToken,confirmed:_,...raw}=input,i=await normalized(raw),current=await scoped(c,i.type),token=verify(confirmationToken),now=Date.parse(c.now);
   assert(token.actor===c.actor.userId&&token.company===c.actor.companyId&&token.authority===authority(current.actor),'ACCESS_DENIED');
   assert(token.issued<=now&&token.expires===token.issued+600000&&now<token.expires,'INVALID_STATE',{reason:'IMPORT_CONFIRMATION_EXPIRED'});
   assert(token.input===digest(i),'VERSION_CONFLICT',{reason:'IMPORT_INPUT_CHANGED'});
   const consumed=(await c.tx.list('file_import_confirmation')).some(e=>e.id===digest(confirmationToken));assert(!consumed,'DUPLICATE_EFFECT',{reason:'IMPORT_CONFIRMATION_USED'});
   const preview=await inspect(current,i);assert(preview.state===token.state,'VERSION_CONFLICT',{reason:'IMPORT_SOURCE_CHANGED'});assert(preview.canCommit,'VALIDATION_ERROR',{reason:'IMPORT_ROWS_INVALID',rows:preview.rows});
   const writing={...current,tx:new ImportWriteCache(current.tx)},rows:Data[]=[];for(const [index,row]of i.rows.entries())rows.push({row:index+1,externalKey:row.externalKey,...await executeRow(writing,i,row)});
   await c.tx.add('file_import_confirmation',{actorId:c.actor.userId,type:i.type,source:i.source,inputHash:token.input,committedAt:c.now,rowCount:rows.length},digest(confirmationToken));
   await c.tx.event('file_import.committed',{type:i.type,source:i.source,rowCount:rows.length,created:preview.createCount,unchanged:preview.unchangedCount});
   return {type:i.type,source:i.source,rows,created:preview.createCount,unchanged:preview.unchangedCount,atomic:true};
  }}
 };
}
