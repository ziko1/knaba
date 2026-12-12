import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { backup } from 'node:sqlite';
import { request as httpRequest } from 'node:http';
import { randomUUID } from 'node:crypto';
import { createKnabaVpsServer } from './server.mjs';
import { createOwner } from './auth.mjs';
import { inspectMigrationSequence } from './migration-guard.mjs';
const expectedMigrations=inspectMigrationSequence(new URL('../drizzle/',import.meta.url).pathname).names;

const origin='https://knaba.de';
const owner='owner@example.test';
const password='Synthetic-only-not-a-real-password-2026!';
test('VPS proxy preserves same-origin intake language and safe attribution through the built Worker',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'knaba-vps-intake-'));
  const app=await createKnabaVpsServer({dbPath:join(dir,'site.sqlite'),origin,localTest:true,
    staticRoot:new URL('../dist/client/',import.meta.url).pathname,workerPath:new URL('../dist/server/index.js',import.meta.url).href,host:'127.0.0.1',port:0});
  try{
    for(const locale of ['uk','pl']){
      const response=await fetch('http://127.0.0.1:'+app.port+'/api/leads',{method:'POST',headers:{Host:'knaba.de',Origin:origin,
        'Content-Type':'application/json','Sec-Fetch-Site':'same-origin','X-Knaba-Request':'portal-v1',
        Referer:`${origin}/${locale}/kontakt/?utm_campaign=winter&ref=card_1&token=private-token`},
        body:JSON.stringify({service:'baureinigung',objectType:'Baustelle',postcode:'10315',area:'200',frequency:'Einmalig',message:'Synthetic private note',address:'Synthetic site',name:'Synthetic Contact',email:'synthetic@example.test',phone:'',website:'',privacyAccepted:true,idempotencyKey:randomUUID()})});
      assert.equal(response.status,201,await response.clone().text());const receipt=await response.json();
      const queued=app.db.prepare('SELECT locale,source_json,status FROM site_erp_outbox WHERE request_id=?').get(receipt.id);
      assert.equal(queued.locale,locale.toUpperCase());assert.equal(queued.status,'PENDING');
      assert.deepEqual(JSON.parse(queued.source_json),{landingPage:`${origin}/${locale}/kontakt/`,campaign:'winter',referralCode:'card_1'});
      assert.equal(queued.source_json.includes('private-token'),false);
    }
  }finally{await app.close();await rm(dir,{recursive:true,force:true});}
});
test('legacy migration preserves observed company and recruitment URLs without a home-page fallback',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'knaba-legacy-urls-'));
  try{
    for(const host of ['knaba.de','testing.knaba.de','kneba.vsp.rest','owner-server.example']){
      const app=await createKnabaVpsServer({dbPath:join(dir,host+'.sqlite'),ownerEmail:'',origin:'https://'+host,localTest:true,
        staticRoot:new URL('../dist/client/',import.meta.url).pathname,workerPath:new URL('../dist/server/index.js',import.meta.url).href,host:'127.0.0.1',port:0});
      try{
        const read=(path,method='GET')=>fetch('http://127.0.0.1:'+app.port+path,{method,redirect:'manual',headers:{Host:host}});
        for(const [old,target] of [['/ber','/unternehmen/'],['/ber/','/unternehmen/'],['/jobs','/karriere/'],['/jobs/','/karriere/'],['/leistungen','/leistungen/'],['/galerie','/galerie/'],['/kontakt','/kontakt/'],['/impressum','/impressum/']]){
          const response=await read(old+'?utm_source=migration-check&x=1&x=2');
          assert.equal(response.status,308,old);
          assert.equal(response.headers.get('location'),target+'?utm_source=migration-check&x=1&x=2');
          assert.equal((await read(target)).status,200,target);
          assert.equal((await read(old,'HEAD')).status,308,old+' HEAD');
          assert.equal((await read(old,'POST')).status,405,old+' POST must not replay a mutation');
        }
        // Retired office-cleaning URLs must keep their locale when the same
        // release moves from development to the customer-controlled hostname.
        for(const lang of ['', 'ru/', 'en/', 'uk/']){
          const target=`/${lang}leistungen/`;
          for(const suffix of ['', '/']){
            const old=`/${lang}leistungen/bueroreinigung${suffix}`;
            const response=await read(old+'?utm_source=migration-check&x=1&x=2');
            assert.equal(response.status,308,host+' '+old);
            assert.equal(response.headers.get('location'),target+'?utm_source=migration-check&x=1&x=2');
            assert.equal((await read(old,'HEAD')).status,308,host+' '+old+' HEAD');
            const post=await read(old,'POST');
            assert.equal(post.status,405,host+' '+old+' POST');
            assert.equal(post.headers.get('allow'),'GET, HEAD');
          }
          assert.equal((await read(target)).status,200,host+' '+target);
        }
        assert.equal((await read('/leistungen/bueroreinigung-extra/')).status,404);
        assert.equal((await read('/leistungen/bueroreinigung/other/')).status,404);
        assert.equal((await read('/unknown-old-service/')).status,404);
      }finally{await app.close();}
    }
  }finally{await rm(dir,{recursive:true,force:true});}
});
test('official VPS: trusted auth, unchanged public site, scoped CRM, publish, restart and backup',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'knaba-vps-test-'));
  const dbPath=join(dir,'state.sqlite'),backupPath=join(dir,'backup.sqlite');
  const make=()=>createKnabaVpsServer({
    dbPath,ownerEmail:owner,localTest:true,
    staticRoot:new URL('../dist/client/',import.meta.url).pathname,
    workerPath:new URL('../dist/server/index.js',import.meta.url).href,
    host:'127.0.0.1',port:0
  });
  let app=await make();
  let restarted=false;
  const fetchAt=(path,options={})=>fetch('http://127.0.0.1:'+app.port+path,{
    redirect:'manual',...options,headers:{Host:'knaba.de',...options.headers}
  });
  const bodyHeaders={Origin:origin,'Sec-Fetch-Site':'same-origin','X-Knaba-Request':'portal-v1','Content-Type':'application/json'};
  try{
    assert.deepEqual(app.migrations,expectedMigrations);
    assert.equal((await fetchAt('/readyz')).status,503);
    createOwner(app.db,owner,password);
    assert.equal((await fetchAt('/readyz')).status,200);
    const site=await fetchAt('/');
    assert.equal(site.status,200);
    const staticHtml=await site.text();
    // Six published entry languages are ordered explicitly. The manifest lists
    // only actual translated routes; detailed/legal fallback stays German.
    assert.match(staticHtml,/class="locale-catalog-note"/);
    assert.doesNotMatch(staticHtml,/<li[^>]*data-locale-item/);
    const languageResponse=await fetchAt('/languages.json');
    assert.equal(languageResponse.status,200);
    const manifest=await languageResponse.json();
    assert.equal(manifest.targets,6);
    assert.equal(manifest.published,6);
    assert.equal(manifest.pending,0);
    assert.deepEqual(manifest.locales.map(item=>item.code),['de','en','pl','lt','ru','uk']);
    assert.equal(manifest.locales.filter(item=>item.status==='pending').length,0);
    assert.ok(manifest.locales.find(item=>item.code==='pl').paths.includes('/pl/'));
    assert.ok(!manifest.locales.find(item=>item.code==='pl').paths.includes('/pl/datenschutz/'));
    assert.match(staticHtml,/knaba.de/);
    const expectedCanonical=staticHtml.match(/<link rel="canonical" href="[^"]+"\/?>/)?.[0];
    assert.ok(expectedCanonical);
    assert.equal((await fetchAt('/studio/')).status,200);
    assert.equal((await fetchAt('/admin/')).status,200);
    assert.equal((await fetchAt('/crm/')).status,200);
    assert.match((await fetchAt('/crm/')).headers.get('X-Robots-Tag'),/noindex/);
    assert.equal((await fetchAt('/illustrations/hero-cleaning.svg')).status,200);
    assert.equal((await fetchAt('/.git/config')).status,404);
    const wrongHostStatus=await new Promise((resolve,reject)=>{
      const call=httpRequest({host:'127.0.0.1',port:app.port,path:'/',headers:{Host:'evil.example'}},reply=>{
        reply.resume();reply.on('end',()=>resolve(reply.statusCode));
      });call.on('error',reject);call.end();
    });
    assert.equal(wrongHostStatus,421);

    // A public user may never impersonate the old Sites identity gateway.
    const fake=await fetchAt('/api/portal/session',{headers:{
      'oai-authenticated-user-id':'test-owner','oai-authenticated-user-email':owner
    }});
    assert.equal((await fake.json()).role,'anonymous');
    assert.equal((await fetchAt('/api/crm/contacts')).status,401);
    // The VPS proxy must preserve guest conversation bearer tokens, not the legacy -token spelling.
    const started=await fetchAt('/api/assistant/conversations',{method:'POST',headers:bodyHeaders,
      body:JSON.stringify({locale:'de',privacyAccepted:true,website:''})});
    assert.equal(started.status,201,await started.clone().text());
    const conversation=await started.json();
    assert.equal((await fetchAt('/api/assistant/conversations/'+conversation.id)).status,404);
    assert.equal((await fetchAt('/api/assistant/conversations/'+conversation.id,
      {headers:{'X-Knaba-Conversation':conversation.token}})).status,200);
    assert.equal((await fetchAt('/api/studio/page?page=%2F')).status,401);

    const form=new URLSearchParams({email:owner,password,return_to:'/studio/'});
    const badOrigin=await fetchAt('/login/',{method:'POST',headers:{Origin:'https://evil.invalid','Content-Type':'application/x-www-form-urlencoded'},body:form});
    assert.equal(badOrigin.status,403);
    const failed=await fetchAt('/login/',{method:'POST',headers:{Origin:origin,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({email:owner,password:'wrong pw',return_to:'/studio/'})});
    assert.equal(failed.status,401);
    const signed=await fetchAt('/login/',{method:'POST',headers:{Origin:origin,'Content-Type':'application/x-www-form-urlencoded'},body:form});
    assert.equal(signed.status,303);
    assert.equal(signed.headers.get('location'),'/admin/?lang=de&view=studio');
    const cookie=signed.headers.get('set-cookie').split(';')[0];
    assert.match(cookie,/__Host-knaba-session=/);
    assert.match(signed.headers.get('set-cookie'),/HttpOnly/);
    const logged=await fetchAt('/api/portal/session',{headers:{Cookie:cookie}});
    assert.equal((await logged.json()).role,'owner');
    assert.equal((await fetchAt('/api/crm/contacts',{headers:{Cookie:cookie}})).status,200);

    // The former hero <strong> was replaced by the service carousel. Exercise
    // publication against the current services heading, an actual text leaf.
    const data={page:'/',version:0,entries:[{selector:'#main > section:nth-of-type(2) > div:nth-of-type(1) > h2:nth-of-type(1)',kind:'text',value:'KnaBa Bauprojekt'}]};
    const publishHeaders={...bodyHeaders,Cookie:cookie};
    const saved=await fetchAt('/api/studio/draft',{method:'POST',headers:publishHeaders,body:JSON.stringify(data)});
    assert.equal(saved.status,200,await saved.text());
    let pub=await (await fetchAt('/api/studio/published?page=%2F')).json();
    assert.equal(pub.version,0);
    const pubReply=await fetchAt('/api/studio/publish',{method:'POST',headers:publishHeaders,body:JSON.stringify({page:'/',version:1,confirm:'PUBLISH'})});
    assert.equal(pubReply.status,200,await pubReply.text());
    pub=await (await fetchAt('/api/studio/published?page=%2F')).json();
    assert.equal(pub.version,1);
    assert.equal(pub.entries[0].value,'KnaBa Bauprojekt');
    assert.ok((await (await fetchAt('/')).text()).includes('KnaBa Bauprojekt'));
    assert.equal((await fetchAt('/api/studio/publish',{method:'POST',headers:bodyHeaders,body:JSON.stringify({page:'/',version:1,confirm:'PUBLISH'})})).status,401);

    // A saved draft must not affect crawlers until an explicit owner publish.
    const actualParagraph='#main > section:nth-of-type(1) > div:nth-of-type(1) > p:nth-of-type(2)';
    const actualLink='#main > section:nth-of-type(1) > div:nth-of-type(1) > div:nth-of-type(1) > a:nth-of-type(1)';
    const seoDraft={page:'/',version:1,entries:[...data.entries,
      {selector:'@title',kind:'text',value:'KnaBa · Neuer & sicherer Titel'},
      {selector:'@description',kind:'text',value:'Baureinigung & Bauhelfer in Berlin.'},
      {selector:actualParagraph,kind:'text',value:'Baustelle sauber zur Übergabe'},
      {selector:actualLink,kind:'href',value:'/bauleistungen/baureinigung/'}
    ]};
    const saveSeo=await fetchAt('/api/studio/draft',{method:'POST',headers:publishHeaders,body:JSON.stringify(seoDraft)});
    assert.equal(saveSeo.status,200,await saveSeo.text());
    const beforeSeo=await (await fetchAt('/')).text();
    assert.ok(!beforeSeo.includes('<title>KnaBa · Neuer &amp; sicherer Titel</title>'));
    assert.equal((await fetchAt('/api/studio/publish',{method:'POST',headers:publishHeaders,
      body:JSON.stringify({page:'/',version:2,confirm:'PUBLISH'})})).status,200);
    const rendered=await (await fetchAt('/')).text();
    assert.ok(rendered.includes('<title>KnaBa · Neuer &amp; sicherer Titel</title>'));
    assert.ok(rendered.includes('Baustelle sauber zur Übergabe'));
    assert.ok(rendered.includes('href="/bauleistungen/baureinigung/"'));
    assert.ok(rendered.includes('content="Baureinigung &amp; Bauhelfer in Berlin."'));
    assert.ok(rendered.includes(expectedCanonical));
    const privateSeo=await (await fetchAt('/studio/')).text();
    assert.ok(!privateSeo.includes('<title>KnaBa · Neuer'));

    await backup(app.db,backupPath);
    await app.close();
    app=await make();restarted=true;
    assert.equal((await (await fetchAt('/api/studio/published?page=%2F')).json()).version,2);
    const persistedHtml=await (await fetchAt('/')).text();
    assert.ok(persistedHtml.includes('<title>KnaBa · Neuer &amp; sicherer Titel</title>'));
    assert.ok(persistedHtml.includes('Baustelle sauber zur Übergabe'));
    assert.equal((await (await fetchAt('/api/portal/session',{headers:{Cookie:cookie}})).json()).role,'owner');

    const logout=await fetchAt('/logout/',{method:'POST',headers:{Origin:origin,'Content-Type':'application/x-www-form-urlencoded',Cookie:cookie},body:new URLSearchParams({return_to:'/'})});
    assert.equal(logout.status,303);
    assert.equal((await (await fetchAt('/api/portal/session',{headers:{Cookie:cookie}})).json()).role,'anonymous');

    // Prove the backup can be restored into a separate file without mutating live data.
    const restoredPath=join(dir,'restored.sqlite');
    await copyFile(backupPath,restoredPath);
    const {openLocalDatabase}=await import('./database.mjs');
    const recovered=openLocalDatabase(restoredPath);
    const stored=recovered.db.prepare("SELECT published_version FROM studio_pages WHERE page_path='/'").get();
    assert.equal(stored.published_version,2);
    recovered.db.close();
  } finally{
    await app.close().catch(()=>{});
    await rm(dir,{recursive:true,force:true});
  }
});


test('vsp HTTPS canonical Host verification and narrowly scoped HSTS',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'knaba-vsp-host-test-'));
  const dbPath=join(dir,'site.sqlite');
  const opts={
    dbPath,ownerEmail:'',origin:'https://kneba.vsp.rest',
    staticRoot:new URL('../dist/client/',import.meta.url).pathname,
    workerPath:new URL('../dist/server/index.js',import.meta.url).href,
    host:'127.0.0.1',port:0
  };
  const setup=await createKnabaVpsServer({...opts,localTest:true});
  await setup.close();
  const prod=await createKnabaVpsServer({...opts,localTest:false});
  const probe=(host,proto='https',path='/')=>new Promise((resolve,reject)=>{
    const request=httpRequest({
      host:'127.0.0.1',port:prod.port,path,method:'GET',
      headers:{Host:host,'X-Forwarded-Proto':proto}
    },response=>{
      response.resume();
      response.on('end',()=>resolve({status:response.statusCode,headers:response.headers}));
    });
    request.on('error',reject);
    request.end();
  });
  try{
    const live=await probe('kneba.vsp.rest');
    assert.equal(live.status,200);
    assert.equal(live.headers['strict-transport-security'],'max-age=604800');
    // Public VPS must fail closed when Turnstile secrets are missing.
    assert.equal((await probe('kneba.vsp.rest','https','/api/assistant/captcha')).status,503);
    assert.equal(live.headers['x-robots-tag'], 'noindex, follow',
      'The staging hostname remains noindex even with an accidentally official runtime mode');
    for (const route of ['/admin/', '/konto/', '/ru/konto/', '/studio/', '/crm/', '/postfach/', '/ru/postfach/']) {
      const privatePage = await probe('kneba.vsp.rest', 'https', route);
      assert.equal(privatePage.status, 200);
      assert.equal(privatePage.headers['x-robots-tag'], 'noindex, nofollow');
      assert.equal(privatePage.headers['cache-control'], 'private, no-store');
    }
    for (const route of ['/sitemap.xml', '/robots.txt', '/illustrations/hero-cleaning.svg']) {
      assert.equal((await probe('kneba.vsp.rest', 'https', route)).headers['x-robots-tag'], 'noindex, follow');
    }
    assert.equal((await probe('www.knaba.de')).status,421);
    assert.equal((await probe('kneba.vsp.rest.evil.test')).status,421);
    assert.equal((await probe('kneba.vsp.rest','http')).status,421);
    // Deprecated office-marketing routes must never serve the legacy service.
    for(const lang of ['', 'ru/', 'en/', 'uk/']){
      const result=await probe('kneba.vsp.rest','https',`/${lang}leistungen/bueroreinigung/`);
      assert.equal(result.status,308);
      assert.equal(result.headers.location,`/${lang}leistungen/`);
    }
  }finally{
    await prod.close();
    await rm(dir,{recursive:true,force:true});
  }
});
