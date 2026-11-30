import type { D1Database, WorkerEnv } from './types';
import { BUILTIN_TEMPLATES, validateSiteTemplate, type SiteTemplate } from '../src/lib/site-template-contract.ts';
import type {TemplatePackageManifest,TemplatePackageLayout} from './template-package';
import {templateAsset,base64} from './site-template-store';
import {studioPages} from '../src/lib/studio-pages.ts';
import { renderTemplateHtml } from '../src/lib/site-template-render.ts';
export type TemplateView = SiteTemplate & {digest:string;builtin:boolean;packageInfo?:TemplatePackageManifest;packageLayout?:TemplatePackageLayout;manifestSha256?:string};
export function templateManifest(view:TemplateView):SiteTemplate{const {schemaVersion,id,name,version,author,license,layout,tokens}=view;return {schemaVersion,id,name,version,author,license,layout,tokens};}
type Row=Record<string,unknown>;
export class TemplateFault extends Error {
  readonly status:number;readonly code:string;
  constructor(status:number,code:string,message:string){super(message);this.status=status;this.code=code;}
}
export const fail=(status:number,code:string,message:string):never=>{throw new TemplateFault(status,code,message);};
export const hash=async(value:string)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))),n=>n.toString(16).padStart(2,'0')).join('');
export const isTemplatePublicPage=(page:string)=>studioPages.some(item=>item.path===page);
const cancel=(body:ReadableStream<Uint8Array>|null)=>{if(body)void body.cancel().catch(()=>undefined);};
/** The actual stream, not its untrusted Content-Length, sets the byte limit. */
export async function readBoundedHtml(source:Response,signal?:AbortSignal):Promise<string>{
  if(Number(source.headers.get('content-length')??0)>400_000){cancel(source.body);return fail(413,'preview_size','Seite ist zu groß.');}
  const reader=source.body?.getReader();if(!reader)return fail(503,'preview_unavailable','Seite ist leer.');
  let rejectWait:(reason:unknown)=>void=()=>undefined;
  const expired=new Promise<never>((_,reject)=>{rejectWait=reject;});
  const stop=()=>{void reader.cancel().catch(()=>undefined);rejectWait(new TemplateFault(503,'preview_timeout','Die Seitenprüfung hat zu lange gedauert.'));};
  const timer=setTimeout(stop,5000);signal?.addEventListener('abort',stop,{once:true});
  const parts:Uint8Array[]=[];let size=0;
  try{
    if(signal?.aborted)stop();
    while(true){const {done,value}=await Promise.race([reader.read(),expired]);if(done)break;size+=value.length;
      if(size>400_000){void reader.cancel().catch(()=>undefined);fail(413,'preview_size','Seite ist zu groß.');}parts.push(value);}
    const bytes=new Uint8Array(size);let offset=0;for(const part of parts){bytes.set(part,offset);offset+=part.length;}
    try{return new TextDecoder('utf-8',{fatal:true}).decode(bytes);}catch{return fail(503,'preview_encoding','Die Seite enthält ungültigen Text.');}
  }finally{clearTimeout(timer);signal?.removeEventListener('abort',stop);reader.releaseLock();}
}
/** Trusted build binding only; one deadline covers both fetch and body. */
export async function fetchTemplateHtml(env:WorkerEnv,page:string,origin:string,signal?:AbortSignal):Promise<string>{
  if(!env.ASSETS)return fail(503,'preview_unavailable','Vorschau ist nicht verfügbar.');
  const control=new AbortController(),timer=setTimeout(()=>control.abort(),5000);
  const abort=()=>control.abort();signal?.addEventListener('abort',abort,{once:true});
  const expired=new Promise<never>((_,reject)=>control.signal.addEventListener('abort',()=>reject(new TemplateFault(503,'preview_timeout','Die Seitenprüfung hat zu lange gedauert.')),{once:true}));
  try{
    if(signal?.aborted)control.abort();
    const pending=env.ASSETS.fetch(new Request(new URL(page,origin),{headers:{Accept:'text/html'},signal:control.signal}));
    void pending.then(response=>{if(control.signal.aborted)cancel(response.body);},()=>undefined);
    const source=await Promise.race([pending,expired]);
    if(!source.ok||!source.headers.get('content-type')?.includes('text/html')){cancel(source.body);return fail(503,'preview_unavailable','Vorschauseite ist nicht verfügbar.');}
    return await Promise.race([readBoundedHtml(source,control.signal),expired]);
  }finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);}
}
export async function builtins():Promise<TemplateView[]>{
  return Promise.all(BUILTIN_TEMPLATES.map(async item=>{const template=validateSiteTemplate(item);return {...template,digest:await hash(JSON.stringify(template)),builtin:true};}));
}
export async function resolveTemplate(db:D1Database,digest:string):Promise<TemplateView>{
  const builtin=(await builtins()).find(item=>item.digest===digest);
  if(builtin)return builtin;
  const row=await db.prepare('SELECT manifest_json,package_json,layout_json,manifest_sha256 FROM studio_templates WHERE digest=?').bind(digest).first<Row>();
  if(!row)fail(404,'template_missing','Vorlage nicht gefunden.');
  const manifest=validateSiteTemplate(JSON.parse(String(row!.manifest_json)));
  const info=JSON.parse(String(row!.package_json)),layout=JSON.parse(String(row!.layout_json));
  if(info.presentationSha256!==await hash(JSON.stringify(manifest))||info.layoutSha256!==await hash(JSON.stringify(layout)))fail(503,'template_integrity','Vorlagenprüfung fehlgeschlagen.');
  return {...manifest,digest,builtin:false,packageInfo:info.manifest,packageLayout:layout,manifestSha256:String(row!.manifest_sha256)};
}
export async function stateRow(db:D1Database):Promise<Row>{
  return await db.prepare('SELECT * FROM studio_template_state WHERE id=1').first<Row>()??fail(503,'template_schema','Vorlagenmigration fehlt.');
}
export async function templateHero(view:TemplateView,db:D1Database,preview=false):Promise<string|undefined>{
  const asset=view.packageLayout?.heroAsset;if(!asset)return undefined;
  if(!/^assets\/[a-z][a-z0-9-]{0,60}\.png$/.test(asset))return fail(503,'template_integrity','Ungültiges Vorlagenmedium.');
  if(preview)return 'data:image/png;base64,'+base64((await templateAsset(db,view.digest,asset)).bytes);
  return '/api/site-template-assets/'+view.digest+'/'+asset;
}
export async function applyActiveTemplate(html:string,db:D1Database):Promise<string>{
  const row=await stateRow(db);
  if(!row.active_digest)return html;
  const template=await resolveTemplate(db,String(row.active_digest));
  return renderTemplateHtml(html,templateManifest(template),await templateHero(template,db));
}
