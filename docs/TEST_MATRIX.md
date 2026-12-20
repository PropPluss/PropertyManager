# T23 — matricea verificărilor

Scop: autentificare, permisiuni și administrarea proprietăților, inclusiv integrarea cu T9/T10. Testele specifice motorului GIS (T24), reparațiilor și detaliilor modulului de inspecții (T25) rămân responsabilitatea colegilor. Sunt păstrate testele existente pentru inspecții și sunt verificate limitele comune de acces și actualizare a dashboard-ului.

## Cerințe și dovezi automate

| ID | Cerință verificată | Dovezi din repository |
| --- | --- | --- |
| AUTH-01 | Semnătură JWT, issuer/audience/expiry, algoritmi acceptați, rotația cheilor, rol din metadate de încredere | `backend/test/auth.test.js` — verificatorul real, JWKS/Auth controlate |
| AUTH-02 | Dezactivarea, banul, schimbarea rolului și schimbarea obligatorie a parolei invalidează drepturile unei identități existente | `auth.test.js`, `permissions.test.js` PERM-03/05/06; `e2e/auth.spec.cjs` AUTH-UI-02/03 |
| AUTH-03 | Crearea inspectorului, editarea, dezactivarea/reactivarea, resetarea parolei, fără ștergere permanentă | `users.test.js`; `e2e/auth.spec.cjs` USERS-UI-01; parolele sunt exclusiv de test |
| AUTH-04 | Prima autentificare obligă schimbarea parolei; nepotrivirea confirmării și parola actuală incorectă nu permit schimbarea | `users.test.js`, `permissions.test.js` AUTH-UI-01 boundary; `e2e/auth.spec.cjs` AUTH-UI-02 |
| API-01/02 | Tokenul nu poate fi suprascris de apelant și nu poate fi trimis unei alte origini sau unui URL din afara `/api/` | `frontend/test/api.test.cjs` API-01/02 |
| API-03/05/08 | Citirile concurente împart reînnoirea sesiunii; cel mult o reîncercare; se folosește sesiunea deja reînnoită | `api.test.cjs` API-03/05/08 |
| API-04 | POST/PATCH/PUT/DELETE nu sunt reînnoite/retrimise automat după 401 | `api.test.cjs` API-04 |
| API-06/07/09/10/11/12 | Anularea, schimbarea contului, logout, erorile de rețea/reînnoire și validare au rezultate controlate; blocarea reînnoirii este eliberată după eșec | `api.test.cjs`; PORTFOLIO-UI-02 și RENT-UI-05 |
| PERM-01 | Admin și inspector: listă, detalii, locații hartă, istoric de inspecții și sinteză nefinanciară | `properties.test.js`, `permissions.test.js`, `portfolio.test.js` |
| PERM-02/03/04 | Doar admin poate modifica proprietăți; anonimul, contul dezactivat și parola temporară nu pot folosi modulele | `permissions.test.js` — rute Express și RLS PostgreSQL reale |
| PERM-05/06 | `user_metadata.role` nu acordă drepturi; metadatele curente și banul au prioritate față de identitatea veche | `auth.test.js`, `permissions.test.js` |
| PERM-07 | Inspecțiile se scriu doar de inspectorul propriu; nu se poate schimba inspectorul prin UPDATE | `inspections.test.js`, `permissions.test.js`; PROPERTY-UI-03 |
| PERM-08 | Funcțiile private și `auth.users` nu sunt accesibile aplicației; RPC-urile au EXECUTE restrâns, rol verificat și search_path gol | `permissions.test.js`, `rents.test.js`, `portfolio.test.js` |
| PROPERTY-01 | CRUD, validare, UUID, coordonate, date calendaristice, zecimale exacte și proiecție minimă a locațiilor | `properties.test.js`; `permissions.test.js` PERM-04; PROPERTY-UI-01 |
| PROPERTY-02 | If-Match previne pierderea actualizărilor; formularul păstrează draftul și permite reîncărcarea | `properties.test.js`, `permissions.test.js`; PROPERTY-UI-02 |
| DATA-01 | Administratorul șterge proprietatea și toate chiriile, inspecțiile și reparațiile ei într-o tranzacție. O versiune depășită sau o eroare păstrează proprietatea și istoricul | `permissions.test.js` DATA-01 cu FK reale, `rents.test.js` și RENT-UI-03 |
| RENT-01 | Istoric append-only, aplicabilitate azi/viitor/trecut, corecții pe aceeași dată și zero distinct de lipsă | `rents.test.js`; RENT-UI-01 |
| RENT-02 | Zecimale foarte mari, monede, precizie, validare și conflictul cu o constrângere existentă | `rents.test.js`; RENT-UI-02/05 |
| RENT-03 | Retrimiterea aceleiași chei nu dublează rânduri; salvarea neconfirmată îngheață draftul și permite reîncercarea explicită | `rents.test.js`; RENT-UI-02/03 |
| RENT-04 | Chiria curentă și paginarea inspecțiilor sunt independente de pagina istoricului de chirii | `rents.test.js`; RENT-UI-04 cu ambele istorice având peste 20 de rânduri |
| PORTFOLIO-01 | Indicatori pentru toate rezultatele, fără multiplicarea sumelor prin istorice; o singură cerere RPC pentru pagină și sinteză | `portfolio.test.js` — 25 de proprietăți și istorice multiple; PORTFOLIO-UI-01 |
| PORTFOLIO-02 | Sume exacte pe monedă, suprafețe necunoscute, stare tehnică aplicabilă și reparații indisponibile distinct de zero | `portfolio.test.js`; `permissions.test.js` PORTFOLIO-DB-01 pentru egalități dată/timestamp/ID |
| PORTFOLIO-03 | Chiriile lipsesc pentru inspector la limitele SQL/API/UI | `portfolio.test.js`, `rents.test.js`; PROPERTY-UI-03 |
| PORTFOLIO-04 | Filtre literale, coduri normalizate cu valori originale păstrate, tipuri vechi, sortare stabilă și pagini valide | `portfolio.test.js`; PORTFOLIO-UI-01/04 |
| PORTFOLIO-05 | Filtrele/pagina supraviețuiesc detaliilor; datele noi recitesc indicatorii; rezultatele vechi sunt ignorate | PORTFOLIO-UI-01/02/04, PROPERTY-UI-01/03, RENT-UI-01 |
| PORTFOLIO-06 | SQL absent: listă de bază disponibilă; filtrele nu sunt ignorate; erorile providerului sunt tratate separat | `portfolio.test.js`; PORTFOLIO-UI-02/03 |
| UI-01 | Desktop și mobil: fluxuri reale, formulare, confirmări, etichete și fără overflow orizontal pentru date mari | Toate cele 16 scenarii Playwright rulează pe Chromium 1440×1000 și 375×900; aserțiuni de comportament, fără snapshot-uri CSS |

Fișierele backend din tabel sunt în `backend/test/`; fișierele browser sunt în `frontend/e2e/`. Detaliile rulării, limitele și acceptarea pe Supabase sunt în [TESTING.md](TESTING.md).

## Matricea permisiunilor

| Operație | Administrator | Inspector | Parolă temporară | Dezactivat / anonim |
| --- | --- | --- | --- | --- |
| Proprietăți: listă/detalii/locații/sinteză nefinanciară | Da | Da | Nu | Nu |
| Proprietăți: creare/editare/ștergere | Da. Editarea și ștergerea cer versiunea curentă. Ștergerea elimină și istoricul asociat. | Nu | Nu | Nu |
| Inspectori: creare/editare/dezactivare/resetare | Da | Nu | Nu | Nu |
| Chirii: citire/înregistrare/totaluri | Da | Nu | Nu | Nu |
| Istoric inspecții al proprietății | Da | Da, prin proiecția autorizată | Nu | Nu |
| Inspecții: înregistrare/editare | Nu | Propriile înregistrări | Nu | Nu |
| Identitate și schimbarea propriei parole | Da | Da | Da, flux obligatoriu | Nu |

Prețul de achiziție își păstrează vizibilitatea existentă. Restricția financiară nouă se referă la chirii. Ștergerea permanentă a conturilor rămâne exclusă prin decizia utilizatorului.

## Limite explicite

- PostgreSQL local execută SQL-ul real, cu RLS și FK, prin PGlite. Nu reproduce serverul Supabase/PostgREST, rețeaua sau autentificarea reală. Adapterul testează doar operațiile necesare serviciilor.
- Testele JWT verifică semnături reale cu chei de test. Testele browser înlocuiesc Supabase Auth cu un provider controlat; ele nu pretind verificarea criptografică a tokenului de browser sau livrarea emailurilor.
- PGlite serializează conexiunea. DATA-01 verifică ștergerea întregului istoric, inclusiv înregistrările adăugate imediat înainte de tranzacție, și revenirea integrală când o cheie străină împiedică ștergerea. Contenția între conexiuni PostgreSQL rămâne o verificare de staging în T26.
- Geometria, performanța hover și integrarea reală ArcGIS nu fac parte din această suită. Catalogul GeoJSON local este reutilizat în formulare/filtre; cererile externe neprevăzute fac testul să eșueze.
- Scripturile aplicate în fixture și trecerea testelor nu sunt dovada politicilor aplicate pe Supabase. Acceptarea live și verificările de după integrarea colegilor sunt înregistrate separat.
