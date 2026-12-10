import {randomBytes,randomUUID,createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {mkdtemp,readFile,rm,stat,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {Secret,TOTP} from 'otpauth';
import {Database} from '../apps/api/database.ts';
import {AuthService} from '../apps/api/auth.ts';
import {Engine} from '../apps/api/engine.ts';
import {PRODUCTION_RETENTION_CATEGORIES as categories} from '../packages/domain/production-readiness.ts';
import {apply,inspect} from '../scripts/retention-setup.mts';

const pg=process.env.DATABASE_URL?describe:describe.skip;
pg('offline production retention setup (disposable company, fictional evidence)',()=>{
  let db:Database;
  const companyId='retention-cli-qa-'+randomUUID();
  const config={companyId,publicOrigin:'https://erp.example.invalid',encryptionKey:randomBytes(32).toString('hex')};
  function reviewer(){
    const email=randomUUID()+'@example.invalid',password=randomBytes(24).toString('hex'),secret=new Secret();
    const totp=new TOTP({secret,digits:6,period:30,algorithm:'SHA1'});
    let last=0;
    async function otp(){
      const counter=Math.max(last+1,Math.floor(Date.now()/30000)-1);
      const wait=(counter-1)*30000-Date.now();
      if(wait>0)await delay(wait+20);
      last=counter;return totp.generate({timestamp:counter*30000});
    }
    return {email,password,totpSecret:secret.base32,otp,credentials:async()=>({email,password,otp:await otp()})};
  }
  beforeAll(async()=>{db=new Database();await db.migrate();});
  afterAll(async()=>{await db?.close();});
  it('requires real independent MFA logins, binds the evidence to all seven policies and revokes temporary sessions',async()=>{
    const first=reviewer(),second=reviewer();
    const auth=new AuthService(db,new Engine(db,'PRODUCTION'),{...config,appMode:'PRODUCTION'});
    await auth.bootstrapOwner({name:'QA Author',email:first.email,password:first.password,totpSecret:first.totpSecret,evidence:'fictional authority fixture'},
      {legalName:'QA retention fixture',address:'Fictional 1, example',registration:'QA-only',evidenceReference:'Fictional reference only'});
    expect(await inspect(db,companyId)).toMatchObject({status:'NEEDS_APPROVAL',firstMissingCategory:'PROFILE'});
    const evidenceSha256=createHash('sha256').update('fictional review fixture with no legal effect').digest('hex');
    const req=(action:string)=>({companyId,action,operationId:randomUUID()});
    const privateDir=await mkdtemp(join(tmpdir(),'knaba-retention-qa-'));
    const cli=(...args:string[])=>spawnSync(process.execPath,['--import','tsx','scripts/retention-setup.mts',...args],{env:{...process.env,APP_MODE:'PRODUCTION',COMPANY_ID:companyId,AUTH_ENCRYPTION_KEY:config.encryptionKey,PUBLIC_ORIGIN:config.publicOrigin},encoding:'utf8',timeout:45000});
    let invite;
    try {
      const probe=cli('check');expect(probe.status).toBe(2);expect(JSON.parse(probe.stdout)).toMatchObject({status:'NEEDS_APPROVAL'});
      const request=join(privateDir,'request.json'),receipt=join(privateDir,'receipt.json');
      await writeFile(request,JSON.stringify({...req('invite-owner'),credentials:await first.credentials(),email:second.email,name:'QA Reviewer'}),{mode:0o600});
      const issued=cli('apply',request,receipt);expect(issued.stderr).toBe('');expect(issued.status).toBe(0);
      invite=JSON.parse(await readFile(receipt,'utf8'));expect(invite.token).toBeTypeOf('string');
      expect(issued.stdout).toBe('Private receipt written.\n');expect((await stat(receipt)).mode&0o777).toBe(0o600);
      const duplicate=cli('apply',request,receipt);expect(duplicate.status).toBe(1);expect(duplicate.stderr).not.toContain(invite.token);
    } finally {await rm(privateDir,{recursive:true,force:true});}
    await apply(db,config,{companyId,action:'activate-owner',invitation:{token:invite.token,password:second.password,totpSecret:second.totpSecret,otp:await second.otp()}});
    const record={...req('record-review'),credentials:await first.credentials(),reviewer:'QA Legal Reference',evidenceReference:'QA external reference',
      evidenceSha256,approvedAt:new Date(Date.now()-60000).toISOString(),expiresAt:new Date(Date.now()+86400000).toISOString(),profiles:categories.map(category=>({category,bounds:{minDays:1,maxDays:7}}))};
    await expect(apply(db,config,{...record,companyId:'other'},evidenceSha256)).rejects.toMatchObject({code:'ACCESS_DENIED'});
    await expect(apply(db,config,record,'0'.repeat(64))).rejects.toMatchObject({code:'VALIDATION_ERROR'});
    const review:any=await apply(db,config,record,evidenceSha256);
    const draft:any=await apply(db,config,{...req('draft'),credentials:await first.credentials(),legalApprovalId:review.legalApprovalId,evidenceSha256,
      reason:'Fictional QA draft only',policies:categories.map(category=>({category,retentionDays:3}))},evidenceSha256);
    const approval={...req('approve'),...draft,reason:'Fictional independent review for disposable test'};
    await expect(apply(db,config,{...approval,credentials:await first.credentials()},evidenceSha256)).rejects.toMatchObject({code:'SELF_APPROVAL_DENIED'});
    expect(await inspect(db,companyId)).toMatchObject({status:'NEEDS_APPROVAL'});
    const tampered=draft.policies.map((p:any,i:number)=>i===6?{...p,previewHash:'0'.repeat(64)}:p);
    await expect(apply(db,config,{...approval,policies:tampered,credentials:await second.credentials()},evidenceSha256)).rejects.toMatchObject({code:'VERSION_CONFLICT'});
    expect(await inspect(db,companyId)).toMatchObject({status:'NEEDS_APPROVAL',firstMissingCategory:'AUDIT'});
    await apply(db,config,{...approval,credentials:await second.credentials()},evidenceSha256);
    expect(await inspect(db,companyId)).toEqual({status:'APPROVED_CURRENT_MATRIX',categories});
    expect(cli('check').status).toBe(0);
    await expect(apply(db,config,{...approval,credentials:record.credentials},evidenceSha256)).rejects.toMatchObject({code:'INVALID_STATE'});
    expect((await db.query("SELECT count(*)::int AS n FROM outbox WHERE company_id=$1 AND type='retention.approved'",[companyId])).rows[0].n).toBe(7);
    expect((await db.query("SELECT count(*)::int AS n FROM auth_sessions WHERE company_id=$1 AND revoked_at IS NULL",[companyId])).rows[0].n).toBe(0);
  },140000);
});
