# Spremanje rukopisa na račun (opt-in sinkronizacija)

Rukopis je local-first (IndexedDB). Prijavljeni trajni račun može uključiti spremanje na račun
uz izričit pristanak (`manuscript-sync-v1`); tada se zadnja verzija svakog rukopisa čuva na
poslužitelju i otvara na drugom uređaju.

- **Shema:** Lekta migracija `0213_katedra_manuscript_sync.sql` (tablica `katedra_manuscript_sync`,
  RPC `katedra_put_manuscript`). RLS: vlasnik smije samo čitati i brisati; upis samo kroz RPC.
  Brisanje računa briše kopije kaskadno (`auth.users`).
- **Zastavica:** `KATEDRA_MANUSCRIPT_SYNC_ENABLED=true` tek nakon `supabase db push` migracije 0213
  na ciljanu bazu. Bez zastavice `/api/manuscripts*` vraća 404 `{ code: 'disabled' }`, a sučelje
  ne nudi sinkronizaciju.
- **API:** `GET /api/manuscripts` (popis bez sadržaja), `GET|PUT|DELETE /api/manuscripts/:projectKey`.
  Poslužitelj validira rukopis (`validateStoredManuscript`), sam računa SHA-256 kanonskog JSON-a i
  šalje ga RPC-u; klijentskom hashu se ne vjeruje.
- **Izvoz računa:** `GET /api/account/export` sadrži spremljene rukopise do 4 MB ukupno; ostali se preuzimaju po radu
  (`?rukopis=<projectKey>`, isti oblik kao lokalni backup). Ne ovisi o zastavici; ako čitanje ne uspije, datoteka to kaže.
- **Konkurentnost:** optimistična po reviziji. `conflict` otvara dijalog: "Učitaj verziju s računa"
  (lokalna verzija ide u povijest verzija) ili "Zadrži verziju s ovog uređaja" (upis na reviziju s računa).
  Ništa se ne prepisuje bez odluke.
- **Revizija računa** (meta u localStorageu) zapisuje se tek kad je i tekst potvrđeno zapisan na uređaju. Inače bi se
  nakon osvježavanja s punom pohranom stari tekst poslao preko novijeg. Tekst koji se zamjenjuje prvo se arhivira.
- **Povijest verzija** je samo na uređaju: `lib/manuscript/version-store.ts`, u istoj IndexedDB pohrani kao kopije rada
  (`snapshots`), bez granice veličine rukopisa, s granicom broja po vrsti. Stara povijest iz localStoragea prenosi se pri
  otvaranju rada i briše tek nakon potvrđenog upisa; localStorage ostaje zamjena kad IndexedDB ne radi. Kad je pohrana
  puna, najnoviji tekst ima prednost pred najstarijim verzijama. Brisanje rada i odjava uklanjaju i verzije.
- **Klijent:** `lib/manuscript/cloud-sync.ts` (čista logika: `planSync`, hash, meta i pristanak u
  localStorageu), `app/pisi/components/use-cloud-sync.ts` (hook), `cloud-sync-control.tsx` (UI).
- **Privatnost:** `/privatnost` odjeljak 5a.
