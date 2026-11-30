import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';

const boundary=vi.hoisted(()=>({connect:vi.fn(),stop:new Error('SYNTHETIC_DATABASE_BOUNDARY')}));
vi.mock('../apps/api/database.ts',async importOriginal=>{
 const original=await importOriginal<typeof import('../apps/api/database.ts')>();
 return {...original,Database:class {constructor(){boundary.connect();throw boundary.stop;}}};
});

beforeEach(()=>{
 vi.resetModules();boundary.connect.mockClear();
 vi.stubEnv('DATABASE_URL','postgresql://synthetic.invalid/never-connect');
 vi.stubEnv('AUTH_ENCRYPTION_KEY',undefined);vi.stubEnv('PUBLIC_ORIGIN',undefined);vi.stubEnv('GIT_SHA',undefined);
});
afterEach(()=>vi.unstubAllEnvs());

describe('explicit API startup mode',()=>{
 it.each([undefined,'','test',' DEMO ','other'])('rejects mode %s before database construction',async mode=>{
  vi.stubEnv('APP_MODE',mode);
  await expect(import('../apps/api/main.ts')).rejects.toMatchObject({name:'ZodError'});
  expect(boundary.connect).not.toHaveBeenCalled();
 });
 it.each(['DEMO','TEST'])('allows explicit %s only as far as the isolated database boundary',async mode=>{
  vi.stubEnv('APP_MODE',mode);
  await expect(import('../apps/api/main.ts')).rejects.toBe(boundary.stop);
  expect(boundary.connect).toHaveBeenCalledOnce();
 });
 it('retains the production auth/release configuration gate before database construction',async()=>{
  vi.stubEnv('APP_MODE','PRODUCTION');
  await expect(import('../apps/api/main.ts')).rejects.toThrow('PRODUCTION_AUTH_OR_RELEASE_CONFIGURATION_MISSING');
  expect(boundary.connect).not.toHaveBeenCalled();
 });
});

describe('explicit worker startup mode',()=>{
 it.each([undefined,'','test',' DEMO ','other'])('rejects mode %s before a worker or database is created',async mode=>{
  vi.stubEnv('APP_MODE',mode);
  const {startWorker}=await import('../apps/worker/main.ts');
  await expect(startWorker()).rejects.toThrow('APP_MODE_REQUIRED');
  expect(boundary.connect).not.toHaveBeenCalled();
 });
 it.each(['DEMO','TEST','PRODUCTION'])('preserves explicit %s with provider gates disabled',async mode=>{
  const {workerOptions}=await import('../apps/worker/main.ts');
  const options=workerOptions({APP_MODE:mode,COMPANY_ID:'synthetic-company'});
  expect(options).toMatchObject({appMode:mode,companyId:'synthetic-company'});
  expect(options.ai).toBeUndefined();expect(options.whatsapp).toBeUndefined();expect(options.telegram).toBeUndefined();
  expect(boundary.connect).not.toHaveBeenCalled();
 });
});
