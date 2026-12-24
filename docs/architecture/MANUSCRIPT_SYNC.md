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
- **Klijent:** `lib/manuscript/cloud-sync.ts` (čista logika: `planSync`, hash, meta i pristanak u
  localStorageu), `app/pisi/components/use-cloud-sync.ts` (hook), `cloud-sync-control.tsx` (UI).
- **Privatnost:** `/privatnost` odjeljak 5a.
