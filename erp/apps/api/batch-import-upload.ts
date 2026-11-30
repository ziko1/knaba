import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {assert,type Actor} from '../../packages/domain/core.ts';
import {importDefinitions,importTypes,parseBatchImport} from '../../packages/imports/batch.ts';
import type {EngineLike} from './auth.ts';
const upload=z.object({schemaVersion:z.literal(1),type:z.enum(importTypes),source:z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/),fileName:z.string().min(1).max(200),mimeType:z.enum(['text/csv','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']),base64:z.string().min(1).max(7*1024*1024)}).strict();
export async function previewBatchUpload(engine:EngineLike,actor:Actor,body:unknown){
 const i=upload.parse(body);assert(actor.permissions.includes(importDefinitions[i.type].permission),'ACCESS_DENIED');
 assert(/^[A-Za-z0-9+/]+={0,2}$/.test(i.base64),'VALIDATION_ERROR');const bytes=Buffer.from(i.base64,'base64');assert(bytes.length>0&&bytes.length<=5*1024*1024,'VALIDATION_ERROR',{reason:'IMPORT_MAX_5_MIB'});
 const parsed=parseBatchImport(bytes,i.mimeType,i.type);
 if(parsed.errors.length)return {...parsed,preview:null};
 const preview=await engine.execute(actor,'import.batch.preview',{input:{schemaVersion:1,type:i.type,source:i.source,rows:parsed.rows},idempotency_key:'batch-preview:'+randomUUID()});
 return {...parsed,preview};
}
