import {builtins,resolveTemplate,stateRow,hash,fail,templateManifest,fetchTemplateHtml,templateHero} from './site-template-read';
export {TemplateFault} from './site-template-read';
import type {D1Database,WorkerEnv} from './types';
import {BUILTIN_TEMPLATES,validateSiteTemplate} from '../src/lib/site-template-contract';
import {createExampleTemplatePackage} from './template-package';
import {uploadTemplate,cancelTemplateImport,recoverTemplateImports,templateBatch} from './site-template-store';
import {TEMPLATE_CONTENT_SQL,templateContent,requireTemplateMapping,inspectTemplateContent,type ContentRow} from './site-template-content';
import {studioPages} from '../src/lib/studio-pages';
import {renderTemplatePreview} from '../src/lib/site-template-render';
import {renderPublishedPage} from '../vps/render-page.mjs';

type Row=Record<string,unknown>;
const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store','Vary':'Cookie','X-Robots-Tag':'noindex, nofollow','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'};
const reply=(body:unknown)=>new Response(JSON.stringify(body),{headers});
const digestValue=(value:unknown):string=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value)?value:fail(422,'template_digest','Ungültige Vorlagenkennung.');
const versionValue=(value:unknown):number=>Number.isSafeInteger(value)&&Number(value)>=0&&Number(value)<2_000_000_000?Number(value):fail(422,'version','Ungültige Version.');
const only=(body:Row,keys:string[])=>{if(Object.keys(body).some(key=>!keys.includes(key)))fail(422,'unknown_field','Unbekanntes Feld.');};
const database=(env:WorkerEnv):D1Database=>env.DB??fail(503,'unavailable','Datenbank nicht verfügbar.');
async function state(db:D1Database){
  const row=await stateRow(db),content=await templateContent(db);
  const uploaded=(await db.prepare('SELECT digest FROM studio_templates ORDER BY created_at DESC,digest LIMIT 40').all<Row>()).results??[];
  const templates=[...await builtins(),...await Promise.all(uploaded.map(item=>resolveTemplate(db,String(item.digest))))];
  const history=(await db.prepare("SELECT revision,digest,action,created_at,content_revision FROM studio_template_history WHERE action IN ('activate','rollback') ORDER BY revision DESC LIMIT 40").all<Row>()).results??[];
  const imports=(await db.prepare('SELECT id,state,digest,error_code,created_at FROM studio_template_imports ORDER BY created_at DESC,id LIMIT 20').all<Row>()).results??[];
  const report=JSON.parse(String(row.draft_mapping_json||'{}'));
  return {version:Number(row.version),activeDigest:row.active_digest??null,draftDigest:row.draft_digest??null,templates,
    contentRevision:content.revision,draftContentRevision:String(row.draft_content_revision||''),draftStale:Boolean(row.draft_digest&&row.draft_content_revision!==content.revision),
    validation:{pages:report.pages||0,articles:report.articles||0,fields:report.fields||0},
    imports:imports.map(item=>({id:String(item.id),state:String(item.state),digest:item.digest??null,error:String(item.error_code),createdAt:Number(item.created_at)})),
    history:history.map(item=>({revision:Number(item.revision),digest:item.digest??null,action:String(item.action),createdAt:String(item.created_at),contentRevision:String(item.content_revision)}))};
}
async function limit(db:D1Database,actor:string,action:string,max:number){
  const now=Math.floor(Date.now()/1000),bucket=Math.floor(now/900);
  const result=await db.prepare('INSERT INTO portal_rate_limits (key,count,expires_at) VALUES (?,1,?) ON CONFLICT(key) DO UPDATE SET count=count+1 WHERE count<? RETURNING count')
    .bind('template:'+action+':'+actor+':'+bucket,(bucket+1)*900,max).first();
  if(!result)fail(429,'rate_limit','Zu viele Vorlagenanfragen. Bitte später erneut versuchen.');
}
async function preview(request:Request,env:WorkerEnv,db:D1Database,assertOwner:()=>Promise<void>){
  const url=new URL(request.url),page=url.searchParams.get('page')??'/';
  if(!studioPages.some(item=>item.path===page))return fail(422,'page','Bitte eine veröffentlichte Seite wählen.');
  const template=await resolveTemplate(db,digestValue(url.searchParams.get('digest')));
  const snapshot=await templateContent(db),expected=url.searchParams.get('contentRevision');
  if(expected!==null&&expected!==snapshot.revision)return fail(409,'content_changed','Der Vorschauinhalt wurde geändert. Bitte neu laden.');
  const original=await fetchTemplateHtml(env,page,url.origin,request.signal);
  const row=await db.prepare('SELECT page_path,published_json,published_version FROM studio_pages WHERE page_path=? AND published_version>0').bind(page).first<ContentRow>();
  requireTemplateMapping(original,row??undefined,page);
  const html=renderTemplatePreview(renderPublishedPage(original,row),templateManifest(template),await templateHero(template,db,true));
  await assertOwner();
  if((await templateContent(db)).revision!==snapshot.revision)return fail(409,'content_changed','Der Vorschauinhalt wurde geändert. Bitte neu laden.');
  return new Response(html,{headers:{...headers,'Content-Type':'text/html; charset=utf-8',
    'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline' "+url.origin+"; img-src "+url.origin+" data:; font-src "+url.origin+"; script-src 'none'; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'; sandbox",
    'X-Frame-Options':'SAMEORIGIN'}});
}
export async function handleSiteTemplates(request:Request,env:WorkerEnv,actorId:string,readJson:(request:Request)=>Promise<Row>,assertOwner:()=>Promise<void>):Promise<Response>{
  const db=database(env),path=new URL(request.url).pathname.replace(/\/$/,'');
  await assertOwner();
  if(request.method==='GET'){
    if(path==='/api/studio/templates'){await recoverTemplateImports(env);return reply(await state(db));}
    if(path==='/api/studio/templates/preview'){await limit(db,actorId,'preview',120);return preview(request,env,db,assertOwner);}
    if(path==='/api/studio/templates/mapping')return reply(JSON.parse(String((await stateRow(db)).draft_mapping_json||'{}')));
    if(path==='/api/studio/templates/example'){
      const bytes=await createExampleTemplatePackage(validateSiteTemplate({...BUILTIN_TEMPLATES[1],id:'my-knaba-design',name:'My KnaBa design'}));
      return new Response(bytes as BodyInit,{headers:{...headers,'Content-Type':'application/zip','Content-Disposition':'attachment; filename="KNABA_template_example.zip"'}});
    }
    return fail(404,'not_found','Endpunkt nicht gefunden.');
  }
  if(request.method!=='POST')return fail(405,'method','Methode nicht erlaubt.');
  const body=await readJson(request);
  if(path==='/api/studio/templates/upload'){
    only(body,['zip','idempotencyKey']);await limit(db,actorId,'upload',10);
    return reply(await uploadTemplate(env,actorId,body,assertOwner));
  }
  if(path==='/api/studio/templates/cancel'){
    only(body,['idempotencyKey']);await assertOwner();await cancelTemplateImport(env,actorId,body.idempotencyKey);return reply(await state(db));
  }
  if(path==='/api/studio/templates/delete'){
    only(body,['digest','version']);const digest=digestValue(body.digest),version=versionValue(body.version);await assertOwner();
    await templateBatch(env,[db.prepare('DELETE FROM studio_templates WHERE digest=? AND NOT EXISTS(SELECT 1 FROM studio_template_state WHERE active_digest=? OR draft_digest=?) AND NOT EXISTS(SELECT 1 FROM studio_template_history WHERE digest=?) AND EXISTS(SELECT 1 FROM studio_template_state WHERE id=1 AND version=?)').bind(digest,digest,digest,digest,version),
      db.prepare("INSERT INTO portal_audit (id,actor_id,action,entity_id,created_at) SELECT ?,?,'template.deleted',?,? WHERE changes()>0").bind(crypto.randomUUID(),actorId,digest,new Date().toISOString())]);
    if(await db.prepare('SELECT digest FROM studio_templates WHERE digest=?').bind(digest).first())return fail(409,'template_referenced','Aktive, vorgemerkte oder historische Vorlagen bleiben für den sicheren Rückweg erhalten.');
    return reply(await state(db));
  }
  const action=path==='/api/studio/templates/select'?'select':path==='/api/studio/templates/activate'?'activate':path==='/api/studio/templates/rollback'?'rollback':null;
  if(!action)return fail(404,'not_found','Endpunkt nicht gefunden.');
  only(body,action==='select'?['digest','version']:action==='activate'?['digest','version','confirm','idempotencyKey']:['revision','version','confirm','idempotencyKey']);
  const expected=versionValue(body.version);
  if(action!=='select'&&body.confirm!==(action==='activate'?'PUBLISH':'ROLLBACK'))return fail(422,'confirm','Bitte bestätigen Sie die Veröffentlichung ausdrücklich.');
  const requestHash=await hash(JSON.stringify({actorId,action,version:expected,digest:body.digest??null,revision:body.revision??null}));
  const key=action==='select'?'select:'+requestHash:typeof body.idempotencyKey==='string'&&/^[a-zA-Z0-9_-]{16,100}$/.test(body.idempotencyKey)?body.idempotencyKey:fail(422,'idempotency','Ungültige Anfragekennung.');
  const replay=await db.prepare('SELECT request_hash,actor_id FROM studio_template_history WHERE mutation_key=?').bind(key).first<Row>();
  if(replay){if(replay.request_hash!==requestHash||replay.actor_id!==actorId)return fail(409,'idempotency','Anfragekennung bereits anders verwendet.');return reply(await state(db));}
  await limit(db,actorId,'change',60);
  let digest:string|null;
  if(action==='rollback'){
    const target=versionValue(body.revision);
    if(target===0)digest=null;
    else{const row=await db.prepare("SELECT digest FROM studio_template_history WHERE revision=? AND action IN ('activate','rollback')").bind(target).first<Row>();if(!row)return fail(404,'revision','Version nicht gefunden.');digest=row.digest as string|null;}
  }else digest=digestValue(body.digest);
  if(digest)await resolveTemplate(db,digest);
  const content=await templateContent(db),prior=await stateRow(db);
  if(Number(prior.version)!==expected)return fail(409,'stale_version','Die Vorlage wurde inzwischen geändert. Bitte neu laden.');
  if(action==='activate'&&(prior.draft_digest!==digest||prior.draft_content_revision!==content.revision))return fail(409,'content_changed','Inhalt oder Auswahl wurde geändert. Bitte die Vorschau prüfen und die Auswahl erneut speichern.');
  const inspection=await inspectTemplateContent(env,new URL(request.url).origin,content,request.signal);
  if(action==='activate'&&JSON.parse(String(prior.draft_mapping_json||'{}')).sourcesRevision!==inspection.sourcesRevision)return fail(409,'template_source_changed','Die Seitenstruktur wurde geändert. Bitte die Auswahl erneut prüfen und speichern.');
  await assertOwner();
  const marker=crypto.randomUUID(),now=new Date().toISOString(),mapping=JSON.stringify(inspection);
  const contentGuard=' AND '+TEMPLATE_CONTENT_SQL+'=?';
  const update=action==='select'
    ?db.prepare('UPDATE studio_template_state SET draft_digest=?,draft_content_revision=?,draft_mapping_json=?,version=version+1,last_mutation=? WHERE id=1 AND version=?'+contentGuard).bind(digest,content.revision,mapping,marker,expected,content.signature)
    :action==='activate'
    ?db.prepare('UPDATE studio_template_state SET active_digest=?,active_content_revision=?,version=version+1,last_mutation=? WHERE id=1 AND version=? AND draft_digest=? AND draft_content_revision=?'+contentGuard).bind(digest,content.revision,marker,expected,digest,content.revision,content.signature)
    :db.prepare('UPDATE studio_template_state SET active_digest=?,draft_digest=?,active_content_revision=?,draft_content_revision=?,draft_mapping_json=?,version=version+1,last_mutation=? WHERE id=1 AND version=?'+contentGuard).bind(digest,digest,content.revision,content.revision,mapping,marker,expected,content.signature);
  const results=await templateBatch(env,[update,db.prepare('INSERT INTO studio_template_history (revision,digest,action,actor_id,created_at,mutation_key,request_hash,content_revision,mapping_json) SELECT version,?,?,?,?,?,?,?,? FROM studio_template_state WHERE id=1 AND last_mutation=?').bind(digest,action,actorId,now,key,requestHash,content.revision,mapping,marker)]);
  if(!results[0]?.meta?.changes||!results[1]?.meta?.changes){
    const concurrent=await db.prepare('SELECT request_hash,actor_id FROM studio_template_history WHERE mutation_key=?').bind(key).first<Row>();
    if(concurrent?.request_hash===requestHash&&concurrent.actor_id===actorId)return reply(await state(db));
    return fail(409,'stale_version','Inhalt oder Vorlage wurde inzwischen geändert. Bitte neu laden und erneut prüfen.');
  }
  return reply(await state(db));
}
