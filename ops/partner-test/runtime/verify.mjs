import assert from 'node:assert/strict';
import http from 'node:http';
import https from 'node:https';
import {readFile,writeFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync,spawn} from 'node:child_process';
import {once} from 'node:events';
const tmp=await mkdtemp(join(tmpdir(),'partner-edge-'));
const host='partner.knaba.de',origin='https://'+host, site=origin+':9443';
const token='00000000-0000-4000-8000-000000000000.'+'x'.repeat(43);
const start=async (listener)=>{const s=http.createServer(listener);s.listen(0,'127.0.0.1');await once(s,'listening');return s;};
const sitePeers=[];
const api=await start((req,res)=>{
 if(req.url==='/api/v1/auth/site-links/challenges'){
   res.writeHead(201,{'content-type':'application/json','etag':'stale'});return res.end(JSON.stringify({redirectUrl:site+'/account/erp/#link='+token}));
 }
 if(req.url==='/ready'){res.writeHead(200,{'content-type':'application/json'});return res.end(JSON.stringify({ready:true}));}
 res.end(JSON.stringify({url:req.url,cookie:req.headers.cookie,forwarded:req.headers['x-forwarded-for'],peer:req.headers['x-knaba-federation-key'],host:req.headers.host}));
});
const website=await start(async(req,res)=>{
 const chunks=[];for await(const c of req)chunks.push(c);
 sitePeers.push({url:req.url,body:Buffer.concat(chunks).toString(),headers:req.headers});
 if(req.url==='/login/'){res.writeHead(303,{'location':site+'/konto/','set-cookie':['__Host-knaba-session=test; Secure; Path=/; SameSite=Strict','__Host-knaba-workspace=; Secure; Path=/']});return res.end();}
 res.end(JSON.stringify({origin:req.headers.origin,url:req.url,host:req.headers.host,peer:req.headers['x-knaba-federation-key']}));
});
const ports=[];for(let i=0;i<3;i++){const s=await start(()=>{});ports.push(s.address().port);await new Promise(r=>s.close(r));}
let child;
try {
 execFileSync('openssl',['req','-newkey','rsa:2048','-nodes','-x509','-days','1','-subj','/CN='+host,'-addext','subjectAltName=DNS:'+host,'-keyout',tmp+'/server.key','-out',tmp+'/server.crt'],{stdio:'ignore'});
 const prod=await readFile(new URL('gateway.mjs',import.meta.url),'utf8');
 // Refuse to start a changed gateway until its network and TLS wiring has been reviewed.
 const substitutions = [
   ['/run/partner-tls/server.crt', join(tmp, 'server.crt')],
   ['/run/partner-tls/server.key', join(tmp, 'server.key')],
   ["hostname:dest,port:dest==='site'?8080:3000", "hostname:'127.0.0.1',port:dest==='site'?" + website.address().port + ':' + api.address().port],
   ["handler('public')),8080", "handler('public'))," + ports[0]],
   ["handler('erp')),443", "handler('erp'))," + ports[1]],
   ["handler('site')),9443", "handler('site'))," + ports[2]],
   ["server.listen(port,'0.0.0.0')", "server.listen(port,'127.0.0.1')"],
 ];
 let code = prod;
 for (const [expected, replacement] of substitutions) {
   assert.equal(code.split(expected).length, 2, 'Unexpected gateway configuration: ' + expected);
   code = code.replace(expected, replacement);
 }
 await writeFile(tmp+'/test.mjs',code);
 child=spawn(process.execPath,[tmp+'/test.mjs'],{stdio:'inherit'});
 const ca=await readFile(tmp+'/server.crt');
 function call(path,{method='GET',headers={},body='',side=0}={}) {
  return new Promise((resolve,reject)=>{
   const req=(side?https:http).request({hostname:'127.0.0.1',port:ports[side],path,method,headers:{host:side===2?host+':9443':host,...headers},ca,servername:host},async res=>{
    const c=[];for await(const x of res)c.push(x);resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(c).toString()});
   });req.on('error',reject);req.end(body);
  });
 }
 for (let i=0;i<20;i++) {try {await call('/ready');break;}catch{await new Promise(r=>setTimeout(r,100));}}
 let count=0;
 const eq=(a,b)=>{assert.deepEqual(a,b);count++;};
 eq((await call('/')).headers.location,'/login');eq((await call('/ready')).status,200);
 eq((await call('/ready',{headers:{host:'anotherhost.invalid'}})).status,421);
 eq((await call('/auth/site-identity/introspect-partner-session',{method:'POST'})).status,404);
 eq((await call('/api/v1/auth/site-links/inspect-challenge',{method:'POST'})).status,404);
 eq((await call('/api/v1/commands/partner.access.grant',{method:'POST'})).status,404);
 eq((await call('/api/portal/roles',{method:'POST'})).status,404);
 eq((await call('/api/v1/dashboard')).status,404);
 eq((await call('/auth/site-identity/preview',{method:'POST',headers:{origin:'https://wrong.invalid'}})).status,403);
 eq((await call('/auth/site-identity/preview',{method:'POST',headers:{origin,'sec-fetch-site':'cross-site'}})).status,403);
 eq((await call('/auth/site-identity/preview',{method:'POST'})).status,403);
 const prev=await call('/auth/site-identity/preview',{method:'POST',headers:{origin,'sec-fetch-site':'same-origin','x-csrf-token':'csrf','x-knaba-request':'site-identity-v1','x-forwarded-for':'not-an-ip','cookie':'knaba_session=erp; __Host-knaba-session=site'},body:'{"link":1}'});
 eq(prev.status,200);eq(sitePeers.at(-1).headers.origin,site);eq(sitePeers.at(-1).headers.cookie,'__Host-knaba-session=site');eq(sitePeers.at(-1).headers['x-forwarded-for'],'127.0.0.1');eq(sitePeers.at(-1).headers['x-csrf-token'],'csrf');eq(sitePeers.at(-1).body,'{"link":1}');
 const logged=await call('/login/',{method:'POST',headers:{origin}});eq(logged.headers.location,'/konto/');eq(logged.headers['set-cookie'].length,2);
 const challenge=await call('/api/v1/auth/site-links/challenges',{method:'POST',headers:{origin},body:'{}'});eq(challenge.status,201);eq(JSON.parse(challenge.body).redirectUrl,origin+'/account/erp/#link='+token);eq(challenge.headers.etag,undefined);
 const signed=await call('/auth/site-identity/introspect-partner-session',{side:2,method:'POST',body:'signed-bytes','headers':{'x-knaba-federation-key':'key'}});
 eq(signed.status,200);eq(sitePeers.at(-1).headers['x-knaba-federation-key'],'key');eq(sitePeers.at(-1).body,'signed-bytes');
 const priv=await call('/api/v1/auth/site-links/challenges',{method:'POST',side:1});eq(JSON.parse(priv.body).redirectUrl,site+'/account/erp/#link='+token);
 eq((await call('/api/v1/commands/partner.access.grant',{method:'POST',side:1})).status,200);
 eq((await call('/api/portal/roles',{method:'POST',side:2})).status,200);
 const me=await call('/api/v1/me',{headers:{cookie:'__Host-knaba-session=site; knaba_session=erp','x-knaba-federation-key':'no'}});eq(JSON.parse(me.body).cookie,'knaba_session=erp');eq(JSON.parse(me.body).peer,undefined);
 const resource=await call('/api/v1/partner/orders/with%2Fescaped%20id');eq(JSON.parse(resource.body).url,'/api/v1/partner/orders/with%2Fescaped%20id');
 eq((await call('/api/v1/partner/order?id=..')).status,200);
 console.log(count+' gateway assertions passed');
} finally{child?.kill('SIGTERM');website.close();api.close();await rm(tmp,{recursive:true,force:true});}
