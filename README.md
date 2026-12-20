# Property Manager - Echipa Prop+ 

Aplicatie web care permite gestionarea proprietatilor si administrarea acestora. Aplicatia dispune de mai multe view-uri, atat pe o harta interactiva, cat si intr-un tabel si dashboard.

## Configurare și verificarea fluxurilor

- [T9 — chirii și istoric](docs/T9_RENTS.md)
- [T10 — dashboard, indicatori și filtre](docs/T10_DASHBOARD.md)
- [T23 — teste automate și acceptare](docs/TESTING.md)
- [Matricea cerințelor și permisiunilor](docs/TEST_MATRIX.md)

Aplică [021_repairs_with_inspections.sql](backend/sql/021_repairs_with_inspections.sql) în Supabase după `020_repair_management.sql`, înainte de a publica aplicația actualizată. La aplicare, fiecare reparație trebuie să aibă o inspecție asociată aceleiași proprietăți. Inspectorul poate semnala opțional o reparație din formularul **Adaugă inspecție**, iar cele două înregistrări se salvează în aceeași tranzacție.

Aplică [022_property_deletion.sql](backend/sql/022_property_deletion.sql) după `021_repairs_with_inspections.sql` pentru ștergerea proprietăților. În backend, `PROPERTY_DELETE_ENABLED=true` activează operația. După confirmare, administratorul șterge definitiv proprietatea și toate chiriile, inspecțiile și reparațiile asociate în aceeași tranzacție.

[023_map_filters.sql](backend/sql/023_map_filters.sql) încarcă starea tehnică, tipul și situația reparațiilor odată cu punctele de pe hartă. Se aplică după `021_repairs_with_inspections.sql`. Până la aplicare, filtrele folosesc funcțiile existente ale portofoliului și reparațiilor.
