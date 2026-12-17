const { test, expect } = require('./support/fixtures.cjs');

test('AUTH-UI-01: invalid credentials, sign-in and local sign-out', async ({ app, page }) => {
  await app.login('admin','wrong-password');
  await expect(page.getByRole('alert')).toBeVisible();
  await page.getByLabel('Parolă',{exact:true}).fill('Fixture-pass-123!');
  await page.getByRole('button',{name:'Intră în cont',exact:true}).click();
  await expect(page.getByRole('button',{name:'Inspectori',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Ieși din cont',exact:true}).click();
  await expect(page.getByRole('button',{name:'Intră în cont',exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Inspectori',exact:true})).toHaveCount(0);
});

test('AUTH-UI-02: first login requires matching passwords and current-password verification', async ({ app, page }) => {
  await app.login('temporary');
  await expect(page.getByRole('heading',{name:'Schimbă parola temporară',exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Proprietăți',exact:true})).toHaveCount(0);
  await page.getByLabel('Parola actuală',{exact:true}).fill('Fixture-pass-123!');
  await page.getByLabel('Parola nouă',{exact:true}).fill('Fixture-new-456!');
  await page.getByLabel('Confirmă parola nouă',{exact:true}).fill('Mismatch-456!');
  await page.getByRole('button',{name:'Salvează parola',exact:true}).click();
  await expect(page.getByRole('alert')).toHaveText('Parolele nu coincid.');
  await page.getByLabel('Parola actuală',{exact:true}).fill('wrong-password');
  await page.getByLabel('Confirmă parola nouă',{exact:true}).fill('Fixture-new-456!');
  await page.getByRole('button',{name:'Salvează parola',exact:true}).click();
  await expect(page.getByRole('alert')).toHaveText('Parola actuală nu este corectă.');
  await page.getByLabel('Parola actuală',{exact:true}).fill('Fixture-pass-123!');
  await page.getByLabel('Parola nouă',{exact:true}).fill('Fixture-new-456!');
  await page.getByLabel('Confirmă parola nouă',{exact:true}).fill('Fixture-new-456!');
  await page.getByRole('button',{name:'Salvează parola',exact:true}).click();
  await expect(page.getByRole('button',{name:'Intră în cont',exact:true})).toBeVisible();
  await app.login('temporary','Fixture-new-456!');
  await app.properties(); await app.total(1);
  await expect(page.getByRole('button',{name:'Inspectori',exact:true})).toHaveCount(0);
});

test('AUTH-UI-03: disabling an account rejects its existing session on the next feature request', async ({ app, page }) => {
  await app.login('inspector'); await app.properties(); await app.total(1);
  await app.state.as('owner',`update auth.users set raw_app_meta_data=raw_app_meta_data||'{"account_disabled":true}' where id=$1`,[app.state.actors.inspector]);
  await page.getByRole('button',{name:'Actualizează portofoliul',exact:true}).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByRole('region',{name:'Indicatori portofoliu'})).toHaveCount(0);
});

test('USERS-UI-01: administrator creates, edits, disables, reactivates and resets an inspector', async ({ app, page }) => {
  await app.login(); await page.getByRole('button',{name:'Inspectori',exact:true}).click();
  await page.getByRole('button',{name:'Adaugă inspector',exact:true}).click();
  await page.getByLabel('Nume',{exact:true}).fill('Inspector Browser');
  await page.getByLabel('Email',{exact:true}).fill('browser@example.test');
  await page.getByRole('button',{name:'Creează contul',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Parola temporară',exact:true})).toBeVisible();
  const first=await page.locator('.credentials-panel code').innerText();
  const row=page.getByRole('row').filter({hasText:'browser@example.test'});
  await expect(row).toContainText('Parolă temporară');
  await page.getByRole('button',{name:'Editează browser@example.test',exact:true}).click();
  await page.getByLabel('Nume',{exact:true}).fill('Inspector Updated');
  await page.getByRole('button',{name:'Salvează modificările',exact:true}).click();
  await expect(row).toContainText('Inspector Updated');
  await page.getByRole('button',{name:'Dezactivează browser@example.test',exact:true}).click();
  await expect(row).toContainText('Dezactivat');
  await page.getByRole('button',{name:'Reactivează browser@example.test',exact:true}).click();
  await expect(row).toContainText('Parolă temporară');
  await page.getByRole('button',{name:'Resetează parola pentru browser@example.test',exact:true}).click();
  await page.getByRole('button',{name:'Resetează parola',exact:true}).click();
  await expect(page.locator('.credentials-panel code')).not.toHaveText(first);
  await page.getByRole('button',{name:'Am salvat parola',exact:true}).click();
  await expect(page.locator('.credentials-panel')).toHaveCount(0);
  await expect(page.getByRole('button',{name:/Șterge/})).toHaveCount(0);
});
