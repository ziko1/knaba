import {expect, test, type Page} from '@playwright/test';

test.use({serviceWorkers: 'block'});

const order = (id: string) => ({id, status: 'SCHEDULED', updatedAt: '2026-11-25T05:00:00.000Z'});
async function signIn(page: Page) {
  await page.getByRole('textbox', {name: 'Email'}).fill('partner@example.test');
  await page.getByLabel('Password', {exact: true}).fill('synthetic-test');
  await page.getByRole('button', {name: 'Sign in', exact: true}).click();
}

async function serveLinkManager(page: Page) {
  const url = new URL('/account/site-link/', page.url()).href;
  await page.route(url, route => route.fulfill({contentType: 'text/html', body: '<title>Account links</title>'}));
  return url;
}

async function partnerBackend(page: Page, roles = ['PARTNER'], permissions = ['partner.orders.read']) {
  const session = {actor: {roles, permissions, userId: 'partner', companyId: 'tenant',
    siteIds: [], customerIds: [], warehouseIds: []}, csrfToken: 'synthetic', mode: 'TEST', user: {}};
  let signedIn = false;
  let revoked = false;
  let logoutStatus = 200;
  let nextReadError: {status: number; code: string} | undefined;
  const unexpected: string[] = [], reads: string[] = [];
  await page.route('**/api/v1/**', async route => {
    const url = new URL(route.request().url()), path = url.pathname.slice('/api/v1/'.length);
    if (path === 'public/config') return route.fulfill({json: {mode: 'TEST'}});
    if (path === 'me') return route.fulfill({status: signedIn ? 200 : 401, json: signedIn ? session : {code: 'NEEDS_REAUTH'}});
    if (path === 'auth/login') { signedIn = true; return route.fulfill({json: session}); }
    if (path === 'auth/logout') {
      if (logoutStatus !== 200) return route.fulfill({status: logoutStatus, json: {code: 'UNAVAILABLE'}});
      signedIn = false;
      return route.fulfill({json: {ok: true}});
    }
    if (path.startsWith('partner/')) {
      reads.push(path + url.search);
      if (revoked) return route.fulfill({status: 401, json: {code: 'NEEDS_REAUTH'}});
      if (nextReadError) {
        const {status, code} = nextReadError;
        nextReadError = undefined;
        return route.fulfill({status, json: {code}});
      }
      if (path === 'partner/orders') {
        const after = url.searchParams.get('after');
        if (after === null) return route.fulfill({json: {items: [order('Order A')], nextAfter: 'Order A'}});
        if (after === 'Order A') return route.fulfill({json: {items: [order('..')], nextAfter: '..'}});
        if (after === '..') return route.fulfill({json: {items: [order('Order C')], nextAfter: null}});
      }
      if (path === 'partner/orders/Order%20C') return route.fulfill({json: order('Order C')});
      if (path === 'partner/order' && url.searchParams.get('id') === '..') return route.fulfill({json: order('..')});
    }
    unexpected.push(path);
    return route.fulfill({status: 403, json: {code: 'ACCESS_DENIED'}});
  });
  await page.goto('/login?language=EN');
  await signIn(page);
  return {reads, unexpected, failNextRead(status: number, code: string) { nextReadError = {status, code}; }, revoke() { revoked = true; }, logoutResponds(status: number) { logoutStatus = status; }};
}

test('partner password entry, pagination, detail and revoked refresh use only scoped routes', async ({page}) => {
  await page.setViewportSize({width: 320, height: 700});
  const backend = await partnerBackend(page);
  await expect(page.getByRole('heading', {name: 'My orders'})).toBeVisible();
  await expect(page.getByRole('button', {name: /Order A/})).toBeVisible();
  await page.getByRole('button', {name: 'Next page'}).click();
  await page.getByRole('button', {name: /\.\./}).click();
  await expect(page.getByRole('heading', {name: '..', exact: true})).toBeVisible();
  await expect(page.getByText('Scheduled', {exact: true})).toBeVisible();
  await page.getByRole('button', {name: 'Back'}).click();
  await expect(page.getByRole('button', {name: /\.\./})).toBeVisible();
  expect(backend.reads.at(-1)).toBe('partner/orders?limit=50&after=Order+A');
  const next = page.getByRole('button', {name: 'Next page'});
  const back = page.getByRole('button', {name: 'Back', exact: true});
  const retry = page.getByRole('button', {name: 'Retry'});
  const thirdRow = page.getByRole('button', {name: /Order C/});
  await test.step('a changed page is retried with its original cursor', async () => {
    backend.failNextRead(409, 'VERSION_CONFLICT');
    await next.click();
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(page.getByRole('button', {name: /\.\./})).toHaveCount(0);
    await retry.click();
    await expect(thirdRow).toBeVisible();
    expect(backend.reads.slice(-2)).toEqual(Array(2).fill('partner/orders?limit=50&after=..'));
  });
  await test.step('a temporarily unavailable detail can be retried and backs up one page at a time', async () => {
    backend.failNextRead(503, 'UNAVAILABLE');
    await thirdRow.click();
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(thirdRow).toHaveCount(0);
    await retry.click();
    await expect(page.getByRole('heading', {name: 'Order C'})).toBeVisible();
    const detail = 'partner/orders/Order%20C';
    expect(backend.reads.slice(-2)).toEqual([detail, detail]);
    await back.click();
    await expect(thirdRow).toBeVisible();
    await back.click();
    await expect(page.getByRole('button', {name: /\.\./})).toBeVisible();
    await back.click();
    await expect(page.getByRole('button', {name: /Order A/})).toBeVisible();
    expect(backend.reads.slice(-3)).toEqual([
      'partner/orders?limit=50&after=..', 'partner/orders?limit=50&after=Order+A', 'partner/orders?limit=50',
    ]);
    await expect(back).toHaveCount(0);
  });
  await test.step('jumping to the first page and losing access discard previous cursors', async () => {
    await next.click();
    await expect(page.getByRole('button', {name: /\.\./})).toBeVisible();
    await next.click();
    await page.getByRole('button', {name: 'First page'}).click();
    await expect(page.getByRole('button', {name: /Order A/})).toBeVisible();
    await expect(back).toHaveCount(0);
    await next.click();
    await expect(page.getByRole('button', {name: /\.\./})).toBeVisible();
    backend.failNextRead(403, 'ACCESS_DENIED');
    await next.click();
    await expect(page.getByRole('alert')).toBeVisible();
    await retry.click();
    await expect(page.getByRole('button', {name: /Order A/})).toBeVisible();
    await expect(back).toHaveCount(0);
    expect(backend.reads.at(-1)).toBe('partner/orders?limit=50');
  });
  await page.getByLabel('Language').selectOption('UK');
  await expect(page.getByRole('heading', {name: 'Мої замовлення'})).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  backend.revoke();
  await page.getByRole('button', {name: 'Оновити'}).click();
  await expect(page.getByLabel('Пароль', {exact: true})).toBeVisible();
  await expect(page.getByRole('heading', {name: 'Мої замовлення'})).toHaveCount(0);
  await expect(page.getByRole('link', {name: 'Керувати прив’язкою акаунта'})).toBeVisible();
  expect(backend.unexpected).toEqual([]);
});

for (const [name, roles, permissions] of [
  ['wildcard', ['PARTNER'], ['*']], ['mixed roles', ['PARTNER','DIRECTOR'], ['partner.orders.read']],
  ['noncanonical role', [' partner '], ['partner.orders.read']],
] as const) {
  test('partner entry denies ' + name + ' before querying a workspace', async ({page}) => {
    const backend = await partnerBackend(page, [...roles], [...permissions]);
    await expect(page.getByRole('alert')).toContainText('permission');
    await page.getByRole('button', {name: 'Sign out'}).click();
    await expect(page.getByLabel('Password', {exact: true})).toBeVisible();
    expect(backend.reads).toEqual([]);
    expect(backend.unexpected).toEqual([]);
  });
}

test('failed logout keeps orders hidden and an already-ended session can sign in again', async ({page}) => {
  const backend = await partnerBackend(page);
  await expect(page.getByRole('button', {name: /Order A/})).toBeVisible();
  const count = backend.reads.length;
  backend.logoutResponds(503);
  await page.getByRole('button', {name: 'Sign out'}).click();
  await expect(page.getByRole('alert')).toContainText('could not confirm sign-out');
  await expect(page.getByRole('button', {name: /Order A/})).toHaveCount(0);
  backend.logoutResponds(401);
  await page.getByRole('button', {name: 'Sign out'}).click();
  await expect(page.getByLabel('Password', {exact: true})).toBeVisible();
  await expect(page.getByRole('link', {name: 'Manage account link'})).toHaveCount(0);
  expect(backend.reads.length).toBe(count);
  expect(backend.unexpected).toEqual([]);
});

test('a revoked partner can sign in to manage the account link after a failed sign-out', async ({page}) => {
  const backend = await partnerBackend(page);
  await expect(page.getByRole('button', {name: /Order A/})).toBeVisible();
  backend.revoke();
  backend.logoutResponds(503);
  await page.getByRole('button', {name: 'Refresh'}).click();
  await expect(page.getByRole('alert')).toContainText('could not confirm sign-out');
  await expect(page.getByRole('button', {name: /Order A/})).toHaveCount(0);

  backend.logoutResponds(200);
  await page.getByRole('button', {name: 'Sign out'}).click();
  const recovery = page.getByRole('link', {name: 'Manage account link'});
  await expect(recovery).toHaveAttribute('href', '/login?flow=site-link');
  await expect(page.getByRole('status').filter({has: recovery})).toContainText('ask the owner to confirm');
  const readsBeforeRecovery = backend.reads.length;
  const manager = await serveLinkManager(page);
  await recovery.click();
  await expect(page.getByText('Sign in to ERP to manage the link to your KNABA website account.')).toBeVisible();
  await signIn(page);
  await expect(page).toHaveURL(manager);
  expect(backend.reads.length).toBe(readsBeforeRecovery);
  expect(backend.unexpected).toEqual([]);
});

test('an active ERP session still needs a password before managing account links', async ({page}) => {
  const backend = await partnerBackend(page);
  await expect(page.getByRole('button', {name: /Order A/})).toBeVisible();
  const readsBeforeRecovery = backend.reads.length;
  const manager = await serveLinkManager(page);
  await page.goto('/login?flow=site-link');
  await expect(page.getByLabel('Password', {exact: true})).toBeVisible();
  await expect(page).toHaveURL(new URL('/login?flow=site-link', manager).href);
  expect(backend.reads.length).toBe(readsBeforeRecovery);
  await signIn(page);
  await expect(page).toHaveURL(manager);
  expect(backend.reads.length).toBe(readsBeforeRecovery);
  expect(backend.unexpected).toEqual([]);
});
