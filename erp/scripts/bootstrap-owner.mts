import {constants} from 'node:fs';
import {open} from 'node:fs/promises';
import {z} from 'zod';
import {Database} from '../apps/api/database.ts';
import {Engine} from '../apps/api/engine.ts';
import {AuthService} from '../apps/api/auth.ts';
import {parsePublicOrigin, requireCompanyId} from '../apps/runtime-config.mjs';
import {assert, DomainError} from '../packages/domain/core.ts';

const inputSchema = z.object({
  company: z.object({legalName: z.string().min(3), address: z.string().min(8),
    registration: z.string().min(3), evidenceReference: z.string().min(8)}).strict(),
  owner: z.object({email: z.string().email().max(200), name: z.string().min(1),
    password: z.string().min(12).max(128), totpSecret: z.string().regex(/^[A-Z2-7]{16,100}$/),
    evidence: z.string().min(8)}).strict(),
}).strict();

async function readPrivateInput(path:string){
  const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    assert(info.isFile() && (info.mode & 0o077) === 0, 'MISSING_CONFIGURATION', {reason:'PRIVATE_BOOTSTRAP_FILE_MODE_0600_REQUIRED'});
    return inputSchema.parse(JSON.parse(await file.readFile('utf8')));
  } finally { await file.close(); }
}

async function run(){
  const path = process.argv[2];
  const encryptionKey = process.env.AUTH_ENCRYPTION_KEY;
  assert(path && process.env.APP_MODE === 'PRODUCTION' && encryptionKey && encryptionKey.length >= 32, 'MISSING_CONFIGURATION');
  const companyId = requireCompanyId('PRODUCTION', process.env.COMPANY_ID);
  const publicOrigin = parsePublicOrigin('PRODUCTION', process.env.PUBLIC_ORIGIN, true)!.origin;
  const input = await readPrivateInput(path);
  const db = new Database();
  try {
    await db.migrate();
    const auth = new AuthService(db, new Engine(db, 'PRODUCTION'), {companyId, appMode:'PRODUCTION', encryptionKey, publicOrigin});
    const result = await auth.bootstrapOwner(input.owner, input.company);
    console.log(JSON.stringify({status:'CREATED', ...result, mfaRequired:true, authorityEvidenceRecorded:true}));
  } finally { await db.close(); }
}

try {
  await run();
} catch(error){
  // Validation and file-system errors can include private input. Only expose known operational reasons.
  const reasons = ['BOOTSTRAP_CLOSED','COMPANY_FACTS_REVIEW_REQUIRED','IDENTITY_ALREADY_EXISTS','PRIVATE_BOOTSTRAP_FILE_MODE_0600_REQUIRED'];
  const reason = error instanceof DomainError && reasons.includes(error.details.reason) ? error.details.reason : 'CHECK_CONFIGURATION_AND_PRIVATE_INPUT';
  console.error(`FAILED: offline owner bootstrap (${reason}).`);
  process.exitCode = 1;
}
