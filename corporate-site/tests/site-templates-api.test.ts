import {afterEach,beforeEach,describe,it,expect} from 'vitest';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync,backup} from 'node:sqlite';
import {openLocalDatabase,LocalD1} from '../vps/database.mjs';
import {handleApi} from '../worker/api';
import worker from '../worker/index';
import type {WorkerEnv} from '../worker/types';
import {applyActiveTemplate} from '../worker/site-template-read';
import {renderTemplateHtml} from '../src/lib/site-template-render';
import {BUILTIN_TEMPLATES} from '../src/lib/site-template-contract';
const origin='https://knaba.test';
const html='<!doctype html><html><head><title>Real title</title><link rel="stylesheet" href="/_astro/site.css"><script>window.unchanged=1</script></head><body data-public-design="vivid"><header data-knaba-slot="site.header"></header><main data-knaba-slot="page.content" id="main"><section class="bau-hero"><h1>Original content</h1><p>Company content</p><a href="/kontakt/">Contact</a><form action="/api/leads"><input name="name"><button>Send</button></form></section></main><footer data-knaba-slot="site.footer"></footer><div data-knaba-slot="site.assistant"></div></body></html>';
let folder:string,db:DatabaseSync,env:WorkerEnv;
function request(method:string,path:string,body?:unknown,actor='owner',evil=false){
 const headers=new Headers({Accept:'application/json'});
 if(actor!=='guest'){headers.set('oai-authenticated-user-id',actor);headers.set('oai-authenticated-user-email',actor+'@example.test');}
 if(body!==undefined){headers.set('Content-Type','application/json');headers.set('Origin',evil?'https://evil.test':origin);headers.set('X-Knaba-Request','portal-v1');headers.set('Sec-Fetch-Site',evil?'cross-site':'same-origin');}
 return new Request(origin+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body)});
}
async function call(method:string,path='',body?:unknown,actor='owner',evil=false){
 const response=await handleApi(request(method,'/api/studio/templates'+path,body,actor,evil),env);
 return {status:response.status,body:await response.json() as any};
}
async function current(){const result=await call('GET');expect(result.status).toBe(200);return result.body;}
async function select(index=1){const initial=await current();const digest=initial.templates[index].digest;const saved=await call('POST','/select',{digest,version:initial.version});expect(saved.status).toBe(200);return {digest,version:saved.body.version};}
async function publish(index=1){const selected=await select(index);const data={...selected,confirm:'PUBLISH',idempotencyKey:crypto.randomUUID()};const result=await call('POST','/activate',data);expect(result.status).toBe(200);return {result,data};}
async function example(){const response=await handleApi(request('GET','/api/studio/templates/example'),env);expect(response.status).toBe(200);return Buffer.from(await response.arrayBuffer()).toString('base64');}
beforeEach(()=>{
 folder=mkdtempSync(join(tmpdir(),'knaba-template-api-'));
 const connection=openLocalDatabase(join(folder,'state.sqlite'));db=connection.db;
 env={DB:connection.d1,OWNER_EMAIL:'owner@example.test',ASSETS:{fetch:async()=>new Response(html,{headers:{'Content-Type':'text/html'}})}};
});
afterEach(()=>{db.close();rmSync(folder,{recursive:true,force:true});});
describe('template management with real SQLite transactions',()=>{
 it('starts with three builtins and unchanged public content',async()=>{const s=await current();expect(s.templates).toHaveLength(3);expect(s.version).toBe(0);expect(s.activeDigest).toBeNull();expect(await applyActiveTemplate(html,env.DB!)).toBe(html);});
 it.each(['guest','worker','admin','client'])('rejects %s direct API access and example export',async actor=>{expect((await call('GET','',undefined,actor)).status).toBe(actor==='guest'?401:403);expect((await call('POST','/upload',{zip:'AAAA'},actor)).status).toBe(actor==='guest'?401:403);const response=await handleApi(request('GET','/api/studio/templates/example',undefined,actor),env);expect(response.status).toBe(actor==='guest'?401:403);});
 it('requires same-origin JSON and explicit publication confirmation',async()=>{const selected=await select();expect((await call('POST','/activate',selected,'owner',true)).status).toBe(403);expect((await call('POST','/activate',selected)).status).toBe(422);expect((await current()).activeDigest).toBeNull();});
 it('imports a real downloaded ZIP idempotently without activation',async()=>{const zip=await example();const first=await call('POST','/upload',{zip});expect(first.status).toBe(200);expect(first.body.duplicate).toBe(false);expect((await call('POST','/upload',{zip})).body.duplicate).toBe(true);expect((await current()).templates).toHaveLength(4);expect((await current()).activeDigest).toBeNull();});
 it('rejects malformed ZIP and unknown company claims with no package persistence',async()=>{expect((await call('POST','/upload',{zip:'AAAA'})).status).toBe(422);expect((await call('POST','/upload',{zip:await example(),companyId:'foreign'})).status).toBe(422);expect(db.prepare('SELECT count(*) n FROM studio_templates').get()?.n).toBe(0);});
 it('enforces encoded request size and upload rate before persistence',async()=>{expect((await call('POST','/upload',{zip:'A'.repeat(2_800_000)})).status).toBe(413);for(let i=0;i<10;i++)expect((await call('POST','/upload',{zip:'AAAA'})).status).toBe(422);expect((await call('POST','/upload',{zip:'AAAA'})).status).toBe(429);});
 it('keeps draft private, activates a reviewed selection, and does not edit content',async()=>{const selected=await select();expect(await applyActiveTemplate(html,env.DB!)).toBe(html);const result=await call('POST','/activate',{...selected,confirm:'PUBLISH',idempotencyKey:crypto.randomUUID()});expect(result.status).toBe(200);const page=await applyActiveTemplate(html,env.DB!);expect(page).toContain('data-knaba-template="knaba-business"');expect(page).toContain('window.unchanged=1');expect(page.match(/data-public-design=/g)).toHaveLength(1);expect(page).toContain('data-public-design="vivid"');expect(page).toContain('Company content');expect(db.prepare('SELECT count(*) n FROM studio_pages').get()?.n).toBe(0);});
 it('fails closed when published Studio fields no longer map before template activation',async()=>{
  const selected=await select();
  db.prepare('INSERT INTO studio_pages (page_path,draft_json,draft_version,published_json,published_version,updated_at,updated_by) VALUES (?,?,?,?,?,?,?)').run('/','[]',0,JSON.stringify([{selector:'#main > section:nth-of-type(1) > p:nth-of-type(2)',kind:'text',value:'Missing published copy'}]),1,'now','owner');
  const result=await call('POST','/activate',{...selected,confirm:'PUBLISH',idempotencyKey:crypto.randomUUID()});
  expect(result.status).toBe(409);expect((await current()).activeDigest).toBeNull();
 });
 it('does not upload or activate after the transactional owner guard rejects commit',async()=>{
  const zip=await example(),selected=await select();let checks=0;
  env.STUDIO_PUBLICATION_BATCH=async()=>{checks++;return null;};
  expect((await call('POST','/upload',{zip})).status).toBe(403);
  expect((await call('POST','/activate',{...selected,confirm:'PUBLISH',idempotencyKey:crypto.randomUUID()})).status).toBe(403);
  expect(checks).toBe(2);expect(db.prepare('SELECT count(*) n FROM studio_templates').get()?.n).toBe(0);
  expect((await current()).activeDigest).toBeNull();
 });
 it('checks malformed shells even for the Original preset',async()=>{
  const selected=await select(0);env.ASSETS={fetch:async()=>new Response('broken',{headers:{'Content-Type':'text/html'}})};
  expect((await call('POST','/activate',{...selected,confirm:'PUBLISH',idempotencyKey:crypto.randomUUID()})).status).toBe(503);
  expect((await current()).activeDigest).toBeNull();
 });
 it('rejects stale publication and a digest different from the draft',async()=>{const first=await select(1),second=await select(2);expect((await call('POST','/activate',{...first,confirm:'PUBLISH',idempotencyKey:crypto.randomUUID()})).status).toBe(409);expect((await call('POST','/activate',{digest:first.digest,version:second.version,confirm:'PUBLISH',idempotencyKey:crypto.randomUUID()})).status).toBe(409);expect((await current()).activeDigest).toBeNull();});
 it('deduplicates concurrent publication, and rejects key reuse with changed payload',async()=>{const selected=await select();const payload={...selected,confirm:'PUBLISH',idempotencyKey:crypto.randomUUID()};const replies=await Promise.all([call('POST','/activate',payload),call('POST','/activate',payload)]);expect(replies.map(r=>r.status)).toEqual([200,200]);expect(db.prepare("SELECT count(*) n FROM studio_template_history WHERE action='activate'").get()?.n).toBe(1);expect((await call('POST','/activate',{...payload,version:payload.version+1})).status).toBe(409);});
 it('preserves active state when rendering is unavailable or a shell is broken',async()=>{await publish();const selected=await select(2);env.ASSETS={fetch:async()=>new Response('broken',{headers:{'Content-Type':'text/html'}})};expect((await call('POST','/activate',{...selected,confirm:'PUBLISH',idempotencyKey:crypto.randomUUID()})).status).toBe(503);expect((await current()).activeDigest).not.toBe(selected.digest);});
 for(const revokeAt of ['duplicate','final-profile'])it(`rejects a session revoked during ${revokeAt} query before upload commit`,async()=>{
  const zip=await example(),local=env.DB!;let allowed=true,profiles=0;
  env.VERIFY_STUDIO_SESSION=()=>allowed;
  const wrap=(statement:any,sql:string):any=>{
   const first=statement.first.bind(statement),bind=statement.bind.bind(statement);
   statement.bind=(...values:any[])=>wrap(bind(...values),sql);
   statement.first=async(...args:any[])=>{const result=await (first as any)(...args);
    if(sql.includes('FROM profiles'))profiles++;
    if((revokeAt==='duplicate'&&sql==='SELECT digest FROM studio_templates WHERE digest=?')||(revokeAt==='final-profile'&&sql.includes('FROM profiles')&&profiles===3))allowed=false;
    return result;
   };return statement;
  };
  env.DB={prepare:(sql:string)=>wrap(local.prepare(sql),sql),batch:local.batch.bind(local)};
  expect((await call('POST','/upload',{zip})).status).toBe(403);
  expect(allowed).toBe(false);expect(db.prepare('SELECT count(*) n FROM studio_templates').get()?.n).toBe(0);
 });
 it('rechecks trusted session after async work before mutation',async()=>{const zip=await example();let checks=0;env.VERIFY_STUDIO_SESSION=()=>++checks===1;expect((await call('POST','/upload',{zip})).status).toBe(403);expect(db.prepare('SELECT count(*) n FROM studio_templates').get()?.n).toBe(0);});
 it('isolates preview with current published copy, inert forms and no scripts or navigation',async()=>{db.prepare('INSERT INTO studio_pages (page_path,draft_json,draft_version,published_json,published_version,updated_at,updated_by) VALUES (?,?,?,?,?,?,?)').run('/','[]',0,JSON.stringify([{selector:'#main > section:nth-of-type(1) > p:nth-of-type(1)',kind:'text',value:'Latest published copy'}]),1,'now','owner');const s=await current();const response=await handleApi(request('GET','/api/studio/templates/preview?digest='+s.templates[1].digest+'&page=%2F'),env);expect(response.status).toBe(200);expect(response.headers.get('Content-Security-Policy')).toContain("script-src 'none'");expect(response.headers.get('Content-Security-Policy')).toContain('sandbox');expect(response.headers.get('Cache-Control')).toContain('no-store');const page=await response.text();expect(page).toContain('Latest published copy');expect(page).not.toContain('<script');expect(page).not.toContain('action=');expect(page).not.toContain('href="/kontakt/"');expect(page).toContain('disabled');});
 it('refuses private/external preview routes and oversized asset streams',async()=>{const s=await current();for(const path of ['/admin/','//evil.test/','/api/portal/session']){const response=await handleApi(request('GET','/api/studio/templates/preview?digest='+s.templates[1].digest+'&page='+encodeURIComponent(path)),env);expect(response.status).toBe(422);}env.ASSETS={fetch:async()=>new Response('x'.repeat(400001),{headers:{'Content-Type':'text/html'}})};expect((await handleApi(request('GET','/api/studio/templates/preview?digest='+s.templates[1].digest),env)).status).toBe(413);});
 it('rolls back only design, retaining newer CMS content and uploaded packages',async()=>{const first=await publish();await publish(2);const zip=await example();await call('POST','/upload',{zip});db.prepare('INSERT INTO studio_pages (page_path,draft_json,draft_version,published_json,published_version,updated_at,updated_by) VALUES (?,?,?,?,?,?,?)').run('/','[]',0,'[]',1,'now','owner');const latest=await current();const result=await call('POST','/rollback',{revision:first.result.body.version,version:latest.version,confirm:'ROLLBACK',idempotencyKey:crypto.randomUUID()});expect(result.status).toBe(200);expect(result.body.activeDigest).toBe(first.data.digest);expect(db.prepare('SELECT count(*) n FROM studio_pages').get()?.n).toBe(1);expect(db.prepare('SELECT count(*) n FROM studio_templates').get()?.n).toBe(1);const original=await call('POST','/rollback',{revision:0,version:result.body.version,confirm:'ROLLBACK',idempotencyKey:crypto.randomUUID()});expect(original.status).toBe(200);expect(await applyActiveTemplate(html,env.DB!)).toBe(html);});
 it('restores persisted design and immutable history from an actual SQLite backup',async()=>{await publish(2);await backup(db,join(folder,'backup.sqlite'));const restored=new DatabaseSync(join(folder,'backup.sqlite'));try{expect(await applyActiveTemplate(html,new LocalD1(restored))).toContain('knaba-modern');expect(restored.prepare('PRAGMA integrity_check').get()?.integrity_check).toBe('ok');expect(restored.prepare('SELECT count(*) n FROM studio_template_history').get()?.n).toBe(2);}finally{restored.close();}});
 it('keeps state isolated between two site databases',async()=>{const other=openLocalDatabase(join(folder,'other.sqlite'));try{await publish();expect(await applyActiveTemplate(html,other.d1)).toBe(html);expect(other.db.prepare('SELECT count(*) n FROM studio_template_history').get()?.n).toBe(0);}finally{other.db.close();}});
 it('does not return304 from stale static validators and has matching GET/HEAD representation',async()=>{await publish();let sourceRequest:Request|undefined;env.ASSETS={fetch:async(req)=>{sourceRequest=req;return new Response(html,{headers:{'Content-Type':'text/html','ETag':'old','Last-Modified':'old','Content-Length':String(html.length)}});}};const get=await worker.fetch(new Request(origin+'/',{headers:{'If-None-Match':'old','If-Modified-Since':'old'}}),env);expect(get.status).toBe(200);expect(sourceRequest!.headers.has('if-none-match')).toBe(false);expect(sourceRequest!.headers.has('if-modified-since')).toBe(false);expect(get.headers.has('etag')).toBe(false);const page=await get.text();expect(page).toContain('knaba-business');const head=await worker.fetch(new Request(origin+'/',{method:'HEAD'}),env);expect(head.headers.get('Content-Length')).toBe(String(new TextEncoder().encode(page).length));expect(await head.text()).toBe('');});
 it('does not transform private pages',async()=>{await publish();const response=await worker.fetch(new Request(origin+'/studio/'),env);expect(await response.text()).toBe(html);expect(response.headers.get('Cache-Control')).toContain('private');});
 it('preserves exact Original source and validates changed shell structure',()=>{expect(renderTemplateHtml(html,BUILTIN_TEMPLATES[0])).toBe(html);expect(()=>renderTemplateHtml('broken',BUILTIN_TEMPLATES[1])).toThrow();});
 it('binds draft review to published content and requires explicit revalidation after content changes',async()=>{
  const selected=await select();const before=await current();
  db.prepare('INSERT INTO studio_pages (page_path,draft_json,draft_version,published_json,published_version,updated_at,updated_by) VALUES (?,?,?,?,?,?,?)').run('/','[]',0,'[]',1,'now','owner');
  const stale=await current();expect(stale.draftStale).toBe(true);expect(stale.contentRevision).not.toBe(before.contentRevision);
  expect((await call('POST','/activate',{...selected,confirm:'PUBLISH',idempotencyKey:crypto.randomUUID()})).status).toBe(409);
  const saved=await call('POST','/select',{digest:selected.digest,version:stale.version});expect(saved.status).toBe(200);expect(saved.body.draftStale).toBe(false);
  expect((await call('POST','/activate',{digest:selected.digest,version:saved.body.version,confirm:'PUBLISH',idempotencyKey:crypto.randomUUID()})).status).toBe(200);
 });
 it('detects content published during asynchronous validation inside the final transaction',async()=>{
  const selected=await select();let changed=false;
  env.ASSETS={fetch:async()=>{if(!changed){changed=true;db.prepare('INSERT INTO studio_pages (page_path,draft_json,draft_version,published_json,published_version,updated_at,updated_by) VALUES (?,?,?,?,?,?,?)').run('/','[]',0,'[]',1,'now','owner');}return new Response(html,{headers:{'Content-Type':'text/html'}});}};
  const result=await call('POST','/activate',{...selected,confirm:'PUBLISH',idempotencyKey:crypto.randomUUID()});
  expect(result.status).toBe(409);expect(db.prepare("SELECT count(*) n FROM studio_template_history WHERE action='activate'").get()?.n).toBe(0);expect((await current()).activeDigest).toBeNull();
 });
 it('requires renewed review when build source changes despite compatible positional selectors',async()=>{
  const selected=await select();env.ASSETS={fetch:async()=>new Response(html.replace('Company content','Changed built copy'),{headers:{'Content-Type':'text/html'}})};
  const result=await call('POST','/activate',{...selected,confirm:'PUBLISH',idempotencyKey:crypto.randomUUID()});
  expect(result.status).toBe(409);expect(result.body.error.code).toBe('template_source_changed');expect((await current()).activeDigest).toBeNull();
 });
 it('rejects missing or ambiguous required slots without changing draft state',async()=>{
  const s=await current();for(const broken of [html.replace('data-knaba-slot="site.footer"',''),html.replace('</body>','<div data-knaba-slot="site.footer"></div></body>')]){
   env.ASSETS={fetch:async()=>new Response(broken,{headers:{'Content-Type':'text/html'}})};
   expect((await call('POST','/select',{digest:s.templates[1].digest,version:0})).status).toBe(409);
  }expect((await current()).version).toBe(0);
 });
 it('exports stable field mappings and hashes for the reviewed content revision',async()=>{
  db.prepare('INSERT INTO studio_pages (page_path,draft_json,draft_version,published_json,published_version,updated_at,updated_by) VALUES (?,?,?,?,?,?,?)').run('/','[]',0,JSON.stringify([{selector:'#main > section:nth-of-type(1) > p:nth-of-type(1)',kind:'text',value:'Published'}]),1,'now','owner');
  await select();const mapping=await call('GET','/mapping');expect(mapping.status).toBe(200);expect(mapping.body.fields).toBe(1);expect(mapping.body.slots).toHaveLength(4);expect(mapping.body.mappings['/'].fields[0].id).toMatch(/^legacy:[a-f0-9]{64}$/);expect(mapping.body.sourcesRevision).toMatch(/^[a-f0-9]{64}$/);
 });
 it('rejects an outdated preview content reference instead of showing a different content revision',async()=>{
  const s=await current();const response=await handleApi(request('GET','/api/studio/templates/preview?digest='+s.templates[1].digest+'&contentRevision='+'0'.repeat(64)),env);expect(response.status).toBe(409);
 });
 it('records private import lifecycle, hash, replay and retained asset bytes',async()=>{
  const zip=await example(),key=crypto.randomUUID();const first=await call('POST','/upload',{zip,idempotencyKey:key});expect(first.status).toBe(200);
  const row=db.prepare('SELECT * FROM studio_template_imports WHERE id=?').get(key)!;expect(row.state).toBe('READY');expect(row.archive_base64).toBe('');expect(row.archive_sha256).toMatch(/^[a-f0-9]{64}$/);
  expect(db.prepare('SELECT count(*) n FROM studio_template_assets').get()?.n).toBeGreaterThan(0);
  expect((await call('POST','/upload',{zip,idempotencyKey:key})).body.template.digest).toBe(first.body.template.digest);
  expect((await call('POST','/upload',{zip:'AAAA',idempotencyKey:key})).status).toBe(409);
 });
 it('recovers interrupted private imports and expires terminal records without touching packages',async()=>{
  const uploaded=await call('POST','/upload',{zip:await example()});const now=Date.now();
  db.prepare('INSERT INTO studio_template_imports(id,actor_id,state,archive_sha256,archive_base64,bytes,created_at,expires_at) VALUES(?,?,?,?,?,?,?,?)').run('interrupted-import-1','owner','VALIDATING','a'.repeat(64),'AAAA',3,now-61_000,now+60_000);
  db.prepare('INSERT INTO studio_template_imports(id,actor_id,state,archive_sha256,archive_base64,bytes,created_at,expires_at) VALUES(?,?,?,?,?,?,?,?)').run('expired-import-123','owner','REJECTED','b'.repeat(64),'',3,now-80_000,now-1);
  await current();expect(db.prepare('SELECT state,error_code,archive_base64 FROM studio_template_imports WHERE id=?').get('interrupted-import-1')).toMatchObject({state:'FAILED',error_code:'interrupted',archive_base64:''});
  expect(db.prepare('SELECT id FROM studio_template_imports WHERE id=?').get('expired-import-123')).toBeUndefined();expect(db.prepare('SELECT digest FROM studio_templates').get()?.digest).toBe(uploaded.body.template.digest);
 });
 it('cancels a pending private import and refuses to reuse its request key',async()=>{
  const zip=await example(),key=crypto.randomUUID();const digest=Buffer.from(await crypto.subtle.digest('SHA-256',Buffer.from(zip,'base64'))).toString('hex');
  db.prepare('INSERT INTO studio_template_imports(id,actor_id,state,archive_sha256,archive_base64,bytes,created_at,expires_at) VALUES(?,?,?,?,?,?,?,?)').run(key,'owner','VALIDATING',digest,zip,Buffer.from(zip,'base64').length,Date.now(),Date.now()+60_000);
  expect((await call('POST','/cancel',{idempotencyKey:key})).status).toBe(200);expect(db.prepare('SELECT state,archive_base64 FROM studio_template_imports WHERE id=?').get(key)).toMatchObject({state:'CANCELLED',archive_base64:''});
  expect((await call('POST','/upload',{zip,idempotencyKey:key})).status).toBe(409);expect(db.prepare('SELECT count(*) n FROM studio_templates').get()?.n).toBe(0);
 });
 it('rolls back package and asset persistence when the transactional owner guard rejects final import',async()=>{
  let batches=0;env.STUDIO_PUBLICATION_BATCH=async statements=>++batches===1?env.DB!.batch(statements):null;
  expect((await call('POST','/upload',{zip:await example()})).status).toBe(403);
  expect(db.prepare('SELECT count(*) n FROM studio_templates').get()?.n).toBe(0);expect(db.prepare('SELECT count(*) n FROM studio_template_assets').get()?.n).toBe(0);
  expect(db.prepare('SELECT state,archive_base64 FROM studio_template_imports').get()).toMatchObject({state:'FAILED',archive_base64:''});
 });
 it('serves only published immutable PNG assets and retains historical assets across rollback',async()=>{
  const uploaded=await call('POST','/upload',{zip:await example()}),id=uploaded.body.template.digest,path='/api/site-template-assets/'+id+'/assets/preview.png';
  expect((await handleApi(request('GET',path,undefined,'guest'),env)).status).toBe(404);
  const s=await current(),selected=await call('POST','/select',{digest:id,version:s.version});expect(selected.status).toBe(200);
  const active=await call('POST','/activate',{digest:id,version:selected.body.version,confirm:'PUBLISH',idempotencyKey:crypto.randomUUID()});expect(active.status).toBe(200);
  const asset=await handleApi(request('GET',path,undefined,'guest'),env);expect(asset.status).toBe(200);expect(asset.headers.get('Cache-Control')).toContain('immutable');const bytes=new Uint8Array(await asset.arrayBuffer());expect([...bytes.slice(0,8)]).toEqual([137,80,78,71,13,10,26,10]);
  const conditional=new Request(origin+path,{headers:{'If-None-Match':asset.headers.get('ETag')!}});expect((await handleApi(conditional,env)).status).toBe(304);
  expect((await handleApi(request('HEAD',path,undefined,'guest'),env)).headers.get('Content-Length')).toBe(String(bytes.length));
  expect((await call('POST','/rollback',{revision:0,version:active.body.version,confirm:'ROLLBACK',idempotencyKey:crypto.randomUUID()})).status).toBe(200);
  expect((await handleApi(request('GET',path,undefined,'guest'),env)).status).toBe(200);expect((await call('POST','/delete',{digest:id,version:(await current()).version})).status).toBe(409);
  db.prepare('UPDATE studio_template_assets SET sha256=? WHERE digest=?').run('0'.repeat(64),id);expect((await handleApi(request('GET',path,undefined,'guest'),env)).status).toBe(503);
 });
 it('deletes unused uploaded packages and their assets while preserving builtin fallback',async()=>{
  const uploaded=await call('POST','/upload',{zip:await example()});expect((await call('POST','/delete',{digest:uploaded.body.template.digest,version:0})).status).toBe(200);
  expect(db.prepare('SELECT count(*) n FROM studio_template_assets').get()?.n).toBe(0);expect((await current()).templates).toHaveLength(3);
 });

});
