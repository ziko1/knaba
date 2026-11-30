import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomBytes,createHash} from 'node:crypto';
import {createKnabaVpsServer} from './server.mjs';
import {createOwner,createCredentialsUser,createSessionForUser,sessionCookie} from './auth.mjs';
import {identityRequestSignature,identityResponseSignature} from './site-identity.mjs';
const config={enabled:true,issuer:'https://knaba.de',audience:'https://erp.example.test',companyId:'synthetic',environment:'TEST',keyId:'test',secret:'SYNTHETIC_IDENTITY_HTTP_ONLY_SECRET_123456789'};
const hash=s=>createHash('sha256').update(s).digest('hex');
test('real local HTTP: own explicit proof form → signed consume → logout revocation, all six locales',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'knaba-identity-http-'));let service;
 try{
  service=await createKnabaVpsServer({dbPath:join(directory,'qa.sqlite'),ownerEmail:'owner@example.test',host:'127.0.0.1',port:0,localTest:true,staticRoot:new URL('../dist/client/',import.meta.url).pathname,workerPath:new URL('../dist/server/index.js',import.meta.url).href,releaseEnvironment:{KNABA_ERP_IDENTITY_CONFIG_JSON:JSON.stringify(config)}});
  const owner=createOwner(service.db,'owner@example.test','Synthetic owner password!'),session=createSessionForUser(service.db,owner.id),cookie=sessionCookie(session.token).split(';')[0];
  const at=(path,options={})=>fetch(`http://127.0.0.1:${service.port}${path}`,{redirect:'manual',...options,headers:{Host:'knaba.de',...options.headers}});
  const post=(values,patch={})=>({method:'POST',headers:{Cookie:cookie,Origin:config.issuer,'Content-Type':'application/x-www-form-urlencoded',...patch},body:new URLSearchParams(values)});
  assert.equal((await at('/account/erp/')).status,303);
  let csrf;
  for(const locale of ['de','en','pl','lt','ru','uk']){
   const page=await at('/account/erp/?lang='+locale,{headers:{Cookie:cookie}}),body=await page.text();assert.equal(page.status,200);assert.match(page.headers.get('cache-control'),/no-store/);assert.match(page.headers.get('content-security-policy'),/frame-ancestors 'none'/);assert.match(body,new RegExp(`<html lang="${locale}"`));csrf=body.match(/name="csrf" value="([a-f0-9]{64})"/)?.[1];assert.ok(csrf);
  }
  assert.equal((await at('/account/erp/',post({purpose:'LINK',csrf},{Origin:'https://evil.test'}))).status,403);
  assert.equal((await at('/account/erp/',post({purpose:'LINK',csrf:'0'.repeat(64)}))).status,403);
  const issued=await at('/account/erp/',post({purpose:'LINK',csrf})),html=await issued.text();assert.equal(issued.status,200);const code=html.match(/input readonly value="([A-Za-z0-9_-]{43})"/)?.[1];assert.ok(code);assert.ok(!issued.headers.get('location'));
  async function signed(action,input){const path='/internal/identity/'+action,body=JSON.stringify({issuer:config.issuer,audience:config.audience,companyId:config.companyId,environment:config.environment,...input}),nonce=randomBytes(32).toString('base64url'),timestamp=String(Date.now());const res=await at(path,{method:'POST',headers:{'Content-Type':'application/json','X-Knaba-Identity-Key':config.keyId,'X-Knaba-Identity-Timestamp':timestamp,'X-Knaba-Identity-Nonce':nonce,'X-Knaba-Identity-Signature':identityRequestSignature(config,path,timestamp,nonce,body)},body}),raw=await res.text();assert.equal(res.headers.get('x-knaba-identity-response'),identityResponseSignature(config,nonce,res.status,raw));return {status:res.status,json:JSON.parse(raw)};}
  const consumed=await signed('consume',{code,purpose:'LINK'});assert.equal(consumed.status,200);assert.equal(consumed.json.subject,owner.id);assert.equal((await signed('consume',{code,purpose:'LINK'})).status,401);
  const current={subject:owner.id,sessionHash:hash(session.token)};assert.equal((await signed('introspect',current)).json.active,true);
  assert.equal((await at('/logout/',post({return_to:'/'}))).status,303);assert.equal((await signed('introspect',current)).json.active,false);
  const pending=createCredentialsUser(service.db,'pending@example.test','Synthetic pending password!'),pendingSession=createSessionForUser(service.db,pending.id);assert.equal((await at('/account/erp/',{headers:{Cookie:sessionCookie(pendingSession.token).split(';')[0]}})).status,403);
 }finally{if(service)await service.close();await rm(directory,{recursive:true,force:true});}
});
