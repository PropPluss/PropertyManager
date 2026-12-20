# T23 — rulare și acceptare

Testele sunt reproductibile din repository și nu cer chei Supabase, conturi reale, `.local/tools`, Edge sau Chrome instalat global. Sunt necesare **Node 22** și npm. [Matricea cerințelor și permisiunilor](TEST_MATRIX.md) descrie exact ce verifică fiecare nivel.

## Instalare și comenzi

Din rădăcina proiectului, într-un checkout de test:

```powershell
node --version
cd backend
npm ci
npm test
cd ../frontend
npm ci
npm test
npm run lint
npm run build
npm run test:e2e:install
npm run test:e2e
```

`npm run test:e2e:install` descarcă Chromium pentru versiunea Playwright fixată în lockfile. Pe Linux, pentru bibliotecile de sistem: `npx playwright install --with-deps chromium`. Instalarea browserului se face o dată sau după actualizarea Playwright.

Comenzi pentru diagnostic din `frontend`:

```powershell
npm run test:e2e -- --project=chromium
npm run test:e2e -- --grep PROPERTY-UI-02
npx playwright show-report
```

Testele frontend de API folosesc modulul real `src/lib/api.js`, cu Supabase și fetch înlocuite prin dependențe de test. Comanda include `--experimental-vm-modules`, necesar modulului VM din Node 22. Mesajul Node despre caracterul experimental se referă la mecanismul de testare.

Suita browser pornește singură un Vite separat pe **127.0.0.1:5186**, fără reutilizarea unui server existent. Pentru fiecare scenariu pornește Express pe un port local liber și o bază PGlite nouă, în memorie, cu SQL 008/017/018/009/010/020/021/022. La final serverul și baza sunt închise. Portul 5186 trebuie să fie liber. Aplicația normală de pe 5173/3000 poate rămâne pornită.

Autentificarea și Admin API sunt simulate; logica aplicației de conturi/parole rămâne serviciul real. Operațiile de proprietăți, inspecții, chirii și sinteză trec prin routerele/serviciile reale și clientul Supabase spre SQL-ul local. Providerul fixture este `https://auth-fixture.invalid`, interceptat în browser; cererile externe neprevăzute fac scenariul să eșueze. Serverul Vite de test nu citește `.env` sau `.env.local` și nu folosește proxy-ul aplicației către backend-ul de dezvoltare. Nu există un parametru care să redirecționeze testele automate către o bază Supabase reală.

Rapoartele, capturile și trace-urile sunt în `frontend/playwright-report` și `frontend/test-results`, ignorate de Git. Ele conțin exclusiv datele fixture. Nu folosi aceste teste cu parole sau conturi reale.

## Integrare continuă

`.github/workflows/tests.yml` configurează aceleași verificări la push și pull request: Node 22, `npm ci` pentru ambele module, backend, frontend API, lint, build, Chromium și scenarii desktop/mobil. Nu cere secrete CI. La eșec păstrează artefactele browser timp de 7 zile. Rularea GitHub Actions poate fi confirmată numai după publicarea modificărilor; verificarea locală nu este raportată ca o rulare CI.

## Acceptare în aplicația reală

Pentru T9/T10 vezi [ghidul chiriilor](T9_RENTS.md) și [ghidul dashboard-ului](T10_DASHBOARD.md). Pentru ștergerea proprietăților, aplică migrarea 022 și activează operația în backend conform [README-ului](../README.md). Testele automate nu instalează și nu modifică proiectul Supabase.

Folosește conturi și date dedicate testării și introdu parolele local, în aplicație. Nu trimite parole, chei sau tokenuri în chat. Rezervă o proprietate de test pentru ștergerea definitivă a acesteia și a istoricului asociat. Nu testa scrieri pe o proprietate reală importantă.

1. **Administrator — inspectori:** autentifică-te → Inspectori → Adaugă inspector. Verifică numele/emailul și afișarea parolei temporare. Salveaz-o local, apoi ascunde-o cu **Am salvat parola**. Editează datele contului. Nu există ștergere permanentă.
2. **Prima autentificare:** într-o fereastră privată, autentifică inspectorul nou. Trebuie să apară obligatoriu schimbarea parolei. Confirmări diferite/parola actuală greșită trebuie respinse. După schimbare, autentifică-te cu parola nouă și verifică accesul la proprietăți; meniul Inspectori și chiriile lipsesc.
3. Ca administrator, creează o proprietate de test, editează suprafața și verifică indicatorii la revenire. Pentru conflict, deschide aceeași proprietate în două ferestre, salvează în prima și încearcă să o ștergi din a doua. Aplicația cere reîncărcarea versiunii curente.
4. Pe o proprietate dedicată ștergerii, adaugă o chirie curentă, una viitoare și o corecție pentru data curentă. Verifică istoricul și totalurile separate pe monedă. Ca inspector, adaugă și o inspecție cu reparație. Revino ca administrator, alege **Șterge proprietatea** și verifică avertismentul. Anularea păstrează proprietatea și istoricul. Confirmarea le elimină și recalculează indicatorii.
5. **Inspector:** deschide o altă proprietate de test și înregistrează o inspecție. Verifică istoricul și starea tehnică din dashboard la revenire. Nu trebuie să poți modifica proprietatea sau vedea chirii. Detaliile funcțiilor de inspecții/reparații rămân în verificările T25 ale colegului.
6. **Dezactivare cu sesiune existentă:** păstrează inspectorul autentificat în fereastra privată. Ca admin dezactivează-l. În fereastra inspectorului, **Actualizează portofoliul** trebuie să refuze accesul. Reactivează-l ca admin și verifică revenirea accesului. Resetarea parolei impune din nou schimbarea obligatorie.
7. **Filtre și mobil:** caută după nume/adresă, județ/UAT și tip; deschide detalii și revino. Filtrele/pagina se păstrează. Verifică resetarea rezultatului gol și afișarea pe un ecran îngust.

Raportează pașii trecuți sau eroarea observată, rolul folosit și acțiunea exactă. Nu este necesar să trimiți conținutul proprietăților. Acceptarea acestor fluxuri în conturile reale se înregistrează separat de rezultatele fixture.

## Dovezi și limite

Rezultatele concrete ale implementării sunt în [T23_RESULTS.md](T23_RESULTS.md). Reexecută suita după integrarea următoarelor modificări ale colegilor (T26), în special callback-urile hartă–proprietate și reparațiile. Suita actuală nu înlocuiește testarea Supabase Auth/PostgREST reală, încărcarea GIS, emailurile, rollback-ul infrastructurii sau stresul cu conexiuni PostgreSQL multiple.
