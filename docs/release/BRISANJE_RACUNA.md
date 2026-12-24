# Brisanje računa: što postoji i što još treba

Stanje 24. 12. 2026. Ovo je priprema, ništa od navedenog nije uključeno.

## Zaključak

Lektina baza već ima cijeli postupak brisanja (`0212_academic_account_deletion.sql`, dopunjen u `0213`). Obje su migracije
upisane na produkciji i na stagingu. `POST /api/account/delete` i dalje uvijek vraća 503 jer ga Katedra nikad ne poziva.
Preostali posao je poslužiteljski dio u Katedri, uz nekoliko odluka i dopuna u Lekti.

## Postupak koji baza traži

Sve tri funkcije smije zvati samo poslužitelj (`service_role`). Svaka se smije ponoviti bez štete.

1. `academic_account_deletion_begin(uid)` zaustavlja pokrenute AI poslove, skriva projekte i vraća popis datoteka.
2. Poslužitelj briše te datoteke kroz Storage API. SQL ih ne može obrisati.
3. `academic_account_deletion_finalize(uid)` odbija nastaviti dok postoji ijedna datoteka. Zatim arhivira zapise o plaćanju bez
   oznake korisnika, briše podatke i iz kataloga provjerava da nije ostao nijedan redak.
4. Poslužitelj briše identitet (`auth.admin.deleteUser`), čime prestaju i prijave na svim uređajima.
5. `academic_account_deletion_complete(uid)` potvrđuje da nema identiteta, datoteka ni redaka. Tek tada je račun obrisan.

## Što treba u Katedri

- Ruta provodi korake 1 do 5 i javlja uspjeh samo na `completed`. Prekid u sredini nastavlja se ponovnim pozivom. Nakon koraka 4
  korisnik se više ne može prijaviti, pa korak 5 mora moći ponoviti poslužitelj, a ne student.
- Svježa prijava neposredno prije brisanja: otvorena sesija na tuđem računalu ne smije biti dovoljna.
- Jasne poruke za oba razloga zaustavljanja: `billing_unreconciled` (naplata nije poravnana) i `manual_review_required`.
- Prije potvrde student vidi što nestaje i može preuzeti sigurnosnu kopiju i DOCX.
- Isti račun vrijedi i za Lektu, a brisanje obuhvaća i Lektine podatke. To mora pisati prije potvrde.
- Rukopis na uređaju (IndexedDB, `localStorage`) briše se tek nakon `completed`, uz zaseban pristanak.
- Testovi: svaki od koraka pada pa se nastavlja, dva istodobna poziva, tuđi `uid` se ne može poslati, uspjeh se ne javlja ranije.
- Pregled razine `critical` prije spajanja i pokus na stagingu s izmišljenim računom.

## Što treba u Lekti

1. **Prije Lektina PR-a #535 ili zajedno s njim.** Taj PR dodaje tablice povrata i raskida, a `0223` dopunjuje brisanje. Bez
   `0223` brisanje bi palo za svakoga tko ima takav redak. Migracije `0218` do `0227` zato idu na produkciju u istom valu.
2. **Čišćenje arhive.** `billing_retention_archive.retain_until` ima rok, ali nijedan posao ne briše istekle zapise.
3. **Prilozi korpusu.** Redak u `corpus_contributions` nestaje s računom, a datoteka u spremniku `corpus` ostaje jer njezina
   putanja nema oznaku korisnika. `begin` je treba uvrstiti u popis datoteka prije nego što redak nestane.
4. **`webhook_events.raw_payload`** može sadržavati osobne podatke, a brisanje ga ne dira. Treba rok čuvanja ili čišćenje sadržaja.

## Odluke vlasnika

- Čuvaju li se zapisi o plaćanju godinu dana (sadašnja odluka od 9. 12. 2026.) ili dulje. Rok treba potvrditi knjigovođa ili pravnik.
- Smije li student obrisati račun s neiskorištenim plaćenim paketom i što se tada događa s novcem.
- Uključivanje brisanja je nepovratna radnja nad produkcijskim podacima, pa traži izričitu potvrdu nakon pokusa na stagingu.
