import type {D1Statement,WorkerEnv} from './types';
import {TemplateInputError,BUILTIN_TEMPLATES} from '../src/lib/site-template-contract';
import {parseTemplatePackage,MAX_TEMPLATE_PACKAGE_ZIP_BYTES} from './template-package';
import {fail,hash,resolveTemplate,type TemplateView} from './site-template-read';

export const TEMPLATE_UPLOAD_BODY_BYTES=Math.ceil(MAX_TEMPLATE_PACKAGE_ZIP_BYTES/3)*4+1024;
const PACKAGE_QUOTA=40*1024*1024;
export function base64(bytes:Uint8Array):string{let value='';for(let index=0;index<bytes.length;index+=16384)value+=String.fromCharCode(...bytes.subarray(index,index+16384));return btoa(value);}
export function unbase64(value:unknown):Uint8Array{
  if(typeof value!=='string'||value.length>Math.ceil(MAX_TEMPLATE_PACKAGE_ZIP_BYTES/3)*4||value.length%4||!/^[A-Za-z0-9+/]*={0,2}$/.test(value))return fail(422,'zip_encoding','Ungültige ZIP-Datei.');
  let raw:string;try{raw=atob(value);}catch{return fail(422,'zip_encoding','Ungültige ZIP-Datei.');}
  if(raw.length>MAX_TEMPLATE_PACKAGE_ZIP_BYTES)return fail(413,'zip_size','ZIP-Datei ist zu groß.');
  return Uint8Array.from(raw,char=>char.charCodeAt(0));
}
export async function bytesHash(value:Uint8Array):Promise<string>{return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',Uint8Array.from(value))),byte=>byte.toString(16).padStart(2,'0')).join('');}
export async function templateBatch(env:WorkerEnv,statements:D1Statement[]){
  const results=env.STUDIO_PUBLICATION_BATCH?await env.STUDIO_PUBLICATION_BATCH(statements):await env.DB!.batch(statements);
  if(!results)return fail(403,'forbidden','Die Freigabe wurde geändert. Bitte erneut anmelden.');
  return results;
}
/** Recovery and retention touch only private import attempts, never referenced packages/assets. */
export async function recoverTemplateImports(env:WorkerEnv){
  const now=Date.now();
  await env.DB!.batch([
    env.DB!.prepare("UPDATE studio_template_imports SET state='FAILED',error_code='interrupted',archive_base64='' WHERE state='VALIDATING' AND created_at<?").bind(now-60_000),
    env.DB!.prepare("DELETE FROM studio_template_imports WHERE state<>'VALIDATING' AND expires_at<?").bind(now),
  ]);
}
export async function uploadTemplate(env:WorkerEnv,actorId:string,body:Record<string,unknown>,assertOwner:()=>Promise<void>):Promise<{template:TemplateView;duplicate:boolean;importId:string}>{
  const db=env.DB!,bytes=unbase64(body.zip),archiveHash=await bytesHash(bytes);
  const importId=body.idempotencyKey===undefined?crypto.randomUUID():typeof body.idempotencyKey==='string'&&/^[A-Za-z0-9_-]{16,100}$/.test(body.idempotencyKey)?body.idempotencyKey:fail(422,'idempotency','Ungültige Anfragekennung.');
  await recoverTemplateImports(env);
  const existing=await db.prepare('SELECT * FROM studio_template_imports WHERE id=?').bind(importId).first<Record<string,unknown>>();
  if(existing){
    if(existing.actor_id!==actorId||existing.archive_sha256!==archiveHash)return fail(409,'idempotency','Anfragekennung bereits anders verwendet.');
    if(existing.state==='READY'&&existing.digest)return {template:await resolveTemplate(db,String(existing.digest)),duplicate:true,importId};
    return fail(409,'import_'+String(existing.state).toLowerCase(),'Dieser Import wurde bereits verarbeitet. Bitte den Importstatus prüfen.');
  }
  await assertOwner();
  const now=Date.now();
  const start=await templateBatch(env,[db.prepare("INSERT INTO studio_template_imports (id,actor_id,state,archive_sha256,archive_base64,bytes,created_at,expires_at) SELECT ?,?,'VALIDATING',?,?,?,?,? WHERE (SELECT count(*) FROM studio_template_imports WHERE state='VALIDATING')<2 AND COALESCE((SELECT sum(package_bytes) FROM studio_templates),0)+?<=? ON CONFLICT(id) DO NOTHING")
    .bind(importId,actorId,archiveHash,base64(bytes),bytes.length,now,now+7*86400_000,bytes.length,PACKAGE_QUOTA)]);
  if(!start[0]?.meta?.changes)return fail(409,'template_quota','Importkapazität ausgeschöpft. Bitte einen laufenden Import abwarten.');
  try{
    const parsed=await parseTemplatePackage(bytes),manifest=parsed.template;
    if(BUILTIN_TEMPLATES.some(item=>item.id===manifest.id))return fail(422,'reserved_id','Diese Kennung ist für eine integrierte Vorlage reserviert.');
    const collision=await db.prepare('SELECT digest FROM studio_templates WHERE template_id=? AND template_version=?').bind(manifest.id,manifest.version).first<Record<string,unknown>>();
    if(collision&&collision.digest!==parsed.digest)return fail(409,'template_version','Diese Vorlagenversion hat bereits einen anderen Inhalt. Bitte die Version erhöhen.');
    const duplicate=Boolean(await db.prepare('SELECT digest FROM studio_templates WHERE digest=?').bind(parsed.digest).first());
    await assertOwner();
    const presentation=JSON.stringify(manifest),layout=JSON.stringify(parsed.layout);
    const packageJson=JSON.stringify({manifest:parsed.manifest,presentationSha256:await hash(presentation),layoutSha256:await hash(layout)});
    const storedBytes=new TextEncoder().encode(presentation+packageJson+layout).length+parsed.assets.reduce((sum,asset)=>sum+Math.ceil(asset.bytes/3)*4,0);
    const guard="EXISTS (SELECT 1 FROM studio_template_imports WHERE id=? AND actor_id=? AND state='VALIDATING')";
    const statements:D1Statement[]=[db.prepare('INSERT INTO studio_templates (digest,manifest_json,package_json,layout_json,manifest_sha256,package_bytes,template_id,template_version,created_by,created_at) SELECT ?,?,?,?,?,?,?,?,?,? WHERE '+guard+' AND (SELECT count(*) FROM studio_templates)<40 AND COALESCE((SELECT sum(package_bytes) FROM studio_templates),0)+?<=? ON CONFLICT(digest) DO NOTHING')
      .bind(parsed.digest,presentation,packageJson,layout,parsed.manifestSha256,storedBytes,manifest.id,manifest.version,actorId,new Date().toISOString(),importId,actorId,storedBytes,PACKAGE_QUOTA)];
    for(const asset of parsed.assets)statements.push(db.prepare('INSERT INTO studio_template_assets (digest,path,media_type,bytes,sha256,data_base64) SELECT ?,?,?,?,?,? WHERE '+guard+' AND EXISTS (SELECT 1 FROM studio_templates WHERE digest=?) ON CONFLICT(digest,path) DO NOTHING')
      .bind(parsed.digest,asset.path,asset.mediaType,asset.bytes,asset.sha256,base64(asset.data),importId,actorId,parsed.digest));
    statements.push(db.prepare("UPDATE studio_template_imports SET state='READY',digest=?,archive_base64='' WHERE id=? AND actor_id=? AND state='VALIDATING' AND EXISTS (SELECT 1 FROM studio_templates WHERE digest=?)").bind(parsed.digest,importId,actorId,parsed.digest));
    const results=await templateBatch(env,statements);
    if(!results.at(-1)?.meta?.changes)return fail(409,'import_cancelled','Der Import wurde abgebrochen oder das Vorlagenlimit erreicht.');
    return {template:await resolveTemplate(db,parsed.digest),duplicate,importId};
  }catch(error){
    const code=error instanceof TemplateInputError?error.code:typeof error==='object'&&error&&'code' in error?String(error.code):'validation_failed';
    await db.prepare("UPDATE studio_template_imports SET state=?,error_code=?,archive_base64='' WHERE id=? AND actor_id=? AND state='VALIDATING'").bind(error instanceof TemplateInputError?'REJECTED':'FAILED',code,importId,actorId).run();
    if(error instanceof TemplateInputError)return fail(422,error.code,error.message);
    if(error instanceof Error&&/UNIQUE constraint failed: studio_templates.template_id, studio_templates.template_version/.test(error.message))return fail(409,'template_version','Diese Vorlagenversion hat bereits einen anderen Inhalt.');
    throw error;
  }
}
export async function cancelTemplateImport(env:WorkerEnv,actorId:string,id:unknown){
  if(typeof id!=='string'||!/^[A-Za-z0-9_-]{16,100}$/.test(id))return fail(422,'idempotency','Ungültige Anfragekennung.');
  await templateBatch(env,[env.DB!.prepare("UPDATE studio_template_imports SET state='CANCELLED',error_code='cancelled',archive_base64='' WHERE id=? AND actor_id=? AND state='VALIDATING'").bind(id,actorId)]);
}
export async function templateAsset(db:NonNullable<WorkerEnv['DB']>,digest:string,path:string){
  if(!/^[a-f0-9]{64}$/.test(digest)||!/^assets\/[a-z][a-z0-9-]{0,60}\.png$/.test(path))return fail(404,'asset_missing','Datei nicht gefunden.');
  const row=await db.prepare('SELECT media_type,bytes,sha256,data_base64 FROM studio_template_assets WHERE digest=? AND path=?').bind(digest,path).first<Record<string,unknown>>();
  if(!row)return fail(404,'asset_missing','Datei nicht gefunden.');
  const bytes=unbase64(row.data_base64);
  if(row.media_type!=='image/png'||bytes.length!==row.bytes||await bytesHash(bytes)!==row.sha256)return fail(503,'asset_integrity','Dateiprüfung fehlgeschlagen.');
  return {bytes,sha256:String(row.sha256)};
}
export async function publicTemplateAsset(request:Request,env:WorkerEnv):Promise<Response>{
  const match=/^\/api\/site-template-assets\/([a-f0-9]{64})\/(assets\/[a-z][a-z0-9-]{0,60}\.png)$/.exec(new URL(request.url).pathname);
  if(!match||!env.DB||!['GET','HEAD'].includes(request.method))return new Response(null,{status:404});
  const visible=await env.DB.prepare("SELECT 1 FROM studio_template_state WHERE id=1 AND active_digest=? UNION ALL SELECT 1 FROM studio_template_history WHERE digest=? AND action IN ('activate','rollback') LIMIT 1").bind(match[1],match[1]).first();
  if(!visible)return new Response(null,{status:404,headers:{'Cache-Control':'no-store'}});
  try{const asset=await templateAsset(env.DB,match[1],match[2]),etag='"'+asset.sha256+'"';
    const headers={'Content-Type':'image/png','X-Content-Type-Options':'nosniff','Cache-Control':'public, max-age=31536000, immutable','ETag':etag,'Content-Length':String(asset.bytes.length)};
    if(request.headers.get('If-None-Match')===etag)return new Response(null,{status:304,headers});
    return new Response(request.method==='HEAD'?null:asset.bytes as BodyInit,{headers});
  }catch{return new Response(null,{status:503,headers:{'Cache-Control':'no-store'}});}
}
