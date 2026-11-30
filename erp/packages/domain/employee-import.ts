import {z} from 'zod';
import {assert,id,type CommandContext,type CommandRegistry,type Entity,type Transaction} from './core.ts';

export const employeeImportSchema=z.object({name:z.string().trim().min(1).max(200),email:z.string().email().max(200).transform(v=>v.toLowerCase()),siteIds:z.array(id).max(100).default([]),skills:z.array(id).max(30).default([])}).strict();
/** Creates a pending profile; only invitation possession activates its bounded identity. */
export function createEmployeeImportCommands(identity:CommandRegistry):CommandRegistry{
 return {'employee.import':{permission:'identity.manage',highRisk:true,schema:employeeImportSchema,handler:async(c:CommandContext,i)=>{
  assert(c.actor.permissions.includes('identity.manage'),'ACCESS_DENIED');
  assert(c.actor.permissions.includes('scope.company')||i.siteIds.length>0,'ACCESS_DENIED');
  assert(!(await c.tx.list('employee')).some(e=>e.data.email?.toLowerCase()===i.email),'DUPLICATE_EFFECT');
  assert(!(await c.tx.list('user_invitation')).some(e=>e.data.email===i.email&&e.data.status==='PENDING'),'DUPLICATE_EFFECT');
  for(const siteId of i.siteIds){c.requireSite(siteId);const site=await c.tx.get('site',siteId);assert(site.companyId===c.actor.companyId&&site.data.active===true,'NOT_FOUND_SAFE');}
  const definition=identity['user.invite']!;
  const issued=await definition.handler(c,definition.schema.parse({email:i.email,name:i.name,roles:['EMPLOYEE'],permissions:[],siteIds:i.siteIds,warehouseIds:[]}));
  const profile=await c.tx.add('employee',{...i,userId:null,active:false,onboardingState:'AWAITING_INVITATION',invitationId:issued.id,absences:[],createdBy:c.actor.userId});
  const invitation=await c.tx.get('user_invitation',issued.id);
  await c.tx.save(invitation,{...invitation.data,importedEmployeeId:profile.id},invitation.version);
  await c.tx.event('employee.imported',{employeeId:profile.id,invitationId:issued.id,state:'AWAITING_INVITATION'});
  return {id:profile.id,kind:'employee',state:'AWAITING_INVITATION',invitation:issued};
 }},'employee.invitation.renew':{permission:'identity.manage',highRisk:true,schema:z.object({employeeId:id,reason:z.string().trim().min(3).max(2000)}).strict(),handler:async(c,i)=>{
  const profile=await c.tx.get('employee',i.employeeId);
  assert(profile.companyId===c.actor.companyId&&profile.data.onboardingState==='AWAITING_INVITATION'&&profile.data.active===false&&!profile.data.userId,'INVALID_STATE');
  assert(c.actor.permissions.includes('scope.company')||profile.data.siteIds.length>0,'ACCESS_DENIED');
  for(const siteId of profile.data.siteIds){c.requireSite(siteId);const site=await c.tx.get('site',siteId);assert(site.data.active===true,'NOT_FOUND_SAFE');}
  const definition=identity['user.invite']!,issued=await definition.handler(c,definition.schema.parse({email:profile.data.email,name:profile.data.name,roles:['EMPLOYEE'],permissions:[],siteIds:profile.data.siteIds,warehouseIds:[]}));
  const invitation=await c.tx.get('user_invitation',issued.id);await c.tx.save(invitation,{...invitation.data,importedEmployeeId:profile.id},invitation.version);
  await c.tx.save(profile,{...profile.data,invitationId:issued.id,invitationRenewalReason:i.reason},c.expectedVersion??profile.version);
  await c.tx.event('employee.invitation_renewed',{employeeId:profile.id,invitationId:issued.id});return {employeeId:profile.id,invitation:issued};
 }}};
}

/** Must run inside the same transaction that consumes the explicit invitation. */
export async function completeImportedEmployeeActivation(tx:Transaction,invitation:Entity,user:Entity,now:string){
 if(!invitation.data.importedEmployeeId)return;
 const employee=await tx.get('employee',invitation.data.importedEmployeeId);
 assert(employee.companyId===user.companyId&&invitation.companyId===user.companyId&&employee.data.invitationId===invitation.id&&employee.data.onboardingState==='AWAITING_INVITATION'&&employee.data.active===false&&!employee.data.userId,'INVALID_STATE');
 assert(user.data.roles.length===1&&user.data.roles[0]==='EMPLOYEE'&&user.data.permissions.length===0,'ACCESS_DENIED');
 for(const siteId of user.data.siteIds){const site=await tx.get('site',siteId);assert(site.companyId===user.companyId&&site.data.active===true,'NOT_FOUND_SAFE');}
 await tx.save(employee,{...employee.data,userId:user.id,active:true,onboardingState:'ACTIVE',activatedAt:now},employee.version);
 await tx.event('employee.activated',{employeeId:employee.id,userId:user.id,invitationId:invitation.id});
}
