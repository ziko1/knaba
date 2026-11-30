import {z} from 'zod';
import {operationsCommands} from '../domain/operations.ts';
import {commerceCommands} from '../domain/commerce.ts';
import {resourcesCommands} from '../domain/resources.ts';
import {employeeImportSchema} from '../domain/employee-import.ts';
import {assertValidationInputBudget} from '../validation/input-budget.ts';
import {parseImportTable,type LocationImportError} from './locations.ts';

export const importTypes=['EMPLOYEE','SITE','SERVICE','MATERIAL','PAYROLL'] as const;
export type ImportType=typeof importTypes[number];
export const batchRowSchema=z.object({externalKey:z.string().trim().min(1).max(100),input:z.record(z.unknown())}).strict();
export const batchInputSchema=z.object({schemaVersion:z.literal(1),type:z.enum(importTypes),source:z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/),rows:z.array(batchRowSchema).min(1).max(250)}).strict();
export const importDefinitions={
 EMPLOYEE:{command:'employee.import',permission:'identity.manage',kind:'employee',schema:employeeImportSchema,required:['name','email'],json:['siteIds','skills'],numbers:[],booleans:[]},
 SITE:{command:'site.create',permission:'site.create',kind:'site',schema:operationsCommands['site.create']!.schema,required:['code','name','address'],json:['managerIds'],numbers:[],booleans:[]},
 SERVICE:{command:'service.create',permission:'commerce.manage',kind:'service',schema:commerceCommands['service.create']!.schema,required:['name','description','unit','model'],json:['included','excluded','questions','requiredSkills'],numbers:[],booleans:['active','requiresVisit']},
 MATERIAL:{command:'material.create',permission:'inventory.manage',kind:'material',schema:resourcesCommands['material.create']!.schema,required:['sku','name','baseUnit'],json:['barcodes','names','synonyms','conversions','supplierIds','approvedAnalogIds'],numbers:['packagingBase','minimumBase','targetBase','leadDays'],booleans:[]},
 PAYROLL:{command:'payroll.import',permission:'finance.accountant',kind:'payroll_calculation',schema:resourcesCommands['payroll.import']!.schema,required:['timesheetId','documentMediaId','netCents','grossCents','providerReference','verificationReference','reason'],json:[],numbers:['netCents','grossCents'],booleans:[]}
} as const;

export function parseBatchImport(bytes:Uint8Array,mimeType:string,type:ImportType){
 const parsed=parseImportTable(bytes,mimeType),errors:LocationImportError[]=[...parsed.errors],rows:{externalKey:string;input:Record<string,unknown>}[]=[],sourceRows:number[]=[];
 if(errors.length)return {rows,errors,sourceRows};
 const definition=importDefinitions[type];
 if(!definition)return {rows,sourceRows,errors:[{code:'IMPORT_TYPE',message:'Select a supported import type.'}]};
 const schema=definition.schema as z.ZodObject<any>,headers=parsed.table[0]?.cells.map(v=>String(v).trim())??[];
 const allowed=new Set(['externalKey',...Object.keys(schema.shape)]);
 for(const key of ['externalKey',...definition.required])if(!headers.includes(key))errors.push({code:'HEADER_REQUIRED',column:key,message:'A required column is missing.'});
 const seen=new Set<string>();
 for(const key of headers){if(!allowed.has(key))errors.push({code:'HEADER_UNKNOWN',column:key,message:'This column is not supported for this import type.'});if(seen.has(key))errors.push({code:'HEADER_DUPLICATE',column:key,message:'Each column must occur once.'});seen.add(key);}
 if(parsed.table.length>251)errors.push({code:'FILE_ROWS',message:'At most 250 data rows are allowed per batch.'});
 if(errors.length)return {rows,errors,sourceRows};
 const keys=new Set<string>();
 for(const entry of parsed.table.slice(1)){
  const before=errors.length,input:Record<string,unknown>={};let externalKey='';
  if(entry.cells.length>headers.length){errors.push({row:entry.row,code:'ROW_COLUMNS',message:'This row has more values than its header.'});continue;}
  for(const [index,key]of headers.entries()){
   const value=entry.cells[index]??'',raw=String(value).trim();if(!raw)continue;
   try{
    if(key==='externalKey')externalKey=raw;
    else if((definition.json as readonly string[]).includes(key)){input[key]=JSON.parse(raw);assertValidationInputBudget(input[key]);}
    else if((definition.numbers as readonly string[]).includes(key)){if(!/^[+-]?\d+$/.test(raw)||!Number.isSafeInteger(Number(raw)))throw new Error();input[key]=Number(raw);}
    else if((definition.booleans as readonly string[]).includes(key)){if(!['true','false'].includes(raw))throw new Error();input[key]=raw==='true';}
    else{if(typeof value==='boolean')throw new Error();input[key]=String(value);}
   }catch{errors.push({row:entry.row,column:key,code:'CELL_INVALID',message:'Use the declared JSON, integer, boolean or text format.'});}
  }
  if(keys.has(externalKey))errors.push({row:entry.row,column:'externalKey',code:'EXTERNAL_KEY_DUPLICATE',message:'The external key occurs more than once in this file.'});keys.add(externalKey);
  const record=batchRowSchema.safeParse({externalKey,input}),normalized=schema.safeParse(input);
  for(const result of [record,normalized])if(!result.success)for(const issue of result.error.issues.slice(0,20))errors.push({row:entry.row,column:issue.path.join('.'),code:'ROW_VALIDATION',message:issue.message});
  if(errors.length===before&&record.success&&normalized.success){rows.push({externalKey:record.data.externalKey,input:normalized.data});sourceRows.push(entry.row);}
 }
 if(parsed.table.length<2)errors.push({code:'FILE_EMPTY',message:'Supply at least one data row.'});
 try{assertValidationInputBudget({rows});}catch{errors.push({code:'FILE_COMPLEXITY',message:'Split this file into smaller batches; its combined nested data exceeds the validation budget.'});}
 return {rows,errors,sourceRows};
}
