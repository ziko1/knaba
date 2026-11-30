import {z} from 'zod';
import type {Request} from 'express';
import {assert,DomainError} from '../../packages/domain/core.ts';
import {assertValidationInputBudget} from '../../packages/validation/input-budget.ts';
import {commandHash} from './engine.ts';
import {AuthService,RateLimiter,authorizeFederatedSession,hashToken,sql} from './auth.ts';

const requestSchema=z.object({command:z.string().min(1).max(100),command_body:z.string().min(2).max(256000),action:z.enum(['CHECK','CANCEL'])}).strict();
const envelopeSchema=z.object({command:z.string().min(1).max(100).optional(),input:z.unknown().default({}),expected_version:z.number().int().positive().optional(),idempotency_key:z.string().min(8).max(200)}).strict();
export interface CommandRecoveryReceipt {state:'APPLIED'|'CANCELLED'|'ABSENT';command:string;idempotency_key:string;input_hash:string;request_sha256:string}

/** A receipt proves a command commit, never delivery or current visibility of its result. */
export class CommandReconciliationService{
 private limiter=new RateLimiter(20,60000);
 constructor(private auth:AuthService){}
 async reconcile(req:Request,body:unknown):Promise<CommandRecoveryReceipt>{
  const a=await this.auth.mutation(req);assert(!a.device&&!a.guest,'ACCESS_DENIED');
  this.limiter.check(hashToken(`${a.actor.companyId}:${a.actor.userId}`));
  assertValidationInputBudget(body);const request=requestSchema.parse(body);assert(Buffer.byteLength(request.command_body,'utf8')<=256000,'VALIDATION_ERROR');
  let raw:unknown;try{raw=JSON.parse(request.command_body);}catch{throw new DomainError('VALIDATION_ERROR');}
  assertValidationInputBudget(raw);const envelope=envelopeSchema.parse(raw);
  assert(!envelope.command||envelope.command===request.command,'VALIDATION_ERROR');
  const def=this.auth.engine.registry[request.command];assert(def,'NOT_FOUND_SAFE');
  const normalized=def.schema.parse(envelope.input??{}),inputHash=commandHash(request.command,normalized,envelope.expected_version),requestHash=hashToken(request.command_body);
  return this.auth.db.transaction(a.actor.companyId,a.actor.userId,async tx=>{
   assert(this.auth.engine.actorIn,'MISSING_CONFIGURATION');await this.auth.engine.actorIn(tx,a.actor.userId);
   const session=(await sql(tx,'SELECT user_id,company_id,site_issuer,site_subject,site_session_hash,site_scope_hash FROM auth_sessions WHERE token_hash=$1 AND company_id=$2 AND user_id=$3 AND revoked_at IS NULL AND expires_at>now()',[hashToken(a.token),a.actor.companyId,a.actor.userId])).rows[0];assert(session,'NEEDS_REAUTH');
   await authorizeFederatedSession(tx as Required<Pick<typeof tx,'query'>>,this.auth.siteIdentityClient,session,hashToken(a.token));
   const args=[a.actor.companyId,a.actor.userId,envelope.idempotency_key];
   const saved=(await sql(tx,'SELECT command,input_hash FROM command_receipts WHERE company_id=$1 AND actor_id=$2 AND idempotency_key=$3',args)).rows[0];
   const cancelled=(await sql(tx,'SELECT command,input_hash FROM command_cancellations WHERE company_id=$1 AND actor_id=$2 AND idempotency_key=$3',args)).rows[0];
   assert(!(saved&&cancelled),'INVALID_STATE',{reason:'COMMAND_RECOVERY_INVARIANT'});
   const receipt=saved??cancelled;
   if(receipt)assert(receipt.command===request.command&&receipt.input_hash===inputHash,'IDEMPOTENCY_CONFLICT',{reason:'IDEMPOTENCY_KEY_REUSED'});
   let state:CommandRecoveryReceipt['state']=saved?'APPLIED':cancelled?'CANCELLED':'ABSENT';
   if(!receipt&&request.action==='CANCEL'){
    const count=(await sql(tx,'SELECT count(*)::int AS count FROM command_cancellations WHERE company_id=$1 AND actor_id=$2',args.slice(0,2))).rows[0];
    assert(Number(count?.count)<10000,'RATE_LIMITED',{reason:'COMMAND_CANCELLATION_STORAGE_LIMIT'});
    await sql(tx,'INSERT INTO command_cancellations(company_id,actor_id,idempotency_key,command,input_hash) VALUES($1,$2,$3,$4,$5)',[...args,request.command,inputHash]);
    await sql(tx,"INSERT INTO audit_log(company_id,actor_id,action,detail) VALUES($1,$2,'COMMAND_CANCELLED',$3)",[a.actor.companyId,a.actor.userId,JSON.stringify({command:request.command,inputHash,keyHash:hashToken(envelope.idempotency_key)})]);
    state='CANCELLED';
   }
   return {state,command:request.command,idempotency_key:envelope.idempotency_key,input_hash:inputHash,request_sha256:requestHash};
  },15000);
 }
}
