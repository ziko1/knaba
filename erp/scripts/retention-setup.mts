import {createHash} from 'node:crypto';
import {constants} from 'node:fs';
import {open} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {z} from 'zod';
import {AuthService,hashToken} from '../apps/api/auth.ts';
import {Database} from '../apps/api/database.ts';
import {Engine} from '../apps/api/engine.ts';
import {runRequestAuthority,verifyResponseAuthority} from '../apps/api/request-authority.ts';
import {parsePublicOrigin,requireCompanyId} from '../apps/runtime-config.mjs';
import {assert,DomainError} from '../packages/domain/core.ts';
import {activateInvitation,identityCommands} from '../packages/domain/identity.ts';
import {assertProductionRetentionMatrix,PRODUCTION_RETENTION_CATEGORIES as categories} from '../packages/domain/production-readiness.ts';

const text=z.string().trim().min(1).max(2000);
const days=z.number().int().min(0).max(36500);
const category=z.enum(categories);
const digest=z.string().regex(/^[a-f0-9]{64}$/);
const credentials=z.object({email:z.string().email(),password:z.string().min(1).max(128),otp:z.string().regex(/^\d{6}$/)}).strict();
const caller={companyId:z.string().min(1),operationId:z.string().uuid(),credentials};
const legal={evidenceSha256:digest};
const policy={category,retentionDays:days};
const bounds=z.object({minDays:days,maxDays:days}).strict().refine(b=>b.minDays<=b.maxDays);
const profileList=z.array(z.object({category,bounds}).strict()).length(categories.length);
const draftList=z.array(z.object(policy).strict()).length(categories.length);
const approvalList=z.array(z.object({...policy,policyId:text,previewHash:digest}).strict()).length(categories.length);
const action=z.discriminatedUnion('action',[
  z.object({action:z.literal('invite-owner'),...caller,email:z.string().email(),name:text}).strict(),
  z.object({action:z.literal('activate-owner'),companyId:z.string(),invitation:z.object({
    token:z.string().min(30).max(100),password:z.string().min(12).max(128),totpSecret:z.string().regex(/^[A-Z2-7]{16,100}$/),otp:z.string().regex(/^\d{6}$/)
  }).strict()}).strict(),
  z.object({action:z.literal('record-review'),...caller,...legal,reviewer:text,evidenceReference:text.min(8),approvedAt:z.string().datetime(),expiresAt:z.string().datetime(),profiles:profileList}).strict(),
  z.object({action:z.literal('draft'),...caller,...legal,legalApprovalId:text,reason:text,policies:draftList}).strict(),
  z.object({action:z.literal('approve'),...caller,...legal,legalApprovalId:text,reason:text,policies:approvalList}).strict()
]);
function allCategories(items:{category:string}[]) {
  assert(new Set(items.map(item=>item.category)).size===categories.length,'VALIDATION_ERROR',{reason:'SEVEN_DISTINCT_CATEGORIES_REQUIRED'});
}
type Config={companyId:string;publicOrigin:string;encryptionKey:string};
export async function inspect(db:Database,companyId:string) {
  return db.transaction(companyId,'OFFLINE_RETENTION_PREFLIGHT',async tx=>{
    const company=await tx.get('company',companyId);
    assert(company.data.operatingMode==='PRODUCTION'&&company.data.synthetic===false&&company.data.active===true,'MISSING_CONFIGURATION');
    assert((await tx.list('user')).some(u=>u.data.active===true&&u.data.roles?.includes('OWNER')),'MISSING_CONFIGURATION');
    try{return await assertProductionRetentionMatrix(tx);}
    catch(e){if(e instanceof DomainError&&e.details.reason==='PRODUCTION_RETENTION_MATRIX_INCOMPLETE')return {status:'NEEDS_APPROVAL' as const,firstMissingCategory:e.details.category};throw e;}
  },10000,true);
}
export async function apply(db:Database,config:Config,input:unknown,evidenceSha256?:string) {
  const request=action.parse(input);
  assert(request.companyId===config.companyId,'ACCESS_DENIED');
  if('evidenceSha256' in request)assert(request.evidenceSha256===evidenceSha256,'VALIDATION_ERROR',{reason:'EVIDENCE_DIGEST_MISMATCH'});
  if('policies' in request)allCategories(request.policies);
  if('profiles' in request)allCategories(request.profiles);
  const state=await inspect(db,config.companyId);
  assert(state.status!=='APPROVED_CURRENT_MATRIX','INVALID_STATE',{reason:'RETENTION_SETUP_ALREADY_COMPLETE'});
  if(request.action==='activate-owner') {
    return db.transaction(config.companyId,'OFFLINE_OWNER_INVITATION_ACTIVATION',async tx=>{
      const invite=(await tx.list('user_invitation')).find(row=>row.data.tokenHash===hashToken(request.invitation.token));
      assert(invite&&invite.data.roles?.length===1&&invite.data.roles[0]==='OWNER','NOT_FOUND_SAFE');
      return activateInvitation(tx,config.companyId,request.invitation,new Date().toISOString(),config.encryptionKey);
    });
  }
  const engine=new Engine(db,'PRODUCTION');
  Object.assign(engine.registry,identityCommands);
  const auth=new AuthService(db,engine,{...config,appMode:'PRODUCTION'});
  const startedAt=new Date().toISOString();
  const {actor,session}=await auth.loginWithCredentials({...request.credentials,companyId:config.companyId},'local-retention');
  try {
    assert(actor.mfaVerified&&actor.roles.includes('OWNER'),'ACCESS_DENIED');
    return await runRequestAuthority(true,async close=>{
      try {
        auth.registerIssuedSession(actor.userId,session);
        const execute=(name:string,body:Record<string,unknown>,key:string)=>
          engine.execute({...actor,mfaVerifiedAt:startedAt},name,{input:body,idempotency_key:request.operationId+'-'+key});
        let result;
        if(request.action==='invite-owner') {
          result=await execute('user.invite',{email:request.email,name:request.name,roles:['OWNER']},'invite');
        } else if(request.action==='record-review') {
          const retentionProfiles=Object.fromEntries(request.profiles.map(p=>[p.category,p.bounds]));
          const review=await execute('legal_approval.record',{subject:'PRIVACY',reviewer:request.reviewer,evidenceReference:request.evidenceReference,
            approvedAt:request.approvedAt,expiresAt:request.expiresAt,scope:{retentionProfiles,retentionEvidenceSha256:evidenceSha256}},'review');
          result={legalApprovalId:review.id,evidenceSha256};
        } else {
          const review=await db.transaction(config.companyId,actor.userId,tx=>tx.get('legal_approval',request.legalApprovalId),10000,true);
          assert(review.data.scope?.retentionEvidenceSha256===evidenceSha256&&review.data.active===true&&review.data.synthetic!==true&&review.data.testOnly!==true,'NEEDS_APPROVAL');
          const receipts=[];
          for(const p of request.policies) {
            let row;
            if('policyId' in p) {
              const draft=await db.transaction(config.companyId,actor.userId,tx=>tx.get('retention_policy',p.policyId),10000,true);
              assert(draft.data.category===p.category&&draft.data.retentionDays===p.retentionDays&&draft.data.legalApprovalId===review.id&&draft.data.legalApprovalVersion===review.version,'VERSION_CONFLICT');
              row=await execute('retention.approve',{policyId:p.policyId,confirmedHash:p.previewHash,reason:request.reason},p.category);
            } else {
              row=await execute('retention.create',{category:p.category,retentionDays:p.retentionDays,legalApprovalId:review.id,reason:request.reason},p.category);
            }
            receipts.push({category:p.category,retentionDays:row.data.retentionDays,policyId:row.id,previewHash:row.data.previewHash});
          }
          result={legalApprovalId:review.id,evidenceSha256,policies:receipts};
        }
        await verifyResponseAuthority(result);
        return result;
      } finally {close();}
    });
  } finally {
    await db.query('UPDATE auth_sessions SET revoked_at=clock_timestamp() WHERE company_id=$1 AND token_hash=$2 AND revoked_at IS NULL',[config.companyId,hashToken(session.token)]);
  }
}
async function privateBytes(path:string,max:number) {
  const f=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try {
    const s=await f.stat();
    assert(s.isFile()&&(s.mode&0o077)===0&&s.size>0&&s.size<=max,'VALIDATION_ERROR',{reason:'PRIVATE_BOUNDED_FILE_REQUIRED'});
    const bytes=Buffer.alloc(s.size+1);
    let offset=0;
    while(offset<bytes.length){const {bytesRead}=await f.read(bytes,offset,bytes.length-offset,null);if(!bytesRead)break;offset+=bytesRead;}
    assert(offset===s.size,'VALIDATION_ERROR',{reason:'INPUT_CHANGED'});
    return bytes.subarray(0,offset);
  } finally {await f.close();}
}
async function main(){
  const [cmd,inputPath,outputPath,evidencePath,...extra]=process.argv.slice(2);
  assert(process.env.APP_MODE==='PRODUCTION'&&extra.length===0,'VALIDATION_ERROR');
  const companyId=requireCompanyId('PRODUCTION',process.env.COMPANY_ID);
  const db=new Database();
  try {
    if(cmd==='check'&&!inputPath){
      const state=await inspect(db,companyId);console.log(JSON.stringify(state));if(state.status!=='APPROVED_CURRENT_MATRIX')process.exitCode=2;return;
    }
    assert(cmd==='apply'&&inputPath&&outputPath,'VALIDATION_ERROR');
    const origin=parsePublicOrigin('PRODUCTION',process.env.PUBLIC_ORIGIN,true);
    assert(origin,'MISSING_CONFIGURATION');
    const config={companyId,publicOrigin:origin.origin,
      encryptionKey:z.string().min(32).parse(process.env.AUTH_ENCRYPTION_KEY)};
    const request=action.parse(JSON.parse((await privateBytes(inputPath,64*1024)).toString('utf8')));
    assert(('evidenceSha256' in request)===!!evidencePath,'VALIDATION_ERROR');
    const hash=evidencePath?createHash('sha256').update(await privateBytes(evidencePath,25*1024*1024)).digest('hex'):undefined;
    // Keep CLI output free of credentials. Reserve a new private receipt before the first write.
    const dest=await open(outputPath,'wx',0o600);
    try {const result=await apply(db,config,request,hash);await dest.writeFile(JSON.stringify(result)+'\n');await dest.sync();}
    finally {await dest.close();}
    console.log('Private receipt written.');
  } finally {await db.close();}
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)main().catch(error=>{
  const code=error instanceof DomainError?error.code:'INVALID_INPUT_OR_UNAVAILABLE';
  console.error('Retention setup failed: '+code);process.exitCode=1;
});
