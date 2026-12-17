const { test: base, expect } = require('@playwright/test');
const { once } = require('node:events');
const { createRentFixture } = require('../../../backend/test-support/rent-fixture');

const test = base.extend({
  app: async ({ context, page }, use) => {
    const state = await createRentFixture({ accountManagement: true, resolveToken: token => {
      if (!token?.includes('.')) return token;
      try { return JSON.parse(Buffer.from(token.split('.')[1], 'base64url')).sub; }
      catch { return undefined; }
    } });
    await state.as('owner', "update public.properties set county_code='127'");
    const server = state.app.listen(0, '127.0.0.1'); await once(server, 'listening');
    let activeUser = null;
    const pageErrors = [], unexpectedRequests = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    // All network access is allowlisted. Missing mocks fail rather than contacting a real service.
    await context.route('**/*', async route => {
      const request = route.request(), url = new URL(request.url());
      if (url.origin === 'https://auth-fixture.invalid') {
        const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' };
        if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
        if (url.pathname.endsWith('/logout')) { activeUser = null; return route.fulfill({ status: 204, headers }); }
        if (url.pathname.endsWith('/token')) {
          const body = request.postDataJSON();
          const session = url.searchParams.get('grant_type') === 'refresh_token'
            ? activeUser && state.auth.session(await state.auth.getUser(activeUser))
            : await state.auth.login(body.email, body.password);
          if (!session) return route.fulfill({ status:400, headers, json:{code:'invalid_credentials',msg:'Invalid login credentials'} });
          activeUser = session.user.id;
          return route.fulfill({ status:200, headers, json:session });
        }
        if (url.pathname.endsWith('/user') && activeUser) return route.fulfill({ status:200, headers, json:await state.auth.getUser(activeUser) });
        unexpectedRequests.push(url.pathname);
        return route.abort();
      }
      if (url.origin === 'http://127.0.0.1:5186') {
        if (url.pathname.startsWith('/api/')) {
          const response = await route.fetch({ url:`http://127.0.0.1:${server.address().port}${url.pathname}${url.search}` });
          return route.fulfill({ response });
        }
        return route.continue();
      }
      unexpectedRequests.push(url.origin + url.pathname);
      return route.abort();
    });
    const app = {
      state, page,
      total: number => expect(page.locator('.portfolio-card').filter({ has:page.getByRole('heading', { name:'Proprietăți', exact:true }) }).locator('.portfolio-value')).toHaveText(String(number)),
      login: async (actor = 'admin', password = 'Fixture-pass-123!') => {
        await page.goto('/');
        await page.getByLabel('Email', { exact:true }).fill(actor.includes('@') ? actor : `${actor}@example.test`);
        await page.getByLabel('Parolă', { exact:true }).fill(password);
        await page.getByRole('button', { name:'Intră în cont', exact:true }).click();
      },
      properties: async () => { await page.getByRole('button', { name:'Proprietăți', exact:true }).click(); },
      details: async () => { await page.getByRole('button', { name:'Vezi detalii pentru Apartament Central', exact:true }).click();
        await expect(page.getByRole('heading', { name:'Apartament Central', exact:true })).toBeVisible(); },
      back: async () => { await page.getByRole('button', { name:'Înapoi la proprietăți', exact:true }).click(); },
      currentRent: () => page.locator('.rent-current-amount'),
      openRent: async (amount, currency = 'RON', date = state.asOfDate) => {
        await page.getByRole('button', { name:'Înregistrează chirie', exact:true }).click();
        await page.getByLabel('Chirie lunară', { exact:true }).fill(amount);
        await page.getByLabel('Monedă', { exact:true }).selectOption(currency);
        await page.getByLabel('Se aplică din', { exact:true }).fill(date);
      },
      saveRent: async () => { await page.getByRole('button', { name:'Salvează chiria', exact:true }).click();
        await expect(page.getByRole('button', { name:'Înregistrează chirie', exact:true })).toBeVisible(); },
      rentCount: async () => (await state.as('owner','select count(*)::int as count from public.rents')).rows[0].count,
    };
    try { await use(app); }
    finally {
      await context.unrouteAll({ behavior:'wait' });
      await new Promise(resolve => server.close(resolve));
      await state.close();
      expect(pageErrors, 'Uncaught browser errors').toEqual([]);
      expect(unexpectedRequests, 'Unexpected external requests').toEqual([]);
    }
  },
});

module.exports = { test, expect };
