import {beforeEach,afterEach,describe,it,expect,vi} from 'vitest';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {handleApi} from '../worker/api';
import type {D1Database,D1Statement,D1Result,WorkerEnv} from '../worker/types';

class SqliteD1 implements D1Database{
  sql=new DatabaseSync(':memory:');beforeBatch:(()=>void)|undefined;
  constructor(){this.sql.exec('PRAGMA foreign_keys=ON');for(const path of readdirSync('drizzle').filter(file=>file.endsWith('.sql')).sort())this.sql.exec(readFileSync('drizzle/'+path,'utf8'));}
  prepare(query:string):D1Statement{let values:unknown[]=[];const sql=this.sql;return {
    bind(...args:unknown[]){values=args;return this;},
    async first<T>(column?:string){const row=sql.prepare(query).get(...values as never[]) as Record<string,unknown>|undefined;return row?(column?row[column]:row) as T:null;},
    async all<T>(){return {success:true,results:sql.prepare(query).all(...values as never[]) as T[]};},
    async run(){const value=sql.prepare(query).run(...values as never[]);return {success:true,meta:{changes:Number(value.changes)}};},
  };}
  async batch<T>(statements:D1Statement[]):Promise<D1Result<T>[]>{const hook=this.beforeBatch;this.beforeBatch=undefined;hook?.();this.sql.exec('BEGIN');try{const out=[];for(const statement of statements)out.push(await statement.run());this.sql.exec('COMMIT');return out as D1Result<T>[];}catch(error){this.sql.exec('ROLLBACK');throw error;}}
}
const origin='https://knaba.example.test';
const owner={'oai-authenticated-user-id':'owner-synthetic','oai-authenticated-user-email':'owner@example.test'};
const headers={'Origin':origin,'Content-Type':'application/json','X-KnaBa-Request':'portal-v1'};
let db:SqliteD1,env:WorkerEnv;
beforeEach(()=>{db=new SqliteD1();env={DB:db,OWNER_EMAIL:'owner@example.test'};});
afterEach(()=>{vi.useRealTimers();db.sql.close();});
const call=(path:string,method='GET',data?:unknown,identity:Record<string,string>={})=>handleApi(new Request(origin+path,{method,headers:{...headers,...identity},body:data===undefined?undefined:JSON.stringify(data)}),env);
const credential=(ticket:{token:string})=>({'X-KnaBa-Conversation':ticket.token});
async function start(){const response=await call('/api/assistant/conversations','POST',{locale:'uk',privacyAccepted:true,website:''});expect(response.status,await response.clone().text()).toBe(201);return response.json() as Promise<{id:string;token:string;expiresAt:string}>;}
async function ok(response:Promise<Response>){const result=await response;expect(result.status,await result.clone().text()).toBe(200);return result.json();}
const facts=()=>({service:'baureinigung',objectType:'Baustelle',postcode:'10115',area:'100',frequency:'Einmalig',name:'Synthetic visitor',email:'visitor@example.test',phone:'',address:'Synthetic address'});
const ownerPath=(id:string,action:string)=>`/api/assistant/owner/conversations/${id}/${action}`;
const guestPath=(id:string,action='')=>`/api/assistant/conversations/${id}${action?'/'+action:''}`;
async function propose(ticket:{id:string},version=0,change={}){return (await ok(call(ownerPath(ticket.id,'erp-draft'),'POST',{version,idempotencyKey:crypto.randomUUID(),draft:{...facts(),...change}},owner))).erpTransfer;}
async function consent(ticket:{id:string;token:string},draft:any){return (await ok(call(guestPath(ticket.id,'erp-consent'),'POST',{version:draft.version,hash:draft.hash,decision:'approved'},credential(ticket)))).erpTransfer;}
async function queue(ticket:{id:string},draft:any){return (await ok(call(ownerPath(ticket.id,'erp-queue'),'POST',{version:draft.version,hash:draft.hash,idempotencyKey:crypto.randomUUID()},owner))).erpTransfer;}

describe('expiring and revocable public conversation capabilities',()=>{
  it('issues seven-day access and fails closed on every expired guest path while retaining owner history',async()=>{
    const ticket=await start(),row=db.sql.prepare('SELECT * FROM assistant_conversations WHERE id=?').get(ticket.id)!;
    expect(Date.parse(ticket.expiresAt)-Date.parse(String(row.created_at))).toBe(7*86400000);
    db.sql.prepare("UPDATE assistant_conversations SET capability_expires_at='2000-01-01T00:00:00.000Z' WHERE id=?").run(ticket.id);
    for(const [suffix,method,body] of [['','GET',undefined],['messages','POST',{content:'no write',idempotencyKey:crypto.randomUUID()}],['handoff','POST',{name:'x',email:'',phone:''}],[`offers/${crypto.randomUUID()}/decision`,'POST',{decision:'accepted'}]] as const){
      expect((await call(guestPath(ticket.id,suffix),method,body,credential(ticket))).status).toBe(404);
    }
    expect((await call(ownerPath(ticket.id,''),'GET',undefined,owner)).status).toBe(200);
    expect(db.sql.prepare('SELECT count(*) AS n FROM assistant_messages').get()!.n).toBe(0);
  });
  it('rotates with a stable retry only when both secrets are known; revocation blocks recovery',async()=>{
    const ticket=await start(),nextToken='b'.repeat(64),idempotencyKey=crypto.randomUUID();
    await ok(call(guestPath(ticket.id,'rotate'),'POST',{nextToken,idempotencyKey},credential(ticket)));
    await ok(call(guestPath(ticket.id,'rotate'),'POST',{nextToken,idempotencyKey},credential(ticket)));
    expect((await call(guestPath(ticket.id),'GET',undefined,credential(ticket))).status).toBe(404);
    expect((await call(guestPath(ticket.id,'rotate'),'POST',{nextToken:'c'.repeat(64),idempotencyKey},credential(ticket))).status).toBe(404);
    const replacement={...ticket,token:nextToken};
    expect((await ok(call(guestPath(ticket.id),'GET',undefined,credential(replacement)))).conversation.expiresAt).toBe(ticket.expiresAt);
    await ok(call(ownerPath(ticket.id,'revoke'),'POST',{confirm:true},owner));
    expect((await call(guestPath(ticket.id),'GET',undefined,credential(replacement))).status).toBe(404);
    expect((await call(guestPath(ticket.id,'rotate'),'POST',{nextToken,idempotencyKey},credential(ticket))).status).toBe(404);
    expect((await call(ownerPath(ticket.id,''),'GET',undefined,owner)).status).toBe(200);
  });
  it('rolls back the entire guest write when access is revoked before the transaction',async()=>{
    const ticket=await start();
    db.beforeBatch=()=>db.sql.prepare("UPDATE assistant_conversations SET capability_revoked_at='2026-01-01T00:00:00.000Z' WHERE id=?").run(ticket.id);
    expect((await call(guestPath(ticket.id,'messages'),'POST',{content:'Please speak to human',idempotencyKey:crypto.randomUUID()},credential(ticket))).status).toBe(404);
    for(const table of ['assistant_messages','assistant_notifications','assistant_transaction_guards'])expect(db.sql.prepare(`SELECT count(*) AS n FROM ${table}`).get()!.n).toBe(0);
  });
  it('rechecks the owner at the mutation boundary and after private reads',async()=>{
    const ticket=await start();let authorized=true;env.VERIFY_ASSISTANT_OWNER=()=>authorized;
    env.ASSISTANT_OWNER_BATCH=async()=>{authorized=false;return null;};
    expect((await call(ownerPath(ticket.id,'messages'),'POST',{content:'Must not commit',idempotencyKey:crypto.randomUUID()},owner)).status).toBe(403);
    expect(db.sql.prepare('SELECT count(*) AS n FROM assistant_messages').get()!.n).toBe(0);
    expect((await call(ownerPath(ticket.id,''),'GET',undefined,owner)).status).toBe(403);
  });
  it('does not reopen old migrated capabilities lacking an explicit expiry',async()=>{
    const id=crypto.randomUUID();db.sql.prepare("INSERT INTO assistant_conversations(id,token_hash,locale,status,privacy_version,created_at,updated_at) VALUES (?,'old-hash','de','human','2026-10-28','2026-10-01T00:00:00.000Z','2026-10-01T00:00:00.000Z')").run(id);
    expect(db.sql.prepare('SELECT capability_expires_at FROM assistant_conversations WHERE id=?').get(id)!.capability_expires_at).toBe('1970-01-01T00:00:00.000Z');
  });
});

describe('complete owner inbox snapshot pagination',()=>{
  it('pages every original row exactly once despite equal timestamps, new handoffs and changed activity',async()=>{
    const ids:string[]=[];
    const put=db.sql.prepare("INSERT INTO assistant_conversations(id,token_hash,locale,status,privacy_version,created_at,updated_at) VALUES (?,'hash','de','human','2026-10-28',?,?)");
    for(let index=0;index<205;index++){const id=crypto.randomUUID(),date=new Date(1700000000000+Math.floor(index/2)*1000).toISOString();put.run(id,date,date);ids.push(id);}
    const first=await ok(call('/api/assistant/owner/conversations','GET',undefined,owner));expect(first.conversations).toHaveLength(100);expect(first.order).toBe('created_desc');
    db.sql.exec("UPDATE assistant_conversations SET updated_at='2030-01-01T00:00:00.000Z',created_at='2001-01-01T00:00:00.000Z'");
    const newcomer=crypto.randomUUID();put.run(newcomer,'1990-01-01T00:00:00.000Z','2030-01-01T00:00:00.000Z');
    const second=await ok(call('/api/assistant/owner/conversations?cursor='+first.nextCursor,'GET',undefined,owner));
    const third=await ok(call('/api/assistant/owner/conversations?cursor='+second.nextCursor,'GET',undefined,owner));
    const seen=[...first.conversations,...second.conversations,...third.conversations].map(row=>row.id);
    expect(new Set(seen).size).toBe(205);expect(seen.sort()).toEqual(ids.sort());expect(seen).not.toContain(newcomer);expect(third.nextCursor).toBeNull();
    expect((await call('/api/assistant/owner/conversations?cursor='+first.nextCursor.slice(0,-1)+'X','GET',undefined,owner)).status).toBe(422);
    expect((await call('/api/assistant/owner/conversations?cursor='+first.nextCursor,'GET',undefined,{...owner,'oai-authenticated-user-id':'different-owner'})).status).toBe(422);
    expect((await call('/api/assistant/owner/conversations?cursor='+first.nextCursor)).status).toBe(403);
  });
});

describe('reviewed visitor-consented assistant lead transfer',()=>{
  it('requires both guest consent to exact facts and owner queue action; retries have one effect',async()=>{
    const ticket=await start();await ok(call(guestPath(ticket.id,'messages'),'POST',{content:'Private transcript that must stay in chat',idempotencyKey:crypto.randomUUID()},credential(ticket)));
    const draft=await propose(ticket);
    expect((await call(ownerPath(ticket.id,'erp-queue'),'POST',{version:draft.version,hash:draft.hash,idempotencyKey:crypto.randomUUID()},owner)).status).toBe(409);
    expect((await call(guestPath(ticket.id,'erp-consent'),'POST',{version:draft.version,hash:'0'.repeat(64),decision:'approved'},credential(ticket))).status).toBe(409);
    const accepted=await consent(ticket,draft),queued=await queue(ticket,accepted);
    expect(queued.delivery.status).toBe('PENDING');expect(queued.draft).toEqual(facts());
    const again=await queue(ticket,accepted);expect(again.requestId).toBe(queued.requestId);
    for(const table of ['cleaning_requests','site_erp_outbox'])expect(db.sql.prepare(`SELECT count(*) AS n FROM ${table}`).get()!.n).toBe(1);
    const request=db.sql.prepare('SELECT * FROM cleaning_requests').get()!;expect(request.message).toBe('');expect(JSON.stringify(request)).not.toContain('Private transcript');
    const outbox=db.sql.prepare('SELECT * FROM site_erp_outbox').get()!;expect(outbox.locale).toBe('UK');expect(outbox.request_id).toBe(queued.requestId);expect(JSON.stringify(outbox)).not.toContain('Private transcript');
  });
  it('an edited draft invalidates prior consent and rejects a stolen conversation or guest owner action',async()=>{
    const ticket=await start(),other=await start(),draft=await propose(ticket),accepted=await consent(ticket,draft);
    const revised=await propose(ticket,accepted.version,{area:'200'});expect(revised.state).toBe('DRAFT');expect(revised.hash).not.toBe(draft.hash);
    expect((await call(ownerPath(ticket.id,'erp-queue'),'POST',{version:accepted.version,hash:accepted.hash,idempotencyKey:crypto.randomUUID()},owner)).status).toBe(409);
    expect((await call(guestPath(ticket.id,'erp-consent'),'POST',{version:revised.version,hash:revised.hash,decision:'approved'},credential(other))).status).toBe(404);
    expect((await call(ownerPath(ticket.id,'erp-draft'),'POST',{version:0,idempotencyKey:crypto.randomUUID(),draft:facts()},credential(ticket))).status).toBe(403);
    expect(db.sql.prepare('SELECT count(*) AS n FROM site_erp_outbox').get()!.n).toBe(0);
  });
  it('withdrawal blocks unsent transfer and retains a previously confirmed delivery receipt',async()=>{
    for(const delivered of [false,true]){
      const ticket=await start(),queued=await queue(ticket,await consent(ticket,await propose(ticket)));
      if(delivered)db.sql.prepare("UPDATE site_erp_outbox SET status='APPLIED',erp_effect_id='confirmed-effect' WHERE request_id=?").run(queued.requestId);
      const cancelled=(await ok(call(guestPath(ticket.id,'erp-cancel'),'POST',{version:queued.version,hash:queued.hash},credential(ticket)))).erpTransfer;
      expect(cancelled.state).toBe('CANCELLED');expect(cancelled.delivery.status).toBe(delivered?'APPLIED':'BLOCKED');
      if(delivered)expect(cancelled.delivery.effectId).toBe('confirmed-effect');
    }
  });
  it('a revocation before queue commit leaves no request, outbox or queue audit',async()=>{
    const ticket=await start(),accepted=await consent(ticket,await propose(ticket));
    db.beforeBatch=()=>db.sql.prepare("UPDATE assistant_conversations SET capability_revoked_at='2026-01-01T00:00:00.000Z' WHERE id=?").run(ticket.id);
    expect((await call(ownerPath(ticket.id,'erp-queue'),'POST',{version:accepted.version,hash:accepted.hash,idempotencyKey:crypto.randomUUID()},owner)).status).toBe(409);
    for(const table of ['cleaning_requests','site_erp_outbox','assistant_transaction_guards'])expect(db.sql.prepare(`SELECT count(*) AS n FROM ${table}`).get()!.n).toBe(0);
    expect(db.sql.prepare("SELECT count(*) AS n FROM portal_audit WHERE action='assistant.erp_queued'").get()!.n).toBe(0);
  });
});
