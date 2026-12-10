import {PartnerCabinetAuthority} from './partner-cabinet.ts';
import {SiteSessionAuthority} from './site-session-authority.ts';
import {assertProductionRetentionMatrix} from '../../packages/domain/production-readiness.ts';
import {parseIntegrationCredentials} from '../../packages/integrations/generic-events.ts';
import 'reflect-metadata';
import {NestFactory} from '@nestjs/core';
import express from 'express';
import helmet from 'helmet';
import {readFileSync,existsSync} from 'node:fs';
import {resolve,extname} from 'node:path';
import {z} from 'zod';
import {Database,assertGpsStorageSafe} from './database.ts';
import {Engine} from './engine.ts';
import {createApiModule} from './http.ts';
import {identityCommands} from '../../packages/domain/identity.ts';
import {verifyWhatsAppSignature,verifyWhatsAppChallenge,parseWhatsAppWebhook} from '../../packages/integrations/index.ts';
import {acceptTelegramWebhook} from './telegram-ingress.ts';
import {TelegramBoundaryError} from '../../packages/integrations/telegram.ts';
import {createHash} from 'node:crypto';
import {validationInputBudgetMiddleware} from './validation-budget.ts';
import {SiteIdentityFlow} from './site-identity-flow.ts';
import {parsePeerConfig,parseSessionAuthorityEnabled} from '../../packages/integrations/site-identity-protocol.mjs';
import {installSiteIdentityPages} from './site-identity-pages.ts';
import {resolveCompanyId,parsePublicOrigin} from '../runtime-config.mjs';
const parsedEnv=z.object({APP_MODE:z.enum(['DEMO','TEST','PRODUCTION']),DATABASE_URL:z.string().min(1),PORT:z.coerce.number().int().min(1).max(65535).default(3000),COMPANY_ID:z.string().optional(),GIT_SHA:z.string().regex(/^[a-f0-9]{40}$/).optional(),AUTH_ENCRYPTION_KEY:z.string().min(32).optional(),PUBLIC_ORIGIN:z.string().optional()}).parse(process.env);
if(parsedEnv.APP_MODE==='PRODUCTION'&&(!parsedEnv.AUTH_ENCRYPTION_KEY||!parsedEnv.PUBLIC_ORIGIN||!parsedEnv.GIT_SHA))throw new Error('PRODUCTION_AUTH_OR_RELEASE_CONFIGURATION_MISSING');
const env={...parsedEnv,COMPANY_ID:resolveCompanyId(parsedEnv.APP_MODE,parsedEnv.COMPANY_ID),
  PUBLIC_ORIGIN:parsePublicOrigin(parsedEnv.APP_MODE,parsedEnv.PUBLIC_ORIGIN,parsedEnv.APP_MODE==='PRODUCTION')?.origin};
const db=new Database();
await assertGpsStorageSafe(db,env.COMPANY_ID);
if(env.APP_MODE==='PRODUCTION')await db.transaction(env.COMPANY_ID,'PRODUCTION_READINESS',tx=>assertProductionRetentionMatrix(tx));
const engine=new Engine(db,env.APP_MODE);Object.assign(engine.registry,identityCommands);
const identityConfig=()=>parsePeerConfig(process.env.SITE_IDENTITY_PEER_JSON);
const sessionsEnabled=()=>parseSessionAuthorityEnabled(process.env.SITE_IDENTITY_SESSIONS_ENABLED);
sessionsEnabled();
const identityPeer=identityConfig();
if(identityPeer&&(identityPeer.companyId!==env.COMPANY_ID||identityPeer.erpOrigin!==env.PUBLIC_ORIGIN))throw Error('SITE_IDENTITY_CONFIGURATION_MISMATCH');
if(identityPeer?.active)await db.query('SELECT id,site_expires_at FROM site_identity_challenges LIMIT 0');
const siteSessions=new SiteSessionAuthority(db,env.COMPANY_ID,identityConfig,sessionsEnabled,undefined,env.PUBLIC_ORIGIN);
await siteSessions.ready();
const siteIdentity=new SiteIdentityFlow(db,engine,{companyId:env.COMPANY_ID,appMode:env.APP_MODE,publicOrigin:env.PUBLIC_ORIGIN,encryptionKey:env.AUTH_ENCRYPTION_KEY},identityConfig);
const globals=globalThis as any;
const buildSha=globals.__KNABA_BUILD_SHA__??env.GIT_SHA??'0000000000000000000000000000000000000000';
const app=await NestFactory.create(createApiModule({db,engine,siteIdentity,siteSessions,partnerCabinet:new PartnerCabinetAuthority(identityConfig,sessionsEnabled),companyId:env.COMPANY_ID,appMode:env.APP_MODE,buildSha,publicOrigin:env.PUBLIC_ORIGIN,encryptionKey:env.AUTH_ENCRYPTION_KEY,integrationCredentials:parseIntegrationCredentials(process.env.INTEGRATION_CREDENTIALS_JSON),cookieSecure:env.PUBLIC_ORIGIN?.startsWith('https:')}),{bodyParser:false,logger:['error','warn']});
const server=app.getHttpAdapter().getInstance();server.set('trust proxy',1);
const moduleLanding=z.enum(['lead-agent']).optional().parse(process.env.KNABA_MODULE_LANDING||undefined);
if(moduleLanding){
  app.use((_req:any,res:any,next:any)=>{res.setHeader('X-Robots-Tag','noindex, nofollow, noarchive, nosnippet');next();});
  server.get('/',(_req:any,res:any)=>{res.setHeader('Cache-Control','no-store');res.redirect(302,'/app/lead-agent?language=UK');});
}
app.use(helmet({contentSecurityPolicy:{directives:{defaultSrc:["'self'"],scriptSrc:["'self'"],styleSrc:["'self'","'unsafe-inline'"],imgSrc:["'self'","data:","blob:"],connectSrc:["'self'"],frameAncestors:["'self'",...(process.env.WIDGET_ALLOWED_ORIGINS??'').split(',').filter(Boolean).map(origin=>z.string().url().parse(origin))]}},crossOriginEmbedderPolicy:false}));
installSiteIdentityPages(server);
app.use('/api/v1/auth/site-links',express.json({limit:'8kb',verify:(req:any,_res,buf)=>{req.rawBody=buf;}}));
app.use(['/api/v1/media/upload','/api/v1/media/uploads'],express.json({limit:'28mb'}));
app.use(['/api/v1/mobile/events','/api/v1/device-events/batch'],express.json({limit:'1mb',verify:(req:any,_res,buf)=>{req.rawBody=buf;}}));
app.use('/api/v1/integrations',express.json({limit:'256kb',verify:(req:any,_res,buf)=>{req.rawBody=buf;}}));
app.use(['/webhooks/telegram','/api/v1/webhooks/telegram'],express.json({limit:'64kb',verify:(req:any,_res,buf)=>{req.rawBody=buf;}}));
app.use(express.json({limit:'8mb',verify:(req:any,_res,buf)=>{req.rawBody=buf;}}));
app.use(validationInputBudgetMiddleware);
app.use((err:any,_req:any,res:any,next:any)=>{if(err?.type==='entity.too.large'||err instanceof SyntaxError){res.status(400).json({code:'VALIDATION_ERROR',details:{reason:'INVALID_JSON_OR_BODY_TOO_LARGE'}});return;}next(err);});
app.use((req:any,res:any,next:any)=>{if(req.path.startsWith('/api/')||req.path.startsWith('/webhooks/'))res.setHeader('Cache-Control','private, no-store');next();});
server.get('/health',(_req:any,res:any)=>res.json({ok:true,application:'KNABA DE',mode:env.APP_MODE}));
server.get('/ready',async(_req:any,res:any)=>{try{await assertGpsStorageSafe(db,env.COMPANY_ID);await siteSessions.ready();if(env.APP_MODE==='PRODUCTION')await db.transaction(env.COMPANY_ID,'PRODUCTION_READINESS',tx=>assertProductionRetentionMatrix(tx));await db.query('SELECT token_hash FROM auth_sessions LIMIT 0');await db.transaction(env.COMPANY_ID,'READINESS',async tx=>{if(!(await tx.list('company')).some(c=>c.id===env.COMPANY_ID))throw Error('MISSING_CONFIGURATION');if(env.APP_MODE==='PRODUCTION'&&!(await tx.list('user')).some(u=>u.data.active&&u.data.roles?.includes('OWNER')))throw Error('MISSING_CONFIGURATION');});res.json({ready:true,database:'CONNECTED',mode:env.APP_MODE});}catch{res.status(503).json({ready:false});}});
server.get('/version',(_req:any,res:any)=>res.json({sha:buildSha,gitSha:buildSha,version:'0.1.0',mode:env.APP_MODE}));
server.get(['/webhooks/whatsapp','/api/v1/webhooks/whatsapp'],(req:any,res:any)=>{try{const result=verifyWhatsAppChallenge(req.query,process.env.WHATSAPP_VERIFY_TOKEN??'');res.status(200).send(result);}catch{res.status(403).send('Forbidden');}});
server.post(['/webhooks/whatsapp','/api/v1/webhooks/whatsapp'],async(req:any,res:any)=>{try{if(!process.env.WHATSAPP_APP_SECRET||!verifyWhatsAppSignature(req.rawBody,req.headers['x-hub-signature-256'],process.env.WHATSAPP_APP_SECRET)){res.status(401).json({code:'ACCESS_DENIED'});return;}const configuredPhone=process.env.WHATSAPP_PHONE_NUMBER_ID;if(!configuredPhone){res.status(503).json({code:'MISSING_CONFIGURATION'});return;}const values=(req.body?.entry??[]).flatMap((entry:any)=>(entry.changes??[]).map((change:any)=>change.value));if(!values.length||values.some((value:any)=>value?.metadata?.phone_number_id!==configuredPhone)){res.status(401).json({code:'ACCESS_DENIED'});return;}const events=parseWhatsAppWebhook(req.body);await db.transaction(env.COMPANY_ID,'WHATSAPP_INBOX',async tx=>{for(const event of events){const eventId=event.kind==='STATUS'?`${event.id}:${event.status}:${event.received_at}`:event.id;const row=await tx.query('INSERT INTO webhook_inbox(provider,event_id,company_id,payload) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING event_id',['WHATSAPP',eventId,env.COMPANY_ID,JSON.stringify(event)]);if(row.rows.length)await tx.event('whatsapp.inbound',{provider:'WHATSAPP',event_id:eventId});}});res.status(200).json({accepted:true});}catch{res.status(400).json({code:'VALIDATION_ERROR'});}});
// Telegram webhook has a separate verified secret header; no implicit customer/worker permissions.
server.post(['/webhooks/telegram','/api/v1/webhooks/telegram'],async(req:any,res:any)=>{
 try {
  const receipt=await acceptTelegramWebhook(db,env.COMPANY_ID,req.rawBody,req.headers['x-telegram-bot-api-secret-token'],process.env.TELEGRAM_WEBHOOK_SECRET);
  res.status(200).json(receipt);
 } catch(error) {
  if(error instanceof TelegramBoundaryError)res.status(error.code==='ACCESS_DENIED'?401:error.code==='MISSING_CONFIGURATION'?503:400).json({code:error.code});
  else res.status(503).json({code:'DEPENDENCY_UNAVAILABLE'});
 }
});
const assets:Record<string,string>|undefined=globals.__KNABA_ASSETS__;
const types:Record<string,string>={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.webmanifest':'application/manifest+json','.ico':'image/x-icon'};
server.use((req:any,res:any,next:any)=>{if(req.method!=='GET'||req.path.startsWith('/api/')||req.path.startsWith('/webhooks/'))return next();let path=req.path;const file=assets?.[path]??(extname(path)?undefined:assets?.['/index.html']);if(file){res.setHeader('Content-Type',types[extname(path)]??'text/html; charset=utf-8');res.setHeader('Cache-Control',path.startsWith('/assets/')?'public, max-age=31536000, immutable':'no-cache');res.send(Buffer.from(file,'base64'));return;}const root=resolve('dist/web');const safe=resolve(root,'.'+path);if(safe.startsWith(root+'/')&&existsSync(safe)){res.sendFile(safe);return;}if(!extname(path)&&existsSync(resolve(root,'index.html'))){res.sendFile(resolve(root,'index.html'));return;}res.status(404).json({code:'NOT_FOUND_SAFE'});});
await app.init();
await app.listen(env.PORT,'0.0.0.0');
process.stdout.write(`KNABA DE ${env.APP_MODE} listening on ${env.PORT}, SHA ${buildSha}\n`);
for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>{void app.close().then(()=>db.close()).then(()=>process.exit(0));});
