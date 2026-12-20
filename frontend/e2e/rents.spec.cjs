const { test, expect } = require('./support/fixtures.cjs');

test.beforeEach(async({app})=>{ await app.login(); await app.properties(); await app.details(); });

test('RENT-UI-01: current, future, same-date correction and zero preserve history', async ({app,page})=>{
  await expect(page.getByText('Chirie neconfigurată',{exact:true})).toBeVisible();
  await app.openRent('2500,50'); await app.saveRent();
  await expect(app.currentRent()).toContainText('2\u00a0500,50 RON');
  await app.openRent('2800','RON',await app.state.shiftDate(10)); await app.saveRent();
  await expect(page.locator('.rent-badge-scheduled')).toBeVisible();
  await expect(app.currentRent()).toContainText('2\u00a0500,50 RON');
  await app.openRent('0','EUR'); await app.saveRent();
  await expect(app.currentRent()).toContainText('0,00 EUR');
  expect(await app.rentCount()).toBe(3);
  await app.back();
  await expect(page.locator('.portfolio-rent-card')).toContainText('0,00 EUR');
});

test('RENT-UI-02: invalid amount sends no write and double submit creates one row', async ({app,page})=>{
  await app.openRent('1.234');
  await page.getByRole('button',{name:'Salvează chiria',exact:true}).click();
  await expect(page.locator('#rent-amount-error')).toBeVisible();
  expect(await app.rentCount()).toBe(0);
  const hold=Promise.withResolvers(); app.state.control.holdNextWrite=hold.promise;
  try {
    await page.getByLabel('Chirie lunară',{exact:true}).fill('2500.50');
    await page.locator('.rent-form').evaluate(form=>{ form.requestSubmit(); form.requestSubmit(); });
    await expect(page.getByRole('button',{name:'Se salvează…',exact:true})).toBeVisible();
    await expect.poll(()=>app.state.requests.filter(r=>r.name==='record_property_rent').length).toBe(1);
  } finally { hold.resolve(); }
  await expect(app.currentRent()).toContainText('2\u00a0500,50 RON');
  expect(await app.rentCount()).toBe(1);
});

test('RENT-UI-03: an uncertain committed save retries the same key without duplication', async ({app,page})=>{
  app.state.control.afterCommitFailure=true;
  await app.openRent('123.45','EUR');
  await page.getByRole('button',{name:'Salvează chiria',exact:true}).click();
  await expect(page.getByRole('button',{name:'Reîncearcă aceeași salvare',exact:true})).toBeVisible();
  await expect(page.getByLabel('Chirie lunară',{exact:true})).toBeDisabled();
  expect(await app.rentCount()).toBe(1);
  const key=app.state.requests.find(r=>r.name==='record_property_rent').body.p_request_id;
  await page.getByRole('button',{name:'Reîncearcă aceeași salvare',exact:true}).click();
  await expect(app.currentRent()).toContainText('123,45 EUR');
  expect(await app.rentCount()).toBe(1);
  expect(app.state.requests.filter(r=>r.name==='record_property_rent').at(-1).body.p_request_id).toBe(key);

  const { propertyId, asOfDate } = app.state;
  await app.state.as('inspector', "select public.register_property_inspection($1,gen_random_uuid(),$2,'poor',null,$3)", [
    propertyId, asOfDate, { title: 'Reparație de test', description: 'Descriere', priority: 'medium' },
  ]);
  await page.getByRole('button',{name:'Șterge proprietatea',exact:true}).click();
  await expect(page.getByRole('region',{name:'Ștergi această proprietate?'}))
    .toContainText('toate chiriile, inspecțiile și reparațiile asociate');
  await page.getByRole('button',{name:'Anulează',exact:true}).click();
  expect(app.state.requests.filter(r=>r.name==='delete_property_with_history')).toHaveLength(0);
  expect(await app.rentCount()).toBe(1);

  await page.getByRole('button',{name:'Șterge proprietatea',exact:true}).click();
  await page.getByRole('button',{name:'Confirmă ștergerea',exact:true}).click();
  await app.total(0);
  await expect(page.locator('.portfolio-rent-card')).not.toContainText('123,45 EUR');
  expect(await app.rentCount()).toBe(0);
  expect((await app.state.as('owner','select id from public.inspections')).rows).toHaveLength(0);
  expect((await app.state.as('owner','select id from public.repairs')).rows).toHaveLength(0);
});

test('RENT-UI-04: history pagination is independent of current rent and inspection pagination', async ({app,page})=>{
  await app.openRent('125'); await app.saveRent();
  await app.state.as('owner',`insert into public.rents(property_id,amount,currency,effective_from)
    select $1,n,'EUR',$2::date+n from generate_series(1,21) n`,[app.state.propertyId,app.state.asOfDate]);
  await app.state.as('owner',`insert into public.inspections(id,property_id,inspector_id,inspection_date,technical_condition)
    select gen_random_uuid(),$1,$2,$3::date-n,'good' from generate_series(1,21) n`,[app.state.propertyId,app.state.actors.inspector,app.state.asOfDate]);
  await app.back(); await app.details();
  await expect(page.locator('.rent-table tbody tr')).toHaveCount(20);
  const inspectionPages=page.getByRole('navigation',{name:'Pagini istoric inspecții',exact:true});
  await inspectionPages.getByRole('button',{name:'Înainte',exact:true}).click();
  await expect(inspectionPages).toContainText('Pagina 2');
  await page.getByRole('navigation',{name:'Pagini istoric chirii',exact:true}).getByRole('button',{name:'Înainte',exact:true}).click();
  await expect(page.locator('.rent-section')).toContainText('Pagina 2');
  await expect(app.currentRent()).toContainText('125,00 RON');
  await expect(inspectionPages).toContainText('Pagina 2');
});

test('RENT-UI-05: large exact decimals fit the viewport and cancelled/pending forms do not corrupt navigation', async ({app,page})=>{
  await app.openRent('123456789012345678901234567890.99'); await app.saveRent();
  await expect(app.currentRent()).toContainText('123\u00a0456\u00a0789');
  expect(await page.locator('.workspace-main').evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
  await app.openRent('999'); await page.getByRole('button',{name:'Anulează',exact:true}).click();
  expect(await app.rentCount()).toBe(1);
  const hold=Promise.withResolvers(); app.state.control.holdNextWrite=hold.promise;
  try {
    await app.openRent('99');
    await page.getByRole('button',{name:'Salvează chiria',exact:true}).click();
    await expect(page.getByRole('button',{name:'Se salvează…',exact:true})).toBeVisible();
    await app.back();
  } finally { hold.resolve(); }
  await expect(page.locator('#properties-title')).toBeVisible();
  await expect(page.locator('.rent-section')).toHaveCount(0);
});
