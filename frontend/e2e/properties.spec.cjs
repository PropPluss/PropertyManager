const { test, expect } = require('./support/fixtures.cjs');

test('PROPERTY-UI-01: create, exact decimals, edit, cancel and delete a property', async ({ app, page }) => {
  await app.login(); await app.properties(); await app.total(1);
  await page.getByRole('button',{name:'Adaugă proprietate',exact:true}).click();
  await page.locator('#property-name').fill('Browser Property');
  await page.locator('#property-property_type').selectOption('Apartament');
  await page.locator('#property-address').fill('Address Browser');
  const county=page.locator('#property-county_code'); await expect(county).toBeEnabled();
  await county.fill('Cluj'); await county.press('Enter');
  const uat=page.locator('#property-uat_code'); await uat.fill('54975'); await uat.press('Enter');
  await page.locator('#property-latitude').fill('46.77'); await page.locator('#property-longitude').fill('23.59');
  await page.locator('#property-surface_area').fill('84.25');
  await page.locator('#property-purchase_price').fill('123456789012345.67');
  await page.getByRole('button',{name:'Salvează proprietatea',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Browser Property',exact:true})).toBeVisible();
  await expect(page.getByText('123\u00a0456\u00a0789\u00a0012\u00a0345,67',{exact:true})).toBeVisible();
  await app.back(); await app.total(2);
  await page.getByRole('button',{name:'Vezi detalii pentru Browser Property',exact:true}).click();
  await page.getByRole('button',{name:'Editează',exact:true}).click();
  await page.locator('#property-name').fill('Discarded draft');
  await page.getByRole('button',{name:'Anulează',exact:true}).click(); await app.total(2);
  await expect(page.getByText('Discarded draft',{exact:true})).toHaveCount(0);
  await page.getByRole('button',{name:'Vezi detalii pentru Browser Property',exact:true}).click();
  await page.getByRole('button',{name:'Editează',exact:true}).click();
  await page.locator('#property-surface_area').fill('100.25');
  await page.getByRole('button',{name:'Salvează proprietatea',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Browser Property',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Șterge proprietatea',exact:true}).click();
  await page.getByRole('button',{name:'Confirmă ștergerea',exact:true}).click(); await app.total(1);
});

test('PROPERTY-UI-02: stale property edit preserves the draft and offers a reload', async ({ app, page }) => {
  await app.login(); await app.properties(); await app.details();
  await page.getByRole('button',{name:'Editează',exact:true}).click();
  await page.locator('#property-name').fill('My stale draft');
  await app.state.as('owner',`update public.properties set name='Concurrent update',updated_at=updated_at+interval '1 second' where id=$1`,[app.state.propertyId]);
  await page.getByRole('button',{name:'Salvează proprietatea',exact:true}).click();
  await expect(page.getByRole('alert')).toContainText('modificată');
  await expect(page.locator('#property-name')).toHaveValue('My stale draft');
  await page.getByRole('button',{name:/Reîncarcă/}).click();
  await expect(page.locator('#property-name')).toHaveValue('Concurrent update');
});

test('PROPERTY-UI-03: inspector retains inspection flow while property and rent writes stay unavailable', async ({ app, page }) => {
  await app.login('inspector'); await app.properties(); await app.total(1);
  await expect(page.getByRole('button',{name:'Adaugă proprietate',exact:true})).toHaveCount(0);
  await expect(page.getByRole('heading',{name:'Chirii lunare curente',exact:true})).toHaveCount(0);
  await app.details();
  await expect(page.getByRole('button',{name:'Editează',exact:true})).toHaveCount(0);
  await expect(page.getByRole('heading',{name:'Chirii',exact:true})).toHaveCount(0);
  await page.getByRole('button',{name:'Adaugă inspecție',exact:true}).click();
  await page.getByLabel('Data inspecției',{exact:true}).fill(app.state.asOfDate);
  await page.getByLabel('Stare tehnică',{exact:true}).selectOption('poor');
  await page.getByRole('button',{name:'Salvează inspecția',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Apartament Central',exact:true})).toBeVisible();
  await app.back();
  await expect(page.locator('.condition-count.condition-poor strong')).toHaveText('1');
  await expect(page.locator('.portfolio-table')).toContainText('Nesatisfăcătoare');
});
