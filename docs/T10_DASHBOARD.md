# T10 — portofoliu, indicatori și filtre

Pagina existentă **Proprietăți** oferă indicatori pentru întregul portofoliu filtrat și un tabel de 20 de proprietăți pe pagină. Administratorul păstrează operațiile CRUD și chiriile; inspectorul păstrează accesul la proprietăți și inspecții. Filtrele și pagina se păstrează la revenirea din detalii. Revenirea după o salvare recitește lista și indicatorii.

## Activare în Supabase

1. T8 și T9 trebuie să fie configurate (`008_property_access.sql`, `009_rent_management.sql`), iar tabelul `inspections` trebuie să existe cu structura documentată. Pentru operațiile de inspecții sunt necesare în continuare scripturile colegului `017_inspection_registration.sql` și `018_inspection_edit_and_history.sql`.
2. Deschide proiectul Supabase → **SQL Editor → New query**, cu rolul implicit `postgres`.
3. Deschide `backend/sql/010_property_dashboard.sql` din proiect, copiază întregul conținut în editor și apasă **Run**.
4. Rezultatul final trebuie să fie **`t10_dashboard_configured = true`**. Scriptul este tranzacțional și poate fi rulat din nou.
5. Reîncarcă aplicația → **Proprietăți**. Dacă pagina era deja deschisă, poți apăsa **Actualizează portofoliul**.

Scriptul adaugă/actualizează două funcții: normalizarea privată a codurilor administrative și funcția publică de citire `property_portfolio(integer,jsonb)`. Retrage execuția generală a acestor funcții și permite apelarea funcției publice doar rolului `authenticated`; funcția verifică suplimentar rolul și starea actuală a contului. Solicită reîncărcarea cache-ului PostgREST. Nu modifică structurile tabelelor, politicile existente sau înregistrările aplicației. Nu este necesară o cheie nouă în `.env`.

Înainte de activare rămâne disponibilă lista de bază, cu un mesaj că indicatorii nu sunt încă disponibili. O cerere cu filtre nu este executată ca și cum filtrele ar fi fost aplicate: primește explicit `DASHBOARD_NOT_CONFIGURED`. Alte erori ale bazei nu sunt mascate prin revenirea la lista de bază.

## Definițiile indicatorilor

| Indicator | Regulă |
| --- | --- |
| Proprietăți | Numărul tuturor proprietăților care corespund filtrelor, indiferent de pagina tabelului |
| Suprafață cunoscută | Suma exactă a suprafețelor nenule; separat sunt afișate numărul proprietăților cu/fără suprafață. Dacă nicio suprafață nu este cunoscută, se afișează `—` |
| Chirii lunare curente | Doar administrator: câte o chirie aplicabilă per proprietate, după regula T9; sume exacte, separat pentru fiecare monedă. Zero este configurat; lipsa chiriei este distinctă. Nu reprezintă plăți încasate |
| Stare tehnică | Câte o ultimă inspecție cu `inspection_date <= data Europe/Bucharest`; ordinea este `inspection_date DESC, created_at DESC NULLS LAST, id DESC`. Sunt incluse constatările tuturor inspectorilor autorizați, indiferent de cine vizualizează portofoliul |
| Distribuții | Numere de proprietăți grupate după județ, UAT și tip; codurile vechi neidentificate rămân vizibile |

Inspecțiile viitoare rămân în istoric, dar nu determină starea tehnică de astăzi. Proprietățile fără inspecție aplicabilă și cele cu o stare veche necunoscută sunt categorii separate. Indicatorul de reparații nu este afișat până la livrarea regulilor/statusurilor din T20/T21 de către Radu; API-ul raportează `repairs.available = false`.

Noile câmpuri de chirii sunt omise pentru inspector în SQL și în API. Vizibilitatea existentă a prețului de achiziție nu este schimbată. Nu se presupune o monedă a achiziției, nu se însumează monede diferite și nu se deduce ocuparea proprietății.

## Flux de verificare

1. Ca administrator, deschide **Proprietăți**. Compară numărul de proprietăți cu lista; la peste 20, totalul trebuie să includă și paginile următoare.
2. Introdu un fragment de nume/adresă și apasă **Aplică filtrele**. Selectează un județ și un UAT, apoi aplică din nou. Lista, indicatorii și distribuțiile trebuie să descrie aceeași selecție. Schimbarea județului golește selecția UAT.
3. Selectează un tip și ordinea **Nume (A–Z)**. Dacă ai mai multe pagini, treci la pagina următoare → **Vezi detalii** → **Înapoi la proprietăți**. Filtrele și pagina trebuie păstrate. **Resetează filtrele** revine la întregul portofoliu, pagina 1.
4. Din detaliile unei proprietăți, înregistrează o chirie curentă și revino. Rândul și totalul în moneda respectivă se actualizează. O chirie cu dată viitoare nu schimbă totalul curent.
5. Editează datele unei proprietăți și revino în listă. Verifică indicatorul corespunzător; dacă proprietatea nu mai corespunde filtrelor, ea dispare din selecție. Ștergerea ultimei proprietăți de pe ultima pagină revine automat la o pagină existentă. Protecția ștergerii proprietăților cu istoric rămâne activă.
6. Ca inspector, deschide **Proprietăți**: indicatorii generali și stările tehnice sunt vizibile, chiriile sunt absente. Din detalii poți continua fluxul existent de inspecții; o inspecție aplicabilă salvată se reflectă la revenirea în listă.
7. Verifică un rezultat gol și butonul de resetare. Pe telefon, cardurile și filtrele se așază vertical, iar proprietățile folosesc prezentarea adaptată ecranului.

## Contract și verificare tehnică

`GET /api/properties?page=1&q=central&county_code=12&uat_code=54975&property_type=Apartament&sort=created_desc`

Păstrează `{ properties, page, hasMore }` și adaugă `{ total, summary, asOfDate, appliedFilters, filterOptions, portfolioAvailable }`. Valorile zecimale și sumele sunt șiruri; numărătorile sunt numere întregi. API-ul apelează un singur RPC pentru lista și sinteza aceleiași selecții; nu face câte o cerere de chirii/inspecții pentru fiecare proprietate. Detaliile, istoricele, operațiile CRUD și `/api/properties/map` își păstrează contractele.

Filtre: căutare literală fără sintaxă SQL sau wildcard (`q`, maximum 200 caractere), județ/UAT (64), tip exact (256), sortare `created_desc` sau `name_asc`. UAT fără județ este invalid; un UAT care nu aparține județului ales produce un rezultat gol. Codurile numerice sunt comparate fără zerourile de început, păstrând valorile originale în proprietăți. Tipurile și codurile vechi sunt incluse în opțiunile filtrului. Pagina este între 1 și 999999, cu 20 de rânduri; o pagină prea mare este ajustată la ultima pagină existentă (1 pentru rezultat gol).

Cu Node 22 și dependențele instalate:

```powershell
cd backend
npm test
cd ../frontend
npm run lint
npm run build
```

`backend/test/portfolio.test.js` rulează SQL-ul real în PostgreSQL izolat (PGlite), fără chei Supabase. Verifică peste o pagină de date, istorice multiple, precizie, monede, drepturi directe SQL/API, filtre, paginare, ștergere, erori și reexecutarea scriptului. Verificările locale în browser folosesc autentificare de test și aceeași bază izolată; acceptarea pe proiectul Supabase se face separat după activarea de mai sus.
