# T23 — rezultate și acceptare

Verificare locală: **2026-12-17**, branch `feat/alin-remaining-tasks`, pornind de la `main` la `34ec7be` și implementările T9/T10 din același branch. T23 adaugă teste, fixture-uri, comenzi, documentație și configurarea CI. Nu modifică logica aplicației sau schema proiectului Supabase.

Rezultatele descriu comportamentul verificat la acea dată. Comportamentul actual al ștergerii proprietăților și istoricului este descris în [matricea de teste](TEST_MATRIX.md).

| Verificare | Rezultat local |
| --- | --- |
| Backend `npm test` | **150 teste trecute**, 0 eșecuri |
| Frontend `npm test` | **12 teste trecute**, 0 eșecuri |
| Playwright `npm run test:e2e` | **32 scenarii trecute**: 16 pe desktop și aceleași 16 pe mobil; 0 erori JavaScript/neprevăzute de rețea |
| Frontend ESLint | Trecut, inclusiv fișierele CommonJS de test |
| Frontend build | Trecut, cod de ieșire 0; avertismentul existent despre dimensiunea bundle-ului ArcGIS rămâne |
| `git diff --check` | Trecut |
| Aplicația normală | Backend `/health`: `ok`; frontend 5173: HTTP 200 |

Comenzile sunt documentate în [TESTING.md](TESTING.md), iar fiecare cerință este legată de testele sale în [TEST_MATRIX.md](TEST_MATRIX.md). Rularea locală a folosit Node 22.24.0, Playwright 1.66.0, Chromium descărcat prin Playwright și PGlite 0.6.3. Niciuna dintre verificările automate nu folosește un cont sau o cheie Supabase reală.

Cele 150 de teste backend includ cele 130 existente după T9/T10 și 20 de verificări noi raportate de runner (19 subteste și suita părinte). Sunt testate RLS/RPC reale, demotarea/dezactivarea unui cont cu identitate existentă, metadate de utilizator care încearcă să acorde roluri, schimbarea obligatorie a parolei, versiuni de editare și FK care blochează ștergerea când istoricul apare după precheck. Testele criptografice JWT existente sunt păstrate.

Cele 12 teste frontend execută modulul real al clientului API. Verifică destinațiile permise, izolarea tokenului, reînnoirea partajată, recuperarea după o reînnoire eșuată, anularea, schimbarea contului/logout, erorile și lipsa retrimiterii automate a salvărilor.

Scenariile Playwright acoperă autentificarea, prima schimbare de parolă, conturile de inspectori, CRUD și conflictul de versiune al proprietăților, chirii/istoric/reîncercare explicită, precizie, pagina independentă a inspecțiilor, filtre/indicatori, anularea cererilor vechi, lipsa SQL și ștergerea ultimei proprietăți de pe o pagină. Bazele sunt noi pentru fiecare test și sunt închise la final. Datele/credențialele sunt exclusiv fixture; nu există mutații pe proiectul utilizatorului.

## Configurația live observată

O verificare **numai a metadatelor API** a confirmat prezența `property_rent_history`, `record_property_rent` și `property_portfolio` în proiectul Supabase. Nu au fost citite înregistrări ale aplicației. Prezența funcțiilor nu confirmă toate granturile/politicile și nu înlocuiește acceptarea pe conturi reale.

Utilizatorul a cerut trecerea la T23 după T10; aceasta este autorizarea de a continua. Nu este înregistrată ca dovadă că agentul a testat independent toate fluxurile live.

## Acceptare live și verificări ulterioare

- [x] Administrator: creare/editare/ștergere proprietate fără istoric și conflict între două ferestre.
- [x] Inspector nou: parolă temporară obligatorie, schimbare, autentificare cu parola proprie.
- [x] Drepturi: inspectorul nu poate administra conturi/proprietăți/chirii; dezactivarea și resetarea afectează o sesiune existentă.
- [x] La data verificării T23, istoricul chiriilor și inspecțiilor era păstrat, iar valorile curente și indicatorii se reciteau. Ștergerea unei proprietăți cu istoric era blocată la acea dată.
- [x] Filtre, revenire din detalii și ecran îngust pe aplicația reală.
- [ ] GitHub Actions: rulare după commit/push; workflow-ul este configurat, fără a pretinde o rulare remote deja efectuată.
- [ ] T26: regresie după integrarea callback-urilor GIS și modulului de reparații; testarea concurenței PostgreSQL pe conexiuni multiple într-un mediu de staging dedicat.

Utilizatorul a confirmat „all checked” la 2026-12-17 după parcurgerea verificărilor finale și a autorizat commit/push. Bifările de mai sus înregistrează acceptarea raportată de utilizator, separat de verificările automate ale agentului. Retestarea integrărilor viitoare rămâne în T26; pașii sunt în [ghidul de testare](TESTING.md#acceptare-în-aplicația-reală).
