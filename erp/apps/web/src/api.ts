export interface Entity {id:string;kind:string;version:number;createdAt:string;updatedAt:string;data:Record<string,any>}
export interface Actor {userId:string;companyId:string;roles:string[];permissions:string[];siteIds:string[];customerIds:string[];warehouseIds:string[]}
export interface Session {actor:Actor;user:Record<string,any>;mode:string;csrfToken?:string}
export interface Schema {type?:string;properties?:Record<string,Schema>;required?:string[];enum?:any[];items?:Schema;anyOf?:Schema[];oneOf?:Schema[];default?:any;description?:string;format?:string;minimum?:number;maximum?:number;minLength?:number;maxLength?:number;minItems?:number;maxItems?:number;nullable?:boolean}
export interface Command {name:string;permission:string;highRisk?:boolean;schema:Schema}
export class ApiError extends Error {constructor(public code:string,public status:number,public details:Record<string,any>={}){super(code)}}
let csrfToken:string|undefined,guestCsrfToken:string|undefined;
export function clearSession(){csrfToken=undefined;guestCsrfToken=undefined;}
export async function api<T=any>(path:string,options:RequestInit={}):Promise<T>{
 const guest=path.startsWith('/api/v1/public/'),proof=guest?guestCsrfToken:csrfToken;
 const response=await fetch(path,{credentials:'same-origin',...options,headers:{'Content-Type':'application/json',...(proof?{'X-CSRF-Token':proof}:{}),...options.headers}});
 const body=await response.json().catch(error=>{
  if(response.ok&&(error instanceof TypeError||(error instanceof DOMException&&error.name==='AbortError')))throw error;
  return {};
 });
 if(!response.ok){
  const code=[body?.code,body?.error?.code,body?.message].find(value=>typeof value==='string'&&value.length>0);
  throw new ApiError(code??'REQUEST_FAILED',response.status,body?.details||body?.error?.details||{});
 }
 if(body===null)throw new Error('INVALID_RESPONSE');
 if(typeof body.csrfToken==='string'&&body.csrfToken){if(guest)guestCsrfToken=body.csrfToken;else csrfToken=body.csrfToken;}
 return body as T;
}
export const entitiesPage=async(kind:string,cursor?:string,options:RequestInit={})=>api<{items:Entity[];has_more?:boolean;next_cursor?:string|null}>(`/api/v1/entities/${encodeURIComponent(kind)}?limit=100${cursor?'&cursor='+encodeURIComponent(cursor):''}`,options);
export const entities=async(kind:string,options:RequestInit={})=>{const rows:Entity[]=[],seen=new Set<string>();let cursor:string|undefined;for(let page=0;page<200;page++){const result=await entitiesPage(kind,cursor,options);rows.push(...result.items);if(!result.has_more)return rows;const next=result.next_cursor;if(!next||seen.has(next))throw new ApiError('INVALID_STATE',409);seen.add(next);cursor=next;}throw new ApiError('RATE_LIMITED',429);};
export async function command(name:string,input:any,expectedVersion?:number,idempotencyKey:string=crypto.randomUUID()){return api(`/api/v1/commands/${encodeURIComponent(name)}`,{method:'POST',body:JSON.stringify({input,expected_version:expectedVersion,idempotency_key:idempotencyKey})})}
export async function catalog(options:RequestInit={}):Promise<Command[]>{const result:any=await api('/api/v1/commands',options);const rows=Array.isArray(result)?result:result.items||result.commands||[];return Array.isArray(rows)?rows:Object.entries(rows).map(([name,data]:any)=>({name,...data}));}
