import {beforeAll,describe,expect,it} from 'vitest';
import {crc32,deflateSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {createExampleTemplatePackage,parseTemplatePackage,validateTemplatePng} from '../worker/template-package';
import {parseTemplatePackageArchive} from '../worker/template-zip';
const utf8=new TextEncoder();
const digest=(bytes:Uint8Array)=>createHash('sha256').update(bytes).digest('hex');
const json=(value:unknown)=>utf8.encode(JSON.stringify(value));
const read=(files:Map<string,Uint8Array>,path:string)=>JSON.parse(new TextDecoder().decode(files.get(path)));
let example:Uint8Array;
beforeAll(async()=>{example=await createExampleTemplatePackage();});

// Independent ZIP producer uses Node's CRC implementation, not the production writer.
function zip(files:Map<string,Uint8Array>):Buffer{
  const local:Buffer[]=[],central:Buffer[]=[];let offset=0;
  for(const [path,data] of files){
    const name=Buffer.from(path),header=Buffer.alloc(30),directory=Buffer.alloc(46),crc=crc32(data);
    header.writeUInt32LE(0x04034b50);header.writeUInt16LE(20,4);header.writeUInt16LE(0x800,6);header.writeUInt32LE(crc,14);header.writeUInt32LE(data.length,18);header.writeUInt32LE(data.length,22);header.writeUInt16LE(name.length,26);
    directory.writeUInt32LE(0x02014b50);directory.writeUInt16LE(20,4);directory.writeUInt16LE(20,6);directory.writeUInt16LE(0x800,8);directory.writeUInt32LE(crc,16);directory.writeUInt32LE(data.length,20);directory.writeUInt32LE(data.length,24);directory.writeUInt16LE(name.length,28);directory.writeUInt32LE(offset,42);
    local.push(header,name,Buffer.from(data));central.push(directory,name);offset+=header.length+name.length+data.length;
  }
  const dir=Buffer.concat(central),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(files.size,8);end.writeUInt16LE(files.size,10);end.writeUInt32LE(dir.length,12);end.writeUInt32LE(offset,16);
  return Buffer.concat([...local,dir,end]);
}
function rehash(files:Map<string,Uint8Array>,updateManifest=true):Buffer{
  if(updateManifest){
    const manifest=read(files,'template.json');
    manifest.layouts.public.sha256=digest(files.get('layouts/public.json')!);manifest.tokens.sha256=digest(files.get('tokens.json')!);
    for(const asset of manifest.assets){const data=files.get(asset.path);if(data){asset.bytes=data.length;asset.sha256=digest(data);}}
    files.set('template.json',json(manifest));
  }
  const sums:Record<string,string>={};for(const [path,data] of files)if(path!=='checksums.json')sums[path]=digest(data);
  files.set('checksums.json',json(sums));return zip(files);
}
async function mutateManifest(change:(value:any)=>void):Promise<Buffer>{
  const files=await parseTemplatePackageArchive(example),manifest=read(files,'template.json');change(manifest);files.set('template.json',json(manifest));return rehash(files,false);
}
function png(width=2,height=2,filter=0,extraType?:string):Buffer{
  const chunk=(type:string,data:Buffer)=>{const b=Buffer.alloc(12+data.length);b.writeUInt32BE(data.length);b.write(type,4);data.copy(b,8);b.writeUInt32BE(crc32(b.subarray(4,-4)),b.length-4);return b;};
  const head=Buffer.alloc(13);head.writeUInt32BE(width);head.writeUInt32BE(height,4);head[8]=8;head[9]=2;
  const pixels=Buffer.alloc((width*3+1)*height);for(let row=0;row<height;row++)pixels[row*(width*3+1)]=filter;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',head),...(extraType?[chunk(extraType,Buffer.from('hidden'))]:[]),chunk('IDAT',deflateSync(pixels)),chunk('IEND',Buffer.alloc(0))]);
}
describe('complete declarative template packages',()=>{
  it('imports the real downloadable example with verified package and manifest identity',async()=>{
    const parsed=await parseTemplatePackage(example),files=await parseTemplatePackageArchive(example);
    expect(parsed.template.id).toBe('customer-business');expect(parsed.manifestSha256).toBe(digest(files.get('template.json')!));
    expect(parsed.manifest.supportedLocales).toEqual(['de','en','pl','lt','ru','uk']);expect(parsed.assets[0].mediaType).toBe('image/png');
    expect(parsed.digest).toMatch(/^[a-f0-9]{64}$/);expect((await parseTemplatePackage(zip(files))).digest).toBe(parsed.digest);
    expect(await validateTemplatePng(parsed.assets[0].data)).toEqual({width:320,height:180});
  });
  it('binds author, licence and design changes to a new digest',async()=>{
    const before=await parseTemplatePackage(example),files=await parseTemplatePackageArchive(example);
    files.set('LICENSE.txt',utf8.encode('A different explicit licence'));
    expect((await parseTemplatePackage(rehash(files))).digest).not.toBe(before.digest);
    const changed=await mutateManifest(value=>{value.author='Another author';});
    expect((await parseTemplatePackage(changed)).digest).not.toBe(before.digest);
  });
  it.each(['engine','layouts','requiredSlots','supportedLocales','tokens','assets','preview','provenance'])('requires manifest field %s',async key=>{
    await expect(parseTemplatePackage(await mutateManifest(value=>{delete value[key];}))).rejects.toMatchObject({code:'package_schema'});
  });
  it.each([
    ['engine', {id:'external-runtime',version:1}],['engine',{id:'knaba-presentation',version:2}],
    ['supportedLocales',['de','en']],['supportedLocales',['de','de','pl','lt','ru','uk']],
    ['requiredSlots',['site.header','page.content','site.footer']],['preview','https://example.invalid/preview.png'],
    ['preview','assets/missing.png'],['provenance',{description:'<script>',licenseFile:'LICENSE.txt'}],
  ])('rejects incompatible or unsafe manifest %s',async(key,value)=>{
    await expect(parseTemplatePackage(await mutateManifest(manifest=>{manifest[String(key)]=value;}))).rejects.toBeInstanceOf(Error);
  });
  it('rejects broken asset and manifest hashes even when ZIP CRC remains valid',async()=>{
    const files=await parseTemplatePackageArchive(example),manifest=read(files,'template.json');manifest.name='Changed';files.set('template.json',json(manifest));
    await expect(parseTemplatePackage(zip(files))).rejects.toMatchObject({code:'package_integrity'});
    files.set('assets/preview.png',png());
    await expect(parseTemplatePackage(rehash(files,false))).rejects.toMatchObject({code:'package_integrity'});
  });
  it('rejects missing, duplicate, extra and remote asset inventory entries',async()=>{
    for(const change of [(m:any)=>m.assets.push(m.assets[0]),(m:any)=>{m.assets[0].path='../outside.png';},(m:any)=>{m.assets[0].path='https://example.invalid/p.png';},(m:any)=>{m.assets[0].mediaType='image/svg+xml';}]){
      await expect(parseTemplatePackage(await mutateManifest(change))).rejects.toMatchObject({code:'package_assets'});
    }
    const files=await parseTemplatePackageArchive(example);files.set('assets/undeclared.png',png());
    await expect(parseTemplatePackage(rehash(files))).rejects.toMatchObject({code:'package_inventory'});
  });
  it.each(['assets/a.svg','assets/a.js','assets/a.html','assets/a.woff2','assets/../p.png','assets/рreview.png','/assets/a.png','assets/a.zip'])('refuses forbidden archive member %s',async name=>{
    const files=await parseTemplatePackageArchive(example);files.set(name,utf8.encode('payload'));
    await expect(parseTemplatePackage(zip(files))).rejects.toMatchObject({code:'zip_name'});
  });
  it('rejects altered, missing or reordered registered blocks and remote hero references',async()=>{
    for(const change of [(x:any)=>x.blocks.reverse(),(x:any)=>x.blocks.pop(),(x:any)=>{x.blocks[0].type='html';},(x:any)=>{x.blocks[0].slot='site.secret';},(x:any)=>{x.heroAsset='https://example.invalid/image.png';}]){
      const files=await parseTemplatePackageArchive(example),layout=read(files,'layouts/public.json');change(layout);files.set('layouts/public.json',json(layout));
      await expect(parseTemplatePackage(rehash(files))).rejects.toBeInstanceOf(Error);
    }
  });
  it('accepts an inventoried local hero image and independently produced PNG',async()=>{
    const files=await parseTemplatePackageArchive(example),layout=read(files,'layouts/public.json');layout.heroAsset='assets/preview.png';files.set('layouts/public.json',json(layout));files.set('assets/preview.png',png());
    const parsed=await parseTemplatePackage(rehash(files));expect(parsed.layout.heroAsset).toBe('assets/preview.png');expect(await validateTemplatePng(parsed.assets[0].data)).toEqual({width:2,height:2});
  });
  it('rejects duplicate/prototype JSON keys and oversized metadata before interpretation',async()=>{
    for(const prefix of ['{"schemaVersion":1,','{"__proto__":{},','{"constructor":{},']){
      const files=await parseTemplatePackageArchive(example);files.set('template.json',utf8.encode(prefix+new TextDecoder().decode(files.get('template.json')).slice(1)));
      await expect(parseTemplatePackage(rehash(files,false))).rejects.toBeInstanceOf(Error);
    }
    const files=await parseTemplatePackageArchive(example);files.set('tokens.json',utf8.encode(' '.repeat(2049)));
    await expect(parseTemplatePackage(rehash(files))).rejects.toMatchObject({code:'package_file'});
  });
});
describe('bounded local image validation',()=>{
  it.each(['tEXt','iCCP','acTL','eXIf','sCrP'])('rejects embedded/active/unneeded PNG chunk %s',async type=>{
    await expect(validateTemplatePng(png(2,2,0,type))).rejects.toMatchObject({code:'asset_png'});
  });
  it('rejects CRC errors, scanline corruption, excess dimensions and trailing payload',async()=>{
    const corrupt=png();corrupt[corrupt.length-1]^=1;
    for(const bytes of [corrupt,png(2,2,5),png(1025,1),Buffer.concat([png(),Buffer.from('hidden')])])await expect(validateTemplatePng(bytes)).rejects.toMatchObject({code:'asset_png'});
  });
  it('bounds aggregate decoded pixels despite tiny PNG/ZIP sizes',async()=>{
    const files=await parseTemplatePackageArchive(example),manifest=read(files,'template.json'),large=png(1024,1024);
    for(let index=0;index<5;index++){
      const path=`assets/image-${index}.png`;files.set(path,large);manifest.assets.push({path,mediaType:'image/png',bytes:large.length,sha256:digest(large)});
    }
    files.set('template.json',json(manifest));await expect(parseTemplatePackage(rehash(files))).rejects.toMatchObject({code:'package_assets'});
  });
});
