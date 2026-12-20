# T9 — chirii și istoric

Administratorul poate înregistra valori lunare în RON/EUR și poate consulta istoricul unei proprietăți. Inspectorul păstrează accesul la proprietăți și inspecții; secțiunea și API-urile de chirii sunt rezervate administratorului.

O valoare nouă adaugă un rând în `rents`. Istoricul rămâne disponibil pe durata existenței proprietății. Confirmarea ștergerii proprietății elimină și întregul ei istoric de chirii. Chiria curentă este valoarea cu cea mai recentă `effective_from` care nu depășește data curentă din Europe/Bucharest. Pentru aceeași dată se folosesc `created_at DESC, id DESC`. Valorile viitoare sunt programate. Zero este o valoare configurată, distinctă de absența unei chirii.

## Activare în Supabase

1. Este necesară configurarea existentă din `backend/sql/008_property_access.sql` și structura documentată a tabelului `rents`. T9 nu cere schimbarea coloanelor sau relațiilor. SQL-ul pentru inspecții 017/018 rămâne independent și este necesar pentru fluxul lor existent.
2. Deschide proiectul Supabase → SQL Editor → New query, cu rolul implicit `postgres`.
3. Copiază integral `backend/sql/009_rent_management.sql` și apasă Run.
4. Rezultatul final trebuie să fie `t9_access_configured = true`. Dacă există o eroare, păstrează mesajul complet pentru diagnosticare. Scriptul este tranzacțional și poate fi rulat din nou.
5. Reîncarcă aplicația și deschide o proprietate ca administrator. Dacă funcțiile nu sunt încă disponibile, secțiunea de chirii afișează o eroare separată; datele proprietății și istoricul inspecțiilor rămân accesibile.

Scriptul adaugă funcții de citire/salvare și modifică permisiunile pentru `rents`; nu modifică înregistrările existente. Comenzile `REVOKE` și `DROP POLICY` țin de drepturi/politici, nu șterg proprietăți sau chirii. Scrierea este permisă prin funcția controlată de înregistrare; inserarea, modificarea și ștergerea directă a istoricului prin rolurile aplicației sunt retrase. Funcțiile verifică rolul și starea curentă a contului, au `search_path` gol și execuție restrânsă.

Scriptul notifică reîncărcarea cache-ului PostgREST. Pentru un mesaj persistent despre funcții lipsă, verifică mai întâi rezultatul scriptului; mecanismul de refresh este descris în [documentația Supabase](https://supabase.com/kb/troubleshooting/refresh-postgrest-schema).

## Flux de verificare

1. Autentifică-te cu administratorul → Proprietăți → Vezi detalii. Sub datele proprietății apare secțiunea **Chirii**, alături de istoricul inspecțiilor.
2. Apasă **Înregistrează chirie**. Introdu `2500,00`, moneda RON și data de astăzi. **Salvează chiria**. Valoarea apare drept chirie curentă, iar în istoric are starea **Curentă**.
3. Înregistrează `2800,00 RON` cu o dată viitoare. În istoric apare **Programată**; chiria curentă rămâne `2500,00 RON`. **Actualizează chiriile** recitește data/valoarea aplicabilă de pe server.
4. Înregistrează `2600,00 RON` cu aceeași dată ca prima valoare. Istoricul păstrează ambele rânduri, iar ultima valoare aplicabilă devine curentă. Dacă baza existentă are o constrângere de unicitate pentru proprietate/dată, aceasta este păstrată și aplicația afișează conflict; regula se revizuiește înainte de orice schimbare a constrângerii.
5. Verifică **Anulează**, paginarea istoricului și o valoare `0,00`: anularea nu salvează, iar zero nu apare drept „Chirie neconfigurată”. Sumele și monedele istorice rămân exacte și nu se convertesc automat.
6. Pe o proprietate dedicată testului de ștergere, înregistrează o chirie, apoi alege **Șterge proprietatea** și confirmă. Verifică dispariția proprietății și actualizarea totalului în moneda chiriei șterse. Toate valorile din istoricul acelei proprietăți sunt șterse.
7. Ieși din cont și autentifică-te ca inspector. Poți consulta proprietatea/inspecțiile; secțiunea și operațiile de chirii nu sunt disponibile.

La o salvare neconfirmată, formularul păstrează aceeași cerere și blochează editarea câmpurilor. **Reîncearcă aceeași salvare** folosește același identificator și nu dublează rândul. **Închide și verifică istoricul** recitește istoricul; verifică rezultatul înainte să începi o altă înregistrare.

## Contracte API

- `GET /api/properties/:id/rents?page=1` → `{ rents, currentRent, page, hasMore, asOfDate }`. Administrator; 20 de rânduri/pagină. `currentRent` se calculează din întregul istoric și poate să nu fie pe pagina afișată.
- `POST /api/properties/:id/rents`, header UUID `Idempotency-Key`, body `{ amount: "2500.00", currency: "RON", effective_from: "YYYY-MM-DD" }` → `{ rent, currentRent, asOfDate }`, status 201 atât pentru creare, cât și pentru retrimiterea identică, conform convenției existente a inspecțiilor.
- Sumele noi sunt șiruri zecimale nenegative cu maximum 30 de cifre întregi și două zecimale; API-ul folosește punctul. Formularul acceptă și virgula. Sumele istorice pot avea precizie/monedă diferită și se citesc fără rotunjire.
- Câmpurile de sistem nu sunt acceptate în body. Data/ID-ul proprietății, cheia cererii și drepturile sunt validate. Aceeași cheie cu date diferite produce 409. Chiriile pot fi șterse din aplicație împreună cu proprietatea prin `DELETE /api/properties/:id`.
- Monedele nu se însumează sau convertesc în T9; dashboard-ul T10 reutilizează funcția privată `current_rent_rows(date, uuid default null)` cu valori numeric exacte, grupate separat pe monedă. Activarea sa este descrisă în [ghidul T10](T10_DASHBOARD.md).

Salvarea și reconcilierea identificatorului se execută în aceeași funcție SQL, cu blocarea cheii părinte și constrângerea PK existentă. Dacă o coloană numerică existentă ar rotunji suma nouă, operația este anulată, în loc de a salva altă valoare. Constrângerile existente nu sunt eliminate.

## Verificări tehnice

Cu Node 22 și dependențele instalate:

```powershell
cd backend
npm ci
npm test
cd ../frontend
npm ci
npm run lint
npm run build
```

Testele pentru chirii folosesc PGlite ca dependență de dezvoltare, execută scripturile SQL reale pe o bază izolată și nu cer o cheie Supabase. Acoperă RLS/RPC, păstrarea istoricului, date aplicabile, precizie, idempotency, roluri, limite și FK. Testele locale de browser acoperă formularele, erorile/reîncercarea, paginarea, mobilul și integrarea cu proprietăți/inspecții. Validarea finală în proiectul Supabase se face separat, după aplicarea scriptului și confirmarea fluxului de către utilizator.
