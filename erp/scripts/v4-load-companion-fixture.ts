import {createHash} from 'node:crypto';
import sharp from 'sharp';
import {reportSnapshotHash} from '../packages/domain/resources.ts';
import type {Entity} from '../packages/domain/core.ts';
import type {ReportMedia} from '../apps/api/exporters.ts';

/** Generated synthetic textured photos, not tiny placeholders or real customer data. */
export async function companionReportFixture(companyId:string,runId:string,options={tasks:50,photos:20,width:1280,height:960}){
 if(!Number.isSafeInteger(options.tasks)||options.tasks<1||options.tasks>50||!Number.isSafeInteger(options.photos)||options.photos<1||options.photos>20||!Number.isSafeInteger(options.width)||options.width<8||options.width>1280||!Number.isSafeInteger(options.height)||options.height<8||options.height>960)throw Error('INVALID_SYNTHETIC_REPORT_SIZE');
 const media:ReportMedia[]=[],mediaRows=[];
 for(let index=0;index<options.photos;index++){
  const raw=Buffer.alloc(options.width*options.height*3);let random=17+index;
  for(let at=0;at<raw.length;at++){random=(Math.imul(random,1664525)+1013904223)>>>0;raw[at]=((at%options.width)+((random>>>24)%64))%256;}
  const bytes=await sharp(raw,{raw:{width:options.width,height:options.height,channels:3}}).jpeg({quality:72,mozjpeg:true}).toBuffer();
  if(bytes.length>512*1024)throw Error('SYNTHETIC_PHOTO_NOT_OPTIMIZED');
  const id=`${runId}-photo-${index}`,sha256=createHash('sha256').update(bytes).digest('hex');
  media.push({id,bytes,mimeType:'image/jpeg'});mediaRows.push({mediaId:id,clientBlobKey:id,sha256,mimeType:'image/jpeg',byteSize:bytes.length,caption:`Synthetische Prüffläche ${index+1}`,stage:'AFTER',uploadedAt:'2026-01-01T00:00:00.000Z'});
 }
 const snapshot={language:'de',documentType:'Leistungsnachweis',number:`SYNTHETIC-${runId}`,company:{legalName:'Synthetische KNABA Lastprüfung',address:'Synthetische Adresse'},customer:{name:'Synthetischer Auftraggeber',address:'Keine Kundendaten'},site:{id:`${runId}-site`,code:'SYNTHETIC',name:'Synthetisches Objekt',address:'Keine reale Adresse'},periodStart:'2026-01-01T00:00:00.000Z',periodEnd:'2026-01-02T00:00:00.000Z',descriptionDe:'Ausschließlich synthetischer Lasttest. Keine Kundenfreigabe.',baseNetCents:50000,approvedChangesNetCents:0,totalNetCents:50000,totalTaxCents:9500,totalGrossCents:59500,totalSeconds:3600,priceStatus:'SYNTHETIC',legalNotice:'Nur synthetischer Test, keine rechtsverbindliche Erklärung.',taskRows:Array.from({length:options.tasks},(_,i)=>({taskId:`${runId}-task-${i}`,descriptionDe:`Synthetische abgeschlossene Tätigkeit ${i+1}`,quantityMilli:1000,unit:'UNIT',state:'ACCEPTED'})),hoursRows:[{workerCode:'SYNTHETIC',seconds:3600}],materialRows:[],mediaRows};
 const now=new Date().toISOString();
 const versions:Entity[]=Array.from({length:3},(_,index)=>({kind:'report_version',id:`${runId}-report-${index}`,companyId,version:1,createdAt:now,updatedAt:now,data:{synthetic:true,loadRunId:runId,reportId:`${runId}-report-parent-${index}`,siteId:snapshot.site.id,customerId:`${runId}-customer`,version:1,immutable:true,publishedAt:now,sha256:reportSnapshotHash(snapshot),templateVersion:'SYNTHETIC_LOAD_V1',snapshot}}));
 return {versions,media,photoHashes:mediaRows.map(({mediaId,sha256,byteSize})=>({mediaId,sha256,byteSize})),tasks:options.tasks,photos:options.photos,dimensions:{width:options.width,height:options.height}};
}
