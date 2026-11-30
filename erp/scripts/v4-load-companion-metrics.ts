import {percentile,summarizeHttp,type HttpSample} from './v4-load-metrics.ts';

export type CompanionWorkload='webhook'|'provider'|'pdf';
export interface TimedCoreSample extends HttpSample {startedMs:number;finishedMs:number}
export interface WebhookObservation {eventId:string;durationMs:number;acknowledged:boolean;durableInbox:number;durableOutbox:number}
export interface ProviderObservation {deliveryId:string;jobId:string;enqueuedAtMs:number;requestedAtMs:number|null;requests:number;settled:boolean}
export interface PdfObservation {versionId:string;startedMs:number;finishedMs:number;status:number|null;tasks:number;photos:number;bytes:number;sha256:string|null;durable:boolean}
const integer=(value:number)=>Number.isSafeInteger(value)&&value>=0;
const milliseconds=(value:number)=>Number.isFinite(value)&&value>=0;
const notRun=(target:string)=>({status:'NOT_RUN',target,measurements:null});
export function companionPlan(){return {
 schemaVersion:1,status:'NOT_RUN',sourceSha:null,wholeAc67:'NOT_RUN_FULL_CRITERION',
 scope:'Actual controller/worker/PostgreSQL companion; synthetic provider transport; no deployment, physical-device or end-delivery acceptance.',
 webhook:notRun('Durable acknowledgement p95 <=2000 ms'),provider:notRun('Durable enqueue to controlled provider request p95 <=5000 ms'),
 pdf:notRun('Three concurrent PDF HTTP exports, each 50 tasks/20 optimized photos <=60000 ms; concurrent core p95 <=1000/p99 <=3000 ms'),
};}
export function selectedWorkloads(value:string):CompanionWorkload[]{
 const values=value==='all'?['webhook','provider','pdf']:value.split(',');
 if(!values.length||new Set(values).size!==values.length||values.some(v=>!['webhook','provider','pdf'].includes(v)))throw Error('INVALID_COMPANION_WORKLOADS');
 return values as CompanionWorkload[];
}
export function evaluateCompanion(input:{selected:CompanionWorkload[];webhook:WebhookObservation[];provider:ProviderObservation[];pdf:PdfObservation[];core:TimedCoreSample[];sourceStayedPinned:boolean;completed:boolean;clockUncertaintyMs:number}){
 if(!milliseconds(input.clockUncertaintyMs))throw Error('INVALID_METRIC');
 const result:any={...companionPlan(),status:'FAILED'};
 if(input.selected.includes('webhook')){
  const rows=input.webhook;
  if(rows.some(r=>!milliseconds(r.durationMs)||!integer(r.durableInbox)||!integer(r.durableOutbox)))throw Error('INVALID_METRIC');
  const p95Ms=percentile(rows.map(r=>r.durationMs),.95);
  const gates={samples:rows.length>=20,uniqueEvents:new Set(rows.map(r=>r.eventId)).size===rows.length,allAcknowledged:rows.every(r=>r.acknowledged),zeroAcknowledgedLoss:rows.every(r=>!r.acknowledged||r.durableInbox===1&&r.durableOutbox===1),p95:p95Ms!==null&&p95Ms<=2000,complete:input.completed&&input.sourceStayedPinned};
  result.webhook={status:Object.values(gates).every(Boolean)?'PASSED':'FAILED',gates,measurements:{samples:rows.length,p95Ms},observations:rows};
 }
 if(input.selected.includes('provider')){
  const rows=input.provider;
  if(rows.some(r=>!milliseconds(r.enqueuedAtMs)||r.requestedAtMs!==null&&!milliseconds(r.requestedAtMs)||!integer(r.requests)))throw Error('INVALID_METRIC');
  const lag=rows.filter(r=>r.requestedAtMs!==null).map(r=>r.requestedAtMs!-r.enqueuedAtMs);
  const validClock=lag.every(value=>value>=-input.clockUncertaintyMs)&&input.clockUncertaintyMs<=100;
  // Include the measured clock uncertainty conservatively; never turn a negative lag into a fast pass.
  const p95UpperBoundMs=validClock?percentile(lag.map(value=>Math.max(0,value)+input.clockUncertaintyMs),.95):null;
  const gates={samples:rows.length>=20,uniqueJobs:new Set(rows.map(r=>r.jobId)).size===rows.length,exactlyOneRequest:rows.every(r=>r.requests===1&&r.requestedAtMs!==null),durableSettlement:rows.every(r=>r.settled),clock:validClock,p95:p95UpperBoundMs!==null&&p95UpperBoundMs<=5000,complete:input.completed&&input.sourceStayedPinned};
  result.provider={status:Object.values(gates).every(Boolean)?'PASSED':'FAILED',gates,measurements:{samples:rows.length,p95UpperBoundMs,clockUncertaintyMs:input.clockUncertaintyMs},observations:rows,endDelivery:'NOT_RUN: transport returns synthetic acceptance; no external request or delivered receipt'};
 }
 if(input.selected.includes('pdf')){
  const rows=input.pdf;
  if(rows.some(r=>!milliseconds(r.startedMs)||!milliseconds(r.finishedMs)||r.finishedMs<r.startedMs||!integer(r.bytes)))throw Error('INVALID_METRIC');
  if(input.core.some(r=>!milliseconds(r.startedMs)||!milliseconds(r.finishedMs)||r.finishedMs<r.startedMs))throw Error('INVALID_METRIC');
  const overlapStart=rows.length?Math.max(...rows.map(r=>r.startedMs)):0,overlapEnd=rows.length?Math.min(...rows.map(r=>r.finishedMs)):0;
  const core=input.core.filter(r=>r.startedMs<Math.max(...rows.map(p=>p.finishedMs),0)&&r.finishedMs>Math.min(...rows.map(p=>p.startedMs),Infinity));
  const metrics=summarizeHttp(core),gates={threeJobs:rows.length===3&&new Set(rows.map(r=>r.versionId)).size===3,concurrent:overlapEnd>overlapStart,fixture:rows.every(r=>r.tasks===50&&r.photos===20),artifacts:rows.every(r=>r.status===200&&r.bytes>0&&/^[a-f0-9]{64}$/.test(r.sha256??'')&&r.durable),deadline:rows.every(r=>r.finishedMs-r.startedMs<=60000),concurrentCore:core.length>=3&&core.some(r=>r.kind==='READ')&&core.some(r=>r.kind==='COMMAND'),coreSuccessful:metrics.nonSuccess===0,coreP95:metrics.p95Ms!==null&&metrics.p95Ms<=1000,coreP99:metrics.p99Ms!==null&&metrics.p99Ms<=3000,complete:input.completed&&input.sourceStayedPinned};
  result.pdf={status:Object.values(gates).every(Boolean)?'PASSED':'FAILED',gates,measurements:{core:metrics,concurrentWindowMs:Math.max(0,overlapEnd-overlapStart)},observations:rows,coreObservations:core};
 }
 result.status=input.selected.length&&input.selected.every(name=>result[name].status==='PASSED')?'COMPANION_TARGETS_MET':'FAILED';
 return result;
}
