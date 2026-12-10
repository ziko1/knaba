import {randomBytes, randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {chmod, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {promisify} from 'node:util';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {Database} from '../apps/api/database.ts';

// Only the explicitly configured test database and fresh tenant IDs are used.
const integration = process.env.DATABASE_URL ? describe : describe.skip;
const run = promisify(execFile);
integration('offline first-owner CLI on PostgreSQL', () => {
  let db: Database;
  let directory: string;
  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'knaba-owner-bootstrap-'));
    db = new Database();
    await db.migrate();
  });
  afterAll(async () => {
    await db?.close();
    if (directory) await rm(directory, {force: true, recursive: true});
  });
  const owner = () => ({email: 'owner@example.invalid', name: 'Isolated QA',
    password: randomBytes(32).toString('hex'), totpSecret: 'JBSWY3DPEHPK3PXP', evidence: 'Isolated QA fixture'});
  const company = {legalName: 'Isolated QA company', address: 'Isolated address', registration: 'QA123', evidenceReference: 'Isolated QA fixture'};
  const invoke = (tenant: string, file: string) => run(process.execPath, ['--import', 'tsx', 'scripts/bootstrap-owner.mts', file], {
    cwd: new URL('../', import.meta.url),
    env: {...process.env, APP_MODE: 'PRODUCTION', COMPANY_ID: tenant, PUBLIC_ORIGIN: 'https://erp.example.invalid', AUTH_ENCRYPTION_KEY: randomBytes(32).toString('hex')},
    timeout: 20_000,
  });
  const rows = (tenant: string) => db.query('SELECT kind FROM aggregates WHERE company_id=$1 ORDER BY kind', [tenant]);

  it('leaves neither a company nor an owner when the credential cannot be created', async () => {
    const tenant = 'qa-owner-' + randomUUID();
    const file = join(directory, tenant);
    await writeFile(file, JSON.stringify({company, owner: {...owner(), password: 'x'.repeat(129)}}), {mode: 0o600});
    await expect(invoke(tenant, file)).rejects.toMatchObject({code: 1});
    expect((await rows(tenant)).rows).toEqual([]);
  });

  it('preserves verified company identity and refuses to reuse an existing user email', async () => {
    const tenant = 'qa-owner-' + randomUUID();
    const file = join(directory, tenant);
    const claimant = owner();
    await writeFile(file, JSON.stringify({company, owner: claimant}), {mode: 0o600});
    await db.transaction(tenant, 'QA_SETUP', tx => tx.add('company', {...company, operatingMode: 'PRODUCTION', registration: 'DIFFERENT'}, tenant));
    await expect(invoke(tenant, file)).rejects.toMatchObject({code: 1});
    expect((await rows(tenant)).rows).toEqual([{kind: 'company'}]);
    const inactiveTenant = 'qa-owner-' + randomUUID();
    await db.transaction(inactiveTenant, 'QA_SETUP', tx => tx.add('company', {...company, operatingMode: 'PRODUCTION', active: false}, inactiveTenant));
    await expect(invoke(inactiveTenant, file)).rejects.toMatchObject({code: 1});
    expect((await rows(inactiveTenant)).rows).toEqual([{kind: 'company'}]);
    const existingTenant = 'qa-owner-' + randomUUID();
    await db.transaction(existingTenant, 'QA_SETUP', tx => tx.add('user', {active: true, roles: ['EMPLOYEE'], email: claimant.email}));
    await expect(invoke(existingTenant, file)).rejects.toMatchObject({code: 1});
    expect((await rows(existingTenant)).rows).toEqual([{kind: 'user'}]);
  });

  it('requires a private file and allows exactly one of two concurrent initializations', async () => {
    const tenant = 'qa-owner-' + randomUUID();
    const file = join(directory, tenant);
    await writeFile(file, JSON.stringify({company, owner: owner()}), {mode: 0o600});
    await chmod(file, 0o644);
    await expect(invoke(tenant, file)).rejects.toMatchObject({code: 1});
    expect((await rows(tenant)).rows).toEqual([]);
    await chmod(file, 0o600);
    const results = await Promise.allSettled([invoke(tenant, file), invoke(tenant, file)]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect((await rows(tenant)).rows).toEqual([{kind: 'company'}, {kind: 'user'}]);
    expect((await db.query('SELECT user_id FROM auth_credentials WHERE company_id=$1', [tenant])).rowCount).toBe(1);
  });
});
