# Mentorov uvid: poveznica samo za čitanje

Prijedlog, 24. 12. 2026. Ništa od navedenog nije izgrađeno ni odobreno.

## Čemu služi

Student danas mentoru šalje DOCX, a mentorove primjedbe prepisuje u Katedru. Poveznica bi mentoru pokazala jednu određenu
inačicu rada u pregledniku, bez računa i bez instalacije. Student je sam uključuje i sam gasi.

## Kako bi radilo

1. Student odabere „Podijeli s mentorom”, inačicu i sadržaj: cijeli rad ili odabrana poglavlja.
2. Vidi točan prikaz onoga što će mentor vidjeti i potvrdi.
3. Poveznica vrijedi 14 dana. Rok se može skratiti ili produljiti, a gašenje vrijedi odmah.
4. Mentor vidi zamrznutu inačicu i njezin datum. Kasnije izmjene ne vidi dok ih student sam ne podijeli.
5. Student vidi je li poveznica otvorena i kada zadnji put. Ne bilježe se mentorova adresa, uređaj ni trajanje čitanja.

## Što se mentoru ne prikazuje

- dnevnik korištenja AI-ja, razgovori i upute, osim ako student zasebno priloži svoju izjavu o AI-ju
- povijest izmjena, vrijeme rada, brzina pisanja i bilo kakva procjena autorstva
- otvorene napomene, prijedlozi, bilješke, učitani izvori i podaci istraživanja
- ostali projekti, e-adresa i stanje pretplate

Uz rad ne stoji nikakva ocjena ni tvrdnja da je tehnički ispravan. Tehničku ispravnost potvrđuje samo Lekta.

## Posljedice za privatnost

| Posljedica | Što to znači | Mjera |
| --- | --- | --- |
| Rad prvi put izlazi izvan studentova računa | Do sada je rukopis na uređaju ili, uz pristanak, na računu | Zaseban pristanak za svako dijeljenje |
| Tko ima poveznicu, ima i rad | Poveznica se može proslijediti | Nasumična oznaka od 256 bita, u bazi samo njezin sažetak, rok i gašenje |
| Rad može sadržavati podatke ispitanika | Prilozi i transkripti nisu za dijeljenje bez provjere | Prilozi su isključeni dok ih student ne odabere, uz upozorenje |
| Tražilice i pregledi poruka otvaraju poveznice | Sadržaj bi mogao završiti u predmemoriji | Zabrana indeksiranja i predmemorije, sadržaj tek nakon pritiska na „Otvori rad” |
| Snimljeno se ne može povući | Gašenje ne briše kopiju koju je mentor spremio | To piše prije potvrde |
| Nova kopija rada na poslužitelju | Treba joj rok i brisanje | Briše se gašenjem, istekom i brisanjem računa |

## Što bi trebalo izgraditi

- **Lekta (migracija):** tablica podijeljenih inačica (sažetak oznake, vlasnik, zamrznuti sadržaj, rok, gašenje, zadnje otvaranje),
  pristup samo vlasniku i funkcija koja po oznaci vraća sadržaj samo dok vrijedi. Tablicu treba dodati u brisanje računa.
- **Katedra:** zaslon za dijeljenje, stranica za čitanje, ograničenje broja pokušaja i testovi: istekla, ugašena i pogrešna oznaka
  daju istu poruku, a tuđi projekt se ne može podijeliti.

Prva inačica nema mentorove komentare. Oni bi tražili identitet mentora i pravila o čuvanju tuđeg teksta, pa su zasebna odluka.

## Odluke vlasnika

1. Gradi li se uopće. Već postoji izvoz u DOCX, a mentori uglavnom komentiraju u Wordu.
2. Je li 14 dana dobar zadani rok.
3. Smije li se dijeliti bez računa studenta. Prijedlog je da ne smije.

Prije gradnje vrijedi pitati nekoliko mentora bi li otvarali takvu poveznicu.
