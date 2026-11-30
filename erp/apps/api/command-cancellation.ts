import {assert,DomainError} from '../../packages/domain/core.ts';
import type {Actor} from '../../packages/domain/core.ts';
import type {SqlTransaction} from './auth.ts';

/** Must run under the same company lock and transaction as every command effect. */
export async function assertCommandNotCancelled(tx:SqlTransaction,actor:Pick<Actor,'companyId'|'userId'>,name:string,key:string,inputHash:string){
 assert(tx.query,'MISSING_CONFIGURATION');
 const row=(await tx.query('SELECT command,input_hash FROM command_cancellations WHERE company_id=$1 AND actor_id=$2 AND idempotency_key=$3',[actor.companyId,actor.userId,key])).rows[0];
 if(!row)return;
 assert(row.command===name&&row.input_hash===inputHash,'IDEMPOTENCY_CONFLICT',{reason:'IDEMPOTENCY_KEY_REUSED'});
 throw new DomainError('INVALID_STATE',{reason:'COMMAND_CANCELLED'});
}
