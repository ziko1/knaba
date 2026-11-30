import http from 'node:http';
import https from 'node:https';
import {readFileSync} from 'node:fs';
import {open} from 'node:fs/promises';
import {isIP} from 'node:net';
import {pipeline} from 'node:stream';

const domain = 'partner.knaba.de';
const publicOrigin = 'https://' + domain;
const siteHost = domain + ':9443';
const siteOrigin = 'https://' + siteHost;
const publicSiteGet = new Set(['/account/erp','/account/erp/','/auth/site-identity-ui.js','/auth/site-identity/session','/login/','/register/','/forgot-password/','/logout/','/api/public/release']);
const publicSitePost = new Set(['/auth/site-identity/preview','/auth/site-identity/consent','/login/','/logout/','/register/','/forgot-password/']);
const erpGet = new Set(['/login','/app','/console','/activate','/account/site-link','/account/site-link/','/site-identity-ui.js','/manifest.webmanifest','/sw.js','/icon.svg','/health','/ready','/version','/api/v1/me','/api/v1/public/config','/api/v1/health','/api/v1/ready','/api/v1/version','/api/v1/auth/site-links','/api/v1/partner/orders','/api/v1/partner/order']);
const erpPost = new Set(['/api/v1/auth/login','/api/v1/auth/logout','/api/v1/auth/activate', ...['challenges','preview','confirm','status','unlink'].map(p=>'/api/v1/auth/site-links/'+p)]);
const sitePeer = new Set(['inspect','redeem','introspect-session','introspect-partner-session'].map(p=>'/auth/site-identity/'+p));
const privateErp = new Set(['/api/v1/auth/site-links/inspect-challenge', ...['user.invite','partner.access.grant','partner.access.status','partner.access.revoke'].map(p=>'/api/v1/commands/'+p)]);
const tokenPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\.[A-Za-z0-9_-]{43}$/;
const safeHeaders = ['accept','accept-language','content-type','content-length','user-agent','origin','sec-fetch-site','sec-fetch-mode','sec-fetch-dest','x-csrf-token','x-knaba-request','idempotency-key'];
const signedHeaders = ['key','nonce','time','signature'].map(name=>'x-knaba-federation-'+name);
const hopHeaders = ['connection','keep-alive','proxy-authenticate','proxy-authorization','te','trailer','transfer-encoding','upgrade'];
const denied = (res,status) => {
  if (res.headersSent) return res.destroy();
  res.writeHead(status,{'content-type':'application/json','cache-control':'no-store','x-robots-tag':'noindex,nofollow','referrer-policy':'no-referrer'});
  res.end(JSON.stringify({code:status===404?'NOT_FOUND_SAFE':status===403?'ACCESS_DENIED':status===421?'WRONG_HOST':'DEPENDENCY_UNAVAILABLE'}));
};
function safeTarget(url) {
  if (typeof url!=='string'||!url.startsWith('/')||url.startsWith('//')||/[\\#\s]/.test(url)) return null;
  const path = url.split('?',1)[0];
  if (/(?:^|\/)(?:\.|%2e){1,2}(?:\/|$)/i.test(path)) return null;
  return path;
}
function who(path,verb,side) {
  const get = verb==='GET'||verb==='HEAD';
  if (!get&&verb!=='POST') return null;
  const siteUser = (get?publicSiteGet:publicSitePost).has(path);
  const erpUser = (get?erpGet:erpPost).has(path) || (get && (/^\/assets\/[\w.-]+\.(?:css|js|woff2?|svg|png)$/.test(path)||/^\/api\/v1\/partner\/orders\/[^/]+$/.test(path)));
  if (side==='site') return siteUser||(!get&&(sitePeer.has(path)||path==='/api/portal/roles')) ? 'site' : null;
  if (side==='erp') return erpUser||(!get&&privateErp.has(path)) ? 'api' : null;
  return siteUser?'site':erpUser?'api':null;
}
function forwardHeaders(req,dest,side,path) {
  const out={};
  const incoming=req.headers;
  for (const name of safeHeaders) if (incoming[name]!==undefined) out[name]=incoming[name];
  if (side!=='public') for (const name of signedHeaders) if (incoming[name]!==undefined) out[name]=incoming[name];
  if (dest==='api' && incoming.authorization) out.authorization=incoming.authorization;
  const allowedCookies=dest==='site' ? new Set(['__Host-knaba-session','__Host-knaba-workspace']) : new Set(['knaba_session']);
  const cookies=(incoming.cookie||'').split(';').map(c=>c.trim()).filter(c=>c.includes('=')&&allowedCookies.has(c.slice(0,c.indexOf('='))));
  if(cookies.length) out.cookie=cookies.join('; ');
  out.host=dest==='site'?siteHost:domain;
  out['x-forwarded-proto']='https';
  const clientIp=side==='public' && isIP(incoming['cf-connecting-ip']||'') ? incoming['cf-connecting-ip'] : req.socket.remoteAddress;
  if(clientIp) out['x-forwarded-for']=clientIp;
  if(side==='public'&&dest==='site' && req.method==='POST') {
    // Only authenticated browser-origin traffic may adopt the site's private origin.
    if(incoming.origin!==publicOrigin || ['cross-site','none'].includes(incoming['sec-fetch-site'])) return null;
    out.origin=siteOrigin;
  }
  return out;
}
function cleanResponseHeaders(headers) {
  const cleaned={...headers};
  for(const h of [...hopHeaders,...String(headers.connection||'').split(',').map(s=>s.trim().toLowerCase())]) delete cleaned[h];
  cleaned['x-robots-tag']='noindex, nofollow, noarchive';
  cleaned['referrer-policy']='no-referrer';
  cleaned['strict-transport-security']='max-age=604800';
  return cleaned;
}
function publicLocation(raw) {
  const url=new URL(raw,publicOrigin);
  if(url.username||url.password||![publicOrigin,siteOrigin].includes(url.origin)) throw Error('disallowed redirect');
  const next=url.pathname+url.search+url.hash;
  if(!safeTarget(url.pathname)) throw Error('invalid path');
  return next;
}
async function sendChallenge(up,res,headers) {
  let size=0;
  const chunks=[];
  for await (const chunk of up) {
    size+=chunk.length;
    if(size>16384) throw Error('oversized challenge');
    chunks.push(chunk);
  }
  const json=JSON.parse(Buffer.concat(chunks).toString('utf8'));
  const raw=json.redirectUrl;
  const prefix=siteOrigin+'/account/erp/#link=';
  if(typeof raw!=='string'||!raw.startsWith(prefix)||!tokenPattern.test(raw.slice(prefix.length))) throw Error('unrecognized challenge');
  json.redirectUrl=publicOrigin+raw.slice(siteOrigin.length);
  const body=Buffer.from(JSON.stringify(json));
  delete headers.etag;
  headers['content-length']=body.length;
  res.writeHead(up.statusCode,headers);
  res.end(body);
}
const apkName='/downloads/knaba-partner-test.apk';
async function serveApk(req,res) {
  let file;
  try {file=await open('/opt/partner'+apkName,'r');}
  catch{return denied(res,404);}
  try {
    const st=await file.stat();
    if(!st.isFile()||!st.size){await file.close();return denied(res,404);}
    res.writeHead(200,{'content-type':'application/vnd.android.package-archive','content-length':st.size,'content-disposition':'attachment; filename="knaba-partner-test.apk"','x-content-type-options':'nosniff','cache-control':'no-store','x-robots-tag':'noindex,nofollow'});
    if(req.method==='HEAD'){await file.close();res.end();return;}
    pipeline(file.createReadStream(),res,()=>{});
  } catch {await file.close().catch(()=>{});denied(res,503);}
}
function handler(side) {return (req,res)=>{
  const host=String(req.headers.host||'').toLowerCase();
  if(side==='site'?host!==siteHost:![domain,domain+':443'].includes(host)) return denied(res,421);
  const path=safeTarget(req.url);
  if(!path) return denied(res,404);
  const read=req.method==='GET'||req.method==='HEAD';
  if(side==='public'&&read&&path===apkName){void serveApk(req,res);return;}
  if(side==='public'&&read&&(path==='/'||/^\/(?:(?:en|de|pl|lt|ru|uk)\/)?konto\/?$/.test(path))) {
    const qs=req.url.indexOf('?');
    const target=path==='/'?'/login':'/account/erp/';
    res.writeHead(302,{'location':target+(qs<0?'':req.url.slice(qs)),'cache-control':'no-store','x-robots-tag':'noindex,nofollow','referrer-policy':'no-referrer'});
    res.end();return;
  }
  const dest=who(path,req.method,side);
  if(!dest) return denied(res,404);
  const headers=forwardHeaders(req,dest,side,path);
  if(!headers) return denied(res,403);
  const proxy=http.request({hostname:dest,port:dest==='site'?8080:3000,method:req.method,path:req.url,headers,timeout:18000},up=>{
    const onFail=()=>{up.destroy();denied(res,502);};
    up.on('error',onFail);
    try {
      const responseHeaders=cleanResponseHeaders(up.headers);
      if(side==='public'&&responseHeaders.location) responseHeaders.location=publicLocation(responseHeaders.location);
      if(side==='public'&&path==='/api/v1/auth/site-links/challenges'&&up.statusCode>=200&&up.statusCode<300){
        void sendChallenge(up,res,responseHeaders).catch(onFail);
        return;
      }
      res.writeHead(up.statusCode,responseHeaders);
      pipeline(up,res,()=>{});
    } catch {onFail();}
  });
  proxy.on('timeout',()=>proxy.destroy());
  proxy.on('error',()=>denied(res,502));
  req.on('aborted',()=>proxy.destroy());
  res.on('close',()=>{if(!res.writableEnded)proxy.destroy();});
  req.pipe(proxy);
};}
const tls={cert:readFileSync('/run/partner-tls/server.crt'),key:readFileSync('/run/partner-tls/server.key'),minVersion:'TLSv1.2'};
for(const [server,port] of [[http.createServer(handler('public')),8080],[https.createServer(tls,handler('erp')),443],[https.createServer(tls,handler('site')),9443]]){
  server.headersTimeout=10000;
  server.requestTimeout=30000;
  server.timeout=30000;
  server.listen(port,'0.0.0.0');
}
