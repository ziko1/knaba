import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import http from 'node:http';
import {setTimeout as wait} from 'node:timers/promises';
const cmd=(name,input='')=>execFileSync(process.execPath,['/app/vps/manage.mjs',name],{input,stdio:['pipe','pipe','inherit'],encoding:'utf8'});
cmd('migrate');
cmd('init-owner',randomBytes(40).toString('hex'));
const audit=JSON.parse(cmd('audit'));
assert.equal(audit.integrity,'ok');
const r=spawn(process.execPath,['/app/vps/server.mjs'],{stdio:['ignore','inherit','inherit']});
const get=(path,host='partner.knaba.de:9443')=>new Promise((resolve,reject)=>http.get({host:'127.0.0.1',port:8080,path,headers:{Host:host,'X-Forwarded-Proto':'https'},timeout:3000},res=>{const chunks=[];res.on('data',data=>chunks.push(data));res.on('end',()=>resolve({status:res.statusCode,body:Buffer.concat(chunks).toString()}))}).on('error',reject));
try{
 let response;
 for(let count=0;count<40;count++){try{response=await get('/healthz');break}catch(e){if(r.exitCode!==null)throw Error('Site exited '+r.exitCode);await wait(100)}}
 assert.equal(response?.status,200);
 assert.equal((await get('/readyz')).status,200);
 assert.equal((await get('/healthz','other.invalid')).status,421);
 const meta=await get('/api/public/release');assert.equal(meta.status,200);
 const release=JSON.parse(meta.body);assert.equal(release.erpOrigin,'https://partner.knaba.de');assert.equal(release.stage,'prototype');
 const consent=await get('/account/erp/');assert.equal(consent.status,200);assert.match(consent.body,/site-identity/);
 console.log(JSON.stringify({health:response.status,ready:200,migrations:audit.migrations.length,sqlite:audit.integrity,wrongHost:421,discovery:release.erpOrigin,stage:release.stage,consentPage:consent.status}));
}finally{r.kill('SIGTERM')}
