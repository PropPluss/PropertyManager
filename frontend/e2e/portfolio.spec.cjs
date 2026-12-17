const { test, expect } = require('./support/fixtures.cjs');

test.beforeEach(async({app})=>{
  await app.state.as('owner',`insert into public.properties (name,address,county_code,uat_code,latitude,longitude,property_type,surface_area)
    select 'Property '||lpad(n::text,2,'0'),'Address '||n,
      case when n<=12 then '0127' else '403' end,case when n<=12 then '054975' else 'legacy-UAT' end,
      46,23,case when n<=12 then 'Apartament' else 'Legacy type' end,0.01 from generate_series(1,24) n`);
  await app.login(); await app.properties(); await app.total(25);
});

test('PORTFOLIO-UI-01: full totals, county/UAT/type filters and page context survive details',async({app,page})=>{
  await expect(page.locator('.portfolio-table tbody tr')).toHaveCount(20);
  const county=page.getByRole('combobox',{name:'Județ',exact:true});
  await county.fill('Cluj'); await county.press('Enter');
  await page.getByRole('button',{name:'Aplică filtrele',exact:true}).click(); await app.total(13);
  const uat=page.getByRole('combobox',{name:'UAT',exact:true});
  await uat.fill('54975'); await uat.press('Enter');
  await county.fill('Bucure'); await county.press('Enter');
  await expect(uat).toHaveValue('Toate UAT-urile');
  await page.getByRole('button',{name:'Aplică filtrele',exact:true}).click(); await app.total(12);
  await page.getByRole('button',{name:'Resetează filtrele',exact:true}).click(); await app.total(25);
  await page.getByLabel('Tip proprietate',{exact:true}).selectOption('Legacy type');
  await page.getByRole('button',{name:'Aplică filtrele',exact:true}).click(); await app.total(12);
  await page.getByRole('button',{name:'Resetează filtrele',exact:true}).click(); await app.total(25);
  await page.getByLabel('Nume sau adresă',{exact:true}).fill('Property');
  await page.getByLabel('Ordonează după',{exact:true}).selectOption('name_asc');
  await page.getByRole('button',{name:'Aplică filtrele',exact:true}).click(); await app.total(24);
  const nav=page.getByRole('navigation',{name:'Pagini proprietăți',exact:true});
  await nav.getByRole('button',{name:'Înainte',exact:true}).click();
  await expect(nav).toContainText('Pagina 2 din 2');
  await page.locator('.portfolio-table tbody tr').first().getByRole('button').click();
  await expect(page.getByRole('heading',{name:'Istoricul inspecțiilor',exact:true})).toBeVisible();
  await app.back(); await expect(nav).toContainText('Pagina 2 din 2');
  await expect(page.getByLabel('Nume sau adresă',{exact:true})).toHaveValue('Property');
  expect(await page.locator('.workspace-main').evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
});

test('PORTFOLIO-UI-02: stale requests cannot replace new filters and errors preserve usable controls',async({app,page,context})=>{
  const hold=Promise.withResolvers();
  await context.route('http://127.0.0.1:5186/api/properties?**',async route=>{
    if(new URL(route.request().url()).searchParams.get('q')==='Property 01') await hold.promise;
    await route.fallback();
  });
  try {
    await page.getByLabel('Nume sau adresă',{exact:true}).fill('Property 01');
    const pending=page.waitForRequest(request=>new URL(request.url()).searchParams.get('q')==='Property 01');
    await page.getByRole('button',{name:'Aplică filtrele',exact:true}).click(); await pending;
    await page.getByLabel('Nume sau adresă',{exact:true}).fill('Central');
    await page.getByRole('button',{name:'Aplică filtrele',exact:true}).click(); await app.total(1);
  } finally { hold.resolve(); }
  await expect(page.locator('.portfolio-table')).toContainText('Apartament Central');
  app.state.control.error={code:'provider_failure',status:503,message:'Private provider stack'};
  await page.getByRole('button',{name:'Actualizează portofoliul',exact:true}).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByRole('alert')).not.toContainText('Private provider stack');
  await expect(page.getByRole('button',{name:'Aplică filtrele',exact:true})).toBeEnabled();
  await page.getByRole('button',{name:'Reîncearcă',exact:true}).click(); await app.total(1);
  await page.getByLabel('Nume sau adresă',{exact:true}).fill('No matches');
  await page.getByRole('button',{name:'Aplică filtrele',exact:true}).click(); await app.total(0);
  await expect(page.getByText('Nicio proprietate nu corespunde filtrelor.',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Resetează filtrele',exact:true}).click(); await app.total(25);
});

test('PORTFOLIO-UI-03: missing SQL retains the basic list and refresh enables the dashboard',async({app,page})=>{
  app.state.control.error={code:'PGRST202',status:404,message:'Missing function'};
  await page.getByRole('button',{name:'Actualizează portofoliul',exact:true}).click();
  await expect(page.getByText('Indicatorii portofoliului nu sunt disponibili încă.',{exact:false})).toBeVisible();
  await expect(page.locator('.portfolio-table tbody tr')).toHaveCount(20);
  await expect(page.getByRole('button',{name:'Aplică filtrele',exact:true})).toBeDisabled();
  await page.getByRole('button',{name:'Actualizează portofoliul',exact:true}).click(); await app.total(25);
});

test('PORTFOLIO-UI-04: deleting the last row of the final page returns to an existing page',async({app,page})=>{
  await app.state.as('owner',`insert into public.properties (name,address,county_code,uat_code,latitude,longitude,property_type)
    select 'DeleteOnly '||n,'Address','127','54975',46,23,'Test' from generate_series(1,21) n`);
  await page.getByLabel('Nume sau adresă',{exact:true}).fill('DeleteOnly');
  await page.getByRole('button',{name:'Aplică filtrele',exact:true}).click(); await app.total(21);
  const nav=page.getByRole('navigation',{name:'Pagini proprietăți',exact:true});
  await nav.getByRole('button',{name:'Înainte',exact:true}).click(); await expect(nav).toContainText('Pagina 2 din 2');
  await page.locator('.portfolio-table tbody tr').first().getByRole('button').click();
  await page.getByRole('button',{name:'Șterge proprietatea',exact:true}).click();
  await page.getByRole('button',{name:'Confirmă ștergerea',exact:true}).click();
  await app.total(20); await expect(nav).toContainText('Pagina 1 din 1');
});
