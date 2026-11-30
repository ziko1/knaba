import type {D1Database,WorkerEnv} from './types';
import {studioPages} from '../src/lib/studio-pages';
import {validateStudioEntries} from '../src/lib/site-studio-contract';
import {studioMappingCompatible} from '../src/lib/site-studio-mapping';
import {parseArticlePath,publishedArticle} from '../src/lib/article-contract';
import {parse} from 'parse5';
import {fetchTemplateHtml,fail,hash} from './site-template-read';

// The exact published source is checked again inside the pointer transaction.
// New leads, accounts and drafts are deliberately outside a design revision.
export const TEMPLATE_CONTENT_SQL="COALESCE((SELECT json_group_array(json_array(page_path,published_version,published_json)) FROM (SELECT page_path,published_version,published_json FROM studio_pages WHERE published_version>0 ORDER BY page_path)),'[]')";
export type ContentRow={page_path:string;published_version:number;published_json:string};
export async function templateContent(db:D1Database){
  const row=await db.prepare('SELECT '+TEMPLATE_CONTENT_SQL+' AS signature').first<{signature:string}>();
  const signature=row?.signature||'[]';
  if(signature.length>8*1024*1024)return fail(413,'content_size','Die Inhaltsprüfung überschreitet das erlaubte Volumen.');
  const data=JSON.parse(signature) as [string,number,string][];
  if(data.length>500)return fail(413,'content_size','Zu viele veröffentlichte Inhaltsseiten.');
  return {signature,revision:await hash(signature),rows:data.map(([page_path,published_version,published_json])=>({page_path,published_version,published_json}))};
}
const slots=['site.header','page.content','site.footer','site.assistant'];
export function templateSlots(html:string):boolean{
  const doc:any=parse(html,{sourceCodeLocationInfo:true}),all:any[]=[],stack:any[]=[doc];
  while(stack.length){const node=stack.pop();all.push(node);stack.push(...(node.childNodes||[]));}
  return slots.every(slot=>all.filter(node=>node.attrs?.some((attr:any)=>attr.name==='data-knaba-slot'&&attr.value===slot)).length===1);
}
export function requireTemplateMapping(html:string,row:ContentRow|undefined,page:string){
  if(!studioMappingCompatible(html,[]))return fail(503,'preview_unavailable','Die veröffentlichte Seite ist nicht lesbar: '+page+'.');
  if(!templateSlots(html))return fail(409,'template_slots','Pflichtbereiche fehlen auf '+page+'.');
  if(!row)return [];
  let entries;try{entries=validateStudioEntries(JSON.parse(row.published_json));}catch{return fail(409,'content_mapping','Veröffentlichte Felder sind auf '+page+' nicht kompatibel.');}
  if(!studioMappingCompatible(html,entries))return fail(409,'content_mapping','Veröffentlichte Felder passen nicht mehr zu '+page+'. Bitte im Inhaltseditor prüfen.');
  return entries;
}
export async function inspectTemplateContent(env:WorkerEnv,origin:string,snapshot:Awaited<ReturnType<typeof templateContent>>,signal?:AbortSignal){
  const sources=new Map(snapshot.rows.map(row=>[row.page_path,row]));
  const pages=studioPages.map(page=>page.path);
  // Existing articles use their registered public content block and their own
  // typed document contract; they are never interpreted as selector entries.
  const articles=snapshot.rows.filter(row=>parseArticlePath(row.page_path));
  if(articles.some(row=>!publishedArticle(row)))return fail(409,'content_mapping','Ein veröffentlichter Artikel ist nicht kompatibel.');
  const mappings:Record<string,unknown>={};let index=0,fields=0;
  const control=new AbortController(),timer=setTimeout(()=>control.abort(),12_000);
  const abort=()=>control.abort();signal?.addEventListener('abort',abort,{once:true});
  try{
    if(signal?.aborted)control.abort();
    await Promise.all(Array.from({length:4},async()=>{
      while(index<pages.length){const page=pages[index++];
        const html=await fetchTemplateHtml(env,page,origin,control.signal),entries=requireTemplateMapping(html,sources.get(page),page);
        fields+=entries.length;
        // v1 keeps the complete page.content subtree in place. Namespaced legacy
        // field IDs are an explicit adapter, not a claim of semantic reordering.
        mappings[page]={sourceSha256:await hash(html),slot:'page.content',fields:await Promise.all(entries.map(async entry=>({id:'legacy:'+await hash(page+'\0'+entry.selector),selector:entry.selector,kind:entry.kind})))};
      }
    }));
    for(const row of articles)mappings[row.page_path]={slot:'page.content',kind:'article',version:row.published_version};
    const sourcesRevision=await hash(JSON.stringify(Object.entries(mappings).sort(([a],[b])=>a.localeCompare(b))));
    return {revision:snapshot.revision,sourcesRevision,pages:pages.length,articles:articles.length,fields,slots,mappings};
  }catch(error){control.abort();throw error;}finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);}
}
