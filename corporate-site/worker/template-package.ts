import {BUILTIN_TEMPLATES,TemplateInputError,validateSiteTemplate,type SiteTemplate,type TemplateLayout} from '../src/lib/site-template-contract';
import {parseTemplatePackageArchive,templateCrc32,uniqueTemplateJson} from './template-zip';
export {MAX_TEMPLATE_PACKAGE_ZIP_BYTES} from './template-zip';

export const TEMPLATE_SLOTS = ['site.header','page.content','site.footer','site.assistant'] as const;
export const TEMPLATE_LOCALES = ['de','en','pl','lt','ru','uk'] as const;
export interface TemplateAsset {path:string;mediaType:'image/png';bytes:number;sha256:string}
export interface TemplatePackageManifest {
  schemaVersion:1;id:string;name:string;version:string;author:string;license:string;
  engine:{id:'knaba-presentation';version:1};
  layouts:{public:{path:'layouts/public.json';sha256:string}};
  requiredSlots:string[];supportedLocales:string[];
  tokens:{path:'tokens.json';sha256:string;schemaVersion:1};
  assets:TemplateAsset[];preview:string;provenance:{description:string;licenseFile:'LICENSE.txt'};
}
export interface TemplatePackageLayout {
  schemaVersion:1;preset:TemplateLayout;blocks:{type:string;slot:string}[];heroAsset:string|null;
}
export interface ParsedTemplatePackage {
  template:SiteTemplate;manifest:TemplatePackageManifest;layout:TemplatePackageLayout;
  assets:(TemplateAsset&{data:Uint8Array})[];manifestSha256:string;digest:string;
}
const encoder=new TextEncoder(),decoder=new TextDecoder('utf-8',{fatal:true});
const fail=(code:string,message:string):never=>{throw new TemplateInputError(code,message);};
const assetPath=(value:unknown):value is string=>typeof value==='string'&&/^assets\/[a-z][a-z0-9-]{0,60}\.png$/.test(value);
const hash=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const sha256=async(bytes:Uint8Array):Promise<string>=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',Uint8Array.from(bytes))),byte=>byte.toString(16).padStart(2,'0')).join('');
function object(value:unknown,keys:readonly string[]):Record<string,any>{
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==keys.length||Object.keys(value).some(key=>!keys.includes(key)))return fail('package_schema','Package fields are missing or unsupported.');
  return value as Record<string,any>;
}
function exactList(value:unknown,expected:readonly string[]):void{
  if(!Array.isArray(value)||value.length!==expected.length||new Set(value).size!==expected.length||expected.some(item=>!value.includes(item)))fail('package_schema','All required slots and six locales must be declared exactly once.');
}
function textFile(files:Map<string,Uint8Array>,path:string,max=16*1024):string{
  const bytes=files.get(path);
  if(!bytes||!bytes.length||bytes.length>max)return fail('package_file','A required package file is missing or exceeds its limit.');
  try{return decoder.decode(bytes);}catch{return fail('package_text','Package JSON and licence files must be valid UTF-8.');}
}
const jsonFile=(files:Map<string,Uint8Array>,path:string,max?:number):unknown=>uniqueTemplateJson(textFile(files,path,max),true);
function reference(value:unknown,path:string):void{
  const ref=object(value,['path','sha256']);
  if(ref.path!==path||!hash(ref.sha256))fail('package_reference','Only registered relative package references and SHA-256 hashes are supported.');
}

/** A deliberately small PNG subset: 8-bit noninterlaced gray/RGB with optional alpha.
 * No scripts, text chunks, ICC payloads, animation, embedded files or external refs.
 * PNG framing/filter semantics: https://www.w3.org/TR/png/ . */
export async function validateTemplatePng(bytes:Uint8Array):Promise<{width:number;height:number}>{
  if(bytes.length<57||bytes.length>512*1024||[137,80,78,71,13,10,26,10].some((value,index)=>bytes[index]!==value))return fail('asset_png','Use a valid PNG of at most 512 KiB.');
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  let position=8,width=0,height=0,channels=0,ended=false,dataStarted=false;
  const seen=new Set<string>(),compressed:Uint8Array[]=[];
  while(position<bytes.length){
    if(position+12>bytes.length)return fail('asset_png','PNG chunk framing is invalid.');
    const size=view.getUint32(position),end=position+12+size;
    if(end>bytes.length)return fail('asset_png','PNG chunk length is invalid.');
    const type=String.fromCharCode(...bytes.subarray(position+4,position+8));
    const data=bytes.subarray(position+8,end-4);
    if(templateCrc32(bytes.subarray(position+4,end-4))!==view.getUint32(end-4))return fail('asset_png','PNG checksum does not match.');
    if(position===8&&type!=='IHDR')return fail('asset_png','PNG must begin with IHDR.');
    if(type==='IHDR'){
      if(seen.has(type)||size!==13)return fail('asset_png','PNG header is invalid.');
      width=view.getUint32(position+8);height=view.getUint32(position+12);
      channels=({0:1,2:3,4:2,6:4} as Record<number,number>)[data[9]]??0;
      if(!width||!height||width>1024||height>1024||!channels||data[8]!==8||data[10]!==0||data[11]!==0||data[12]!==0)return fail('asset_png','PNG must be at most 1024×1024, 8-bit gray/RGB, noninterlaced.');
    }else if(type==='IDAT'){
      dataStarted=true;compressed.push(data);
      if(compressed.length>256)return fail('asset_png','PNG contains too many data chunks.');
    }else if(type==='IEND'){
      if(size!==0||!dataStarted||end!==bytes.length)return fail('asset_png','PNG must end immediately after its image data.');
      ended=true;
    }else{
      if(dataStarted||seen.has(type))return fail('asset_png','PNG metadata must be unique and precede its image data.');
      if(type==='sRGB'){if(size!==1||data[0]>3)return fail('asset_png','Invalid PNG sRGB chunk.');}
      else if(type==='gAMA'){if(size!==4||view.getUint32(position+8)===0)return fail('asset_png','Invalid PNG gamma chunk.');}
      else if(type==='pHYs'){if(size!==9||data[8]>1)return fail('asset_png','Invalid PNG density chunk.');}
      else return fail('asset_png','Unsupported PNG metadata; export a plain noninterlaced 8-bit PNG.');
    }
    seen.add(type);position=end;
  }
  if(!ended||!width||!height)return fail('asset_png','PNG image data is incomplete.');
  const packed=concat(compressed),stride=width*channels+1,expected=stride*height;
  const reader=new Blob([Uint8Array.from(packed)]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
  let total=0,timer:ReturnType<typeof setTimeout>|undefined;
  const timeout=new Promise<never>((_,reject)=>{timer=setTimeout(()=>{void reader.cancel().catch(()=>undefined);reject(new TemplateInputError('asset_timeout','PNG validation exceeded its time limit.'));},2000);});
  try{
    while(true){
      const part=await Promise.race([reader.read(),timeout]);
      if(part.done)break;
      if(total+part.value.length>expected)return fail('asset_png','PNG expansion exceeds its declared dimensions.');
      for(let offset=(stride-total%stride)%stride;offset<part.value.length;offset+=stride)if(part.value[offset]>4)return fail('asset_png','PNG contains an invalid scanline filter.');
      total+=part.value.length;
    }
    if(total!==expected)return fail('asset_png','PNG image data does not match its dimensions.');
  }catch(error){if(error instanceof TemplateInputError)throw error;return fail('asset_png','PNG compressed image data is invalid.');}
  finally{clearTimeout(timer);void reader.cancel().catch(()=>undefined);reader.releaseLock();}
  return {width,height};
}
function concat(parts:Uint8Array[]):Uint8Array{
  const bytes=new Uint8Array(parts.reduce((sum,part)=>sum+part.length,0));let at=0;
  for(const part of parts){bytes.set(part,at);at+=part.length;}return bytes;
}

export async function parseTemplatePackage(input:Uint8Array):Promise<ParsedTemplatePackage>{
  const files=await parseTemplatePackageArchive(input);
  const manifest=object(jsonFile(files,'template.json'),['schemaVersion','id','name','version','author','license','engine','layouts','requiredSlots','supportedLocales','tokens','assets','preview','provenance']);
  if(manifest.schemaVersion!==1)return fail('schema_version','Only Template Package schemaVersion 1 is supported.');
  const engine=object(manifest.engine,['id','version']);
  if(engine.id!=='knaba-presentation'||engine.version!==1)return fail('package_engine','This presentation engine is not supported.');
  const layouts=object(manifest.layouts,['public']);reference(layouts.public,'layouts/public.json');
  const tokenRef=object(manifest.tokens,['path','sha256','schemaVersion']);
  if(tokenRef.path!=='tokens.json'||tokenRef.schemaVersion!==1||!hash(tokenRef.sha256))return fail('package_reference','The token schema or reference is not supported.');
  exactList(manifest.requiredSlots,TEMPLATE_SLOTS);exactList(manifest.supportedLocales,TEMPLATE_LOCALES);
  const provenance=object(manifest.provenance,['description','licenseFile']);
  if(provenance.licenseFile!=='LICENSE.txt'||typeof provenance.description!=='string'||!provenance.description.trim()||provenance.description.length>500||/[\u0000-\u001f\u007f<>]/.test(provenance.description))return fail('package_provenance','Provide bounded plain-text provenance and LICENSE.txt.');
  const licence=textFile(files,'LICENSE.txt');
  if(!licence.trim()||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(licence))return fail('package_license','LICENSE.txt must contain plain text.');
  if(!Array.isArray(manifest.assets)||manifest.assets.length<1||manifest.assets.length>8)return fail('package_assets','Declare one to eight local PNG assets.');
  const assetNames=new Set<string>();
  for(const value of manifest.assets){
    const asset=object(value,['path','mediaType','bytes','sha256']);
    if(!assetPath(asset.path)||assetNames.has(asset.path)||asset.mediaType!=='image/png'||!Number.isSafeInteger(asset.bytes)||asset.bytes<57||asset.bytes>512*1024||!hash(asset.sha256))return fail('package_assets','Asset paths, sizes, types and hashes must be valid and unique.');
    assetNames.add(asset.path);
  }
  if(!assetPath(manifest.preview)||!assetNames.has(manifest.preview))return fail('package_preview','The preview must refer to a declared local PNG.');
  const layout=object(jsonFile(files,'layouts/public.json',4096),['schemaVersion','preset','blocks','heroAsset']);
  if(layout.schemaVersion!==1||!Array.isArray(layout.blocks)||layout.blocks.length!==TEMPLATE_SLOTS.length)return fail('package_layout','The layout must declare every registered shell slot.');
  for(let index=0;index<TEMPLATE_SLOTS.length;index++){
    const block=object(layout.blocks[index],['type','slot']);
    if(block.type!==TEMPLATE_SLOTS[index]||block.slot!==TEMPLATE_SLOTS[index])return fail('package_layout','The registered shell slots must retain their order and stable identities.');
  }
  if(layout.heroAsset!==null&&(!assetPath(layout.heroAsset)||!assetNames.has(layout.heroAsset)))return fail('package_reference','The hero image must reference a declared PNG asset.');
  const template=validateSiteTemplate({schemaVersion:1,id:manifest.id,name:manifest.name,version:manifest.version,author:manifest.author,license:manifest.license,layout:layout.preset,tokens:jsonFile(files,'tokens.json',2048)});
  const required=['template.json','layouts/public.json','tokens.json','LICENSE.txt',...assetNames].sort();
  if(files.size!==required.length+1||required.some(path=>!files.has(path)))return fail('package_inventory','ZIP files must exactly match the declared package inventory.');
  const checksums=object(jsonFile(files,'checksums.json',4096),required),digests=new Map<string,string>();
  for(const path of required){
    if(!hash(checksums[path]))return fail('package_integrity','Every file must have a lowercase SHA-256 checksum.');
    const digest=await sha256(files.get(path)!);digests.set(path,digest);
    if(checksums[path]!==digest)return fail('package_integrity','A package file does not match checksums.json.');
  }
  if(digests.get('tokens.json')!==tokenRef.sha256||digests.get('layouts/public.json')!==layouts.public.sha256)return fail('package_integrity','The manifest references changed package files.');
  const assets:ParsedTemplatePackage['assets']=[];let pixels=0;
  for(const asset of manifest.assets as TemplateAsset[]){
    const data=files.get(asset.path)!;
    if(data.length!==asset.bytes||digests.get(asset.path)!==asset.sha256)return fail('package_integrity','An asset does not match its manifest entry.');
    const dimensions=await validateTemplatePng(data);pixels+=dimensions.width*dimensions.height;
    if(pixels>4*1024*1024)return fail('package_assets','The package exceeds four million decoded image pixels.');
    assets.push({...asset,data:Uint8Array.from(data)});
  }
  const digest=await sha256(encoder.encode(required.map(path=>`${path}\0${digests.get(path)}\n`).join('')));
  return {template,manifest:manifest as TemplatePackageManifest,layout:layout as TemplatePackageLayout,assets,manifestSha256:digests.get('template.json')!,digest};
}

function pngChunk(type:string,data:Uint8Array):Uint8Array{
  const bytes=new Uint8Array(data.length+12),view=new DataView(bytes.buffer);
  view.setUint32(0,data.length);bytes.set(encoder.encode(type),4);bytes.set(data,8);
  view.setUint32(data.length+8,templateCrc32(bytes.subarray(4,data.length+8)));return bytes;
}
async function examplePng(template:SiteTemplate):Promise<Uint8Array>{
  const width=320,height=180,scan=new Uint8Array((width*3+1)*height);
  const color=(value:string)=>[1,3,5].map(at=>parseInt(value.slice(at,at+2),16));
  const surface=color(template.tokens.surface),accent=color(template.tokens.accent),ink=color(template.tokens.ink);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const header=y<22,button=x>=20&&x<94&&y>=90&&y<108;
    const line=(y>=44&&y<51&&x>=20&&x<200)||(y>=62&&y<66&&x>=20&&x<174);
    const card=y>=126&&y<166&&x>=20&&x<300&&(x-20)%96<88;
    scan.set(header||button?accent:line?ink:card?[235,239,238]:surface,y*(width*3+1)+1+x*3);
  }
  const data=new Uint8Array(await new Response(new Blob([scan]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
  const header=new Uint8Array(13),view=new DataView(header.buffer);view.setUint32(0,width);view.setUint32(4,height);header[8]=8;header[9]=2;
  return concat([new Uint8Array([137,80,78,71,13,10,26,10]),pngChunk('IHDR',header),pngChunk('IDAT',data),pngChunk('IEND',new Uint8Array())]);
}
function storedZip(files:Map<string,Uint8Array>):Uint8Array{
  const records:Uint8Array[]=[],central:Uint8Array[]=[];let offset=0;
  for(const [path,data] of files){
    const name=encoder.encode(path),local=new Uint8Array(30+name.length),lv=new DataView(local.buffer),crc=templateCrc32(data);
    lv.setUint32(0,0x04034b50,true);lv.setUint16(4,20,true);lv.setUint16(6,0x800,true);lv.setUint32(14,crc,true);lv.setUint32(18,data.length,true);lv.setUint32(22,data.length,true);lv.setUint16(26,name.length,true);local.set(name,30);
    const dir=new Uint8Array(46+name.length),dv=new DataView(dir.buffer);dv.setUint32(0,0x02014b50,true);dv.setUint16(4,20,true);dv.setUint16(6,20,true);dv.setUint16(8,0x800,true);dv.setUint32(16,crc,true);dv.setUint32(20,data.length,true);dv.setUint32(24,data.length,true);dv.setUint16(28,name.length,true);dv.setUint32(42,offset,true);dir.set(name,46);
    records.push(local,data);central.push(dir);offset+=local.length+data.length;
  }
  const directory=concat(central),end=new Uint8Array(22),view=new DataView(end.buffer);view.setUint32(0,0x06054b50,true);view.setUint16(8,files.size,true);view.setUint16(10,files.size,true);view.setUint32(12,directory.length,true);view.setUint32(16,offset,true);
  return concat([...records,directory,end]);
}
/** Reproducible authoring example. Its illustration is not a screenshot of a live site. */
export async function createExampleTemplatePackage(input:SiteTemplate={...BUILTIN_TEMPLATES[1],id:'customer-business',name:'Customer Business'}):Promise<Uint8Array>{
  const template=validateSiteTemplate(input),png=await examplePng(template),files=new Map<string,Uint8Array>();
  const add=(path:string,value:unknown)=>files.set(path,encoder.encode(JSON.stringify(value,null,2)+'\n'));
  add('layouts/public.json',{schemaVersion:1,preset:template.layout,blocks:TEMPLATE_SLOTS.map(slot=>({type:slot,slot})),heroAsset:null});
  add('tokens.json',template.tokens);files.set('assets/preview.png',png);files.set('LICENSE.txt',encoder.encode('Example package authored by KnaBa. Use and modify with your KNABA project.\n'));
  add('template.json',{schemaVersion:1,id:template.id,name:template.name,version:template.version,author:template.author,license:template.license,engine:{id:'knaba-presentation',version:1},layouts:{public:{path:'layouts/public.json',sha256:await sha256(files.get('layouts/public.json')!)}},requiredSlots:[...TEMPLATE_SLOTS],supportedLocales:[...TEMPLATE_LOCALES],tokens:{path:'tokens.json',sha256:await sha256(files.get('tokens.json')!),schemaVersion:1},assets:[{path:'assets/preview.png',mediaType:'image/png',bytes:png.length,sha256:await sha256(png)}],preview:'assets/preview.png',provenance:{description:'KNABA example; generated design illustration, not a live site screenshot.',licenseFile:'LICENSE.txt'}});
  const sums:Record<string,string>={};for(const [path,bytes] of files)sums[path]=await sha256(bytes);add('checksums.json',sums);
  return storedZip(files);
}
