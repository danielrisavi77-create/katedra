# Kako nastaje rad u Katedri — kanonski tijek

Ovo je ugovor proizvoda: svaki rad, na svakom fakultetu, nastaje istim koracima. Fakultet mijenja
**parametre** (struktura, citatni stil, opseg, razina, struka), nikad **tijek**. Izvor doktrine je
`katedra-pkg` (katedra-lite reference i rad-orchestrator); kod ga nosi u `lib/agents/doctrine.ts` i
modulima navedenima uz svaki korak. Granica prema Lekti ostaje: Katedra radi sadržaj i proces, Lekta
provjerava formu stvarnog DOCX-a.

**Doktrina živi samo na serveru** (odluka vlasnika 11. 12. 2026.). Upute modelu (doktrina, protokoli
dijelova, pravila struke, slojevi fakulteta) sastavlja `lib/server/writing-engine` (`buildTaskMessages`).
Preglednik šalje na `/api/chat` samo vrstu zadatka (`plan`, `chapter_draft`, `citation_check`, ...) i
podatke rada (`lib/manuscript/ai-task-contract.ts`); mogućnost za naplatu i politiku ustanove server izvodi
iz vrste zadatka. Gard `lib/server/writing-engine/bundle-guard.test.ts` ruši build ako ijedna `'use client'`
datoteka dosegne doktrinu, brief pisanja ili stroj.

## AI sloj

Specifikaciju rada računa deterministički kod; tekst piše AI model preko plaćenog API-ja
(Anthropic, OpenAI, Google), nikad preko potrošačkih pretplata. Model bira server po ulozi zadatka.
Puno pravilo: `PRODUCT_CONSTITUTION.md`, odjeljak "AI sloj — isključivo preko API-ja".

## Tri osi

| Os | Pitanje | Gdje živi |
|---|---|---|
| Vrijeme (faze) | kad se što radi | ovaj dokument, `lib/academic/pipeline.ts` |
| Dokument (dijelovi) | od čega se rad sastoji, tko što provjerava | `lib/academic/parts.ts` (registar dijelova, po uzoru na katedra-lite `dijelovi.json`) |
| Fakultet (parametri) | koja pravila vrijede ovdje | Lekta profil (`public/katedra-pack.json`) + struka paket (`lib/academic/disciplines.ts`) |

## Faze

Svaka faza ima ulaz, izlaz, **gate** i ono što ne smije napraviti. Faza se zatvara gateom, ne dojmom.

### F0. Intake — što je zadano
- **Ulaz:** fakultet i studij (→ Lekta profil), vrsta rada, tema, mentor, rok; materijali: upute fakulteta,
  predložak, literatura (PDF), postojeći draft, komentari mentora.
- **Izlaz:** razriješeni parametri: struktura dijelova, citatni dijalekt, opseg, razina rada i čitatelj,
  struka; `zadatak` (komponente koje uputa izrijekom traži); popis što nedostaje i što se time gubi.
- **Gate:** profil razriješen ili izrijekom označen "nepotvrđen"; razina postavljena.
- **Ne smije:** izmišljati pravilo fakulteta. Profil `partial` = svaki formalni zahtjev "za potvrdu u uputama".

### F1. Mjerilo — kako izgledaju obranjeni radovi
- **Ulaz:** 2 do 3 obranjena rada s istog odsjeka (student ih učita iz Dabra ili repozitorija fakulteta).
- **Izlaz:** izmjereni oblik i ritam: duljina rečenica i odlomaka, gustoća citata, oblik citata u tekstu,
  redoslijed naslova, broj i vrsta prikaza (tablice, grafikoni), opseg poglavlja.
- **Gate:** nema (SIGNAL). Jedan primjerak nije uzorak; primjerak je praksa, upute su norma.

### F2. Istraživanje — literatura
- **Ulaz:** tema, struka (određuje baze: PubMed za medicinu, Hrčak i Crossref općenito, HeinOnline/NN za pravo, IEEE za tehniku).
- **Izlaz:** kriteriji uključivanja zapisani prije pretrage; popis izvora s ocjenom A do X; zapis pretrage
  (baza, upit, pogoci, zadržani) koji kasnije ide u metodologiju; plan čitanja.
- **Gate:** najmanje profilov `minReferences` kandidata; nijedan izvor bez autora, godine i naslova.
- **Ne smije:** izmisliti DOI, godinu, stranice ili izvor.

### F3. Plan i program — jezgra
- **Izlaz:** perspektive (≥2 za završni/diplomski), **teza koja se dade osporiti**, struktura s budžetom
  stranica, **program po potpoglavlju** (3 do 6 rečenica sadržaja + izvori `[P]/[D]/[E]`), plan tablica i
  grafikona, metodološka upozorenja, hodogram unatrag od roka, pitanja studentu.
- **Gate (PLAN GATE):** student odobrava plan. Završni i diplomski ne dobivaju poglavlje bez odobrenog plana.
- Pisanje poslije je izvršavanje plana, ne izmišljanje.

### F4. Dokazi — od izvora do stranice
- **Ulaz:** PDF/tekst izvora koje student ima.
- **Izlaz:** odlomci izvora s **tiskanom oznakom stranice** (ili `null` + broj odlomka kad paginacije nema);
  knjiga tvrdnji (tvrdnja → dokaz: podupire / kontekstualizira / proturječi).
- **Gate (EVIDENCE GATE):** tvrdnja koja ulazi u tekst ima dokaz; bez dokaza nosi `[TREBA IZVOR]`, bez
  potvrđene stranice `[PROVJERI STR.]`. Postojanje izvora nije dokaz tvrdnje.

### F5. Pisanje — jedno potpoglavlje po ciklusu
Ciklus za svako potpoglavlje, istim redom:
1. **Brief:** teza rada, uloga potpoglavlja u argumentu, planirani izvori i dokazi, razina, citatni dijalekt,
   struka, stil autora, ritam iz F1, **protokol dijela** (v. dolje).
2. **Nacrt:** odlomak = jedna ideja (tematska rečenica, objašnjenje, primjer, citat uz tvrdnju, prijelaz).
   Citati samo iz konteksta; oznake umjesto izmišljanja.
3. **Provjera citata:** svaka činjenična tvrdnja ↔ izvor; brojka mora postojati u izvoru koji je citiran.
4. **Self-check:** nosi li tezu, razvija li argument, razina, generičke fraze, otvorene zamjerke mentora.
5. **Odluka studenta:** prihvati, uredi ili odbaci. Prije prihvaćanja verzija rukopisa.

**Cijeli rad u jednom razgovoru (ugrađeno, isključeno: `KATEDRA_WHOLE_PAPER`).** Pisac sam traži i čita izvore, piše cijeli
rad i zatim ga provjerava prema izvorima. Kad je uključen, na serveru zamjenjuje ciklus po potpoglavlju; plan i dalje odobrava
student. Ciklus po potpoglavlju ostaje za preglednik i za radove s vlastitim podacima studenta.

Protokoli dijelova (iz katedra-lite; struka ih može zamijeniti):
| Dio | Protokol |
|---|---|
| Uvod | šest elemenata: kontekst i relevantnost, istraživačko pitanje, cilj, teza, metoda, pregled strukture |
| Teorijski okvir / pregled literature | pojmovi i mjerila koji se kasnije koriste u analizi; teorija vezana uz analizu |
| Metodologija | osam odjeljaka; dizajn se obrazlaže, uzorak s tri broja; planira se u F3 |
| Rezultati / analiza | nalazi s brojkom i mjestom; vlastiti prikazi s oznakom izvora |
| Rasprava | četiri poteza po nalazu + najjače kontratumačenje |
| Zaključak | odgovor na istraživačko pitanje istim riječima; doprinos, ograničenja, dalje |
| Sažetak / summary | piše se zadnji; engleski se prevodi iz gotovog hrvatskog |

### F6. Prikazi — tablice, grafikoni, slike, fusnote
- Prikazi iz plana (F3), numerirani po poglavlju, s izvorom ("Izvor: autorov izračun prema …").
- Brojka iz prikaza se u prozu ne prepisuje bez veze na prikaz.
- Fusnote samo gdje ih dijalekt traži (pravo, `chicago-notes`): prvo puni oblik, pa skraćeni; `ibid.` samo uz
  neposredno prethodnu.
- Tehnički izgled prikaza (natpisi, SEQ, popisi) provjerava Lekta.

### F7. Audit — sadržaj, citati, mehanika, nezavisni recenzent
- Leće: sadržaj i logika (teza ↔ zaključak, proturječja među poglavljima), citati i reference (siročad,
  tvrdnje bez izvora), mehanika i trag generiranog teksta, empirija (brojke i statistika).
- Nezavisni recenzent koji nije vidio nastanak teksta, naspram mentorovih primjedbi.
- Nalazi: mehaničko (Katedra smije popraviti) ili `treba autora` (izvor, sadržajna odluka, mentorov zahtjev).

### F8. Predaja
- Nula preostalih oznaka; svi obvezni dijelovi napravljeni; sažetak ↔ rad; zamjerke zatvorene.
- **Lekta re-check** stvarnog DOCX-a; samo Lekta potvrđuje formu.
- Tablica RUČNO PROVJERI za studenta i mentora.

### F9. Obrana
- Teze, ključne brojke s izvorom, očekivana pitanja komisije, prezentacija.

## Autopilot — zadani način za korisnika s Passom

Nakon plaćanja tijek F0 do F8 ide sam, korak po korak, uživo u studiju. Jedina odluka koju student mora donijeti prije pisanja je odobrenje plana:
- F0 popunjava iz onboardinga i profila; što nedostaje postaje deklarirana pretpostavka, vidljiva u studiju.
- F3 plan se prikazuje i autopilot staje (odluka vlasnika 12. 12. 2026.): student ga mijenja ("promijeni") ili izričito odobrava. Odobriti se može samo plan koji prolazi PLAN GATE (`lib/academic/plan-gate.ts`, port `plan_gate.py`: teza, potpoglavlja s opisom i planiranim izvorima, dvije perspektive za završni i diplomski); razlozi neuspjeha i banka pitanja iz `grill_me.py` prikazuju se uz plan. Odobrenje se veže na sadržaj plana; nijedno poglavlje se ne piše bez njega, a predaja autopilotu na serveru ide tek nakon odobrenja.
- F4: PDF-ove može dodati kad hoće; što više izvora, to više citata potvrđenih do stranice.
- F5 do F7 idu poglavlje po poglavlje s provjerom citata; sažetak zadnji; audit na kraju.

Tri zaštite koje autopilot ne preskače:
1. institucijska pravila o AI-ju (ACADEMIC_POLICY_BLOCK): generiranje teksta blokira samo verificirano
   pravilo fakulteta; bez pravila ili uz neverificirano pravilo Katedra piše (neverificirano se samo navodi).
   Blokadu otključava studentova potvrda da mu je mentor dopustio AI (mentorova pisana uputa ima prednost
   pred općim pravilom fakulteta). Potvrda se sprema uz projekt s datumom i vrijedi samo za to pravilo:
   promijenjeno pravilo traži novu potvrdu (odluka vlasnika 11. 12. 2026.);
2. izjava o korištenju AI alata gdje je fakultet traži;
3. ništa izmišljeno: bez dokaza ostaje oznaka, ne lažni citat ni stranica.

## Fakultet = profil + struka

Svaki fakultet dobiva isti tijek kroz dva sloja parametara:

1. **Lekta profil** (struktura, citatni stil, opseg, minimum izvora, obvezni dijelovi, predaja). Stanje
   11. 12. 2026. (Lekta dist-pack 9. 12.): 498 profila u 136 jedinica, 36 verificiranih, 462 djelomična,
   256 bez citatnog stila (tu vrijedi zadani dijalekt struke). Sinkronizacija: `node scripts/sync-katedra-pack.mjs`.
   Od 19. 12. 2026. paket nosi i `writing`: pravila za pisanje sadržaja koja profil navodi (ključne riječi,
   duljina sažetka, dvojezični sažetak, dubina numeracije naslova, stranica uz citat, datum pristupa, izvor uz
   prikaz, jezik rada, pravne fusnote, fusnote u opsegu, položaj natpisa). Specifikacija ih nosi kao
   `spec.writing`, plan ih dobiva sva, a dio rada ona koja za njega vrijede; duljina sažetka iz profila
   zamjenjuje zadanu. Pokrivenost je mala (54 od 498 profila); kartu rupa daje Lektin
   `scripts/katedra-gap-report.mjs`. Pravila koja profil ne navodi Katedra ne izmišlja.
2. **Struka paket** (`lib/academic/disciplines.ts`): kanonska struktura, baze za istraživanje i zadani
   dijalekt kad profil šuti; protokoli dijelova (`lib/academic/writing-brief.ts`) i posebna pravila struke
   (`lib/server/writing-engine/discipline-rules.ts`) su doktrina i žive samo na serveru.
3. **Sloj fakulteta** (neobavezan, vidi ispod): kućna pravila pisanja jedne ustanove povrh profila i struke.

| Struka | Kanonska struktura | Zadani dijalekt | Posebno |
|---|---|---|---|
| Društvene i političke znanosti | uvod, teorija, analiza, zaključak | autor-godina (FPZG) | teza, perspektive |
| Ekonomija i poslovne | uvod, teorija, analiza s vlastitim izračunom, zaključak | APA-hr | vlastita tablica obvezna |
| Pravo | uvod, razrada po institutima, zaključak | pravne fusnote | propisi NN broj/godina, članak, stavak |
| Medicina i zdravstvo | IMRaD: uvod, cilj, ispitanici i metode, rezultati, rasprava, zaključak | Vancouver | etičko povjerenstvo, PubMed, statistika |
| Tehnika i računarstvo | uvod, pregled, rješenje, implementacija, evaluacija, zaključak | IEEE | slike i sheme, evaluacija s mjerenjima |
| Humanistika | uvod, razrada, zaključak | Chicago fusnote | izvorna građa, citiranje primarnog teksta |
| Prirodne znanosti | IMRaD | autor-godina ili numerički po profilu | eksperiment, mjerna nesigurnost |
| Umjetnost i dizajn | uvod, kontekst, proces, rad, zaključak | Chicago | dokumentacija rada, slike |

## Sloj fakulteta

Sloj nosi ono što profil (Lekta) i struka ne kažu, a mentori na toj ustanovi redovito traže: kućni stil
teksta, redoslijed dijelova, zamjene protokola dijela i očekivanja mentora. Živi u
`lib/server/writing-engine/faculties/` i bira se po Lektinom `unitId` (iz profila rada, inače iz rukopisa);
sloj vezan uz točan `profileId` ima prednost pred slojem cijele jedinice. Prvi sloj je FPZG
(`faculties/fpzg.ts`, izveden iz obranjenog diplomskog rada).

Kako dodati sloj:

1. Kopiraj `faculties/template.ts` u `faculties/<unitId>.ts`; `unitId` mora postojati u
   `public/katedra-pack.json`.
2. Upiši samo ono što je potvrđeno i navedi izvor u polju `source` (ide u prompt, pa model zna koliko
   je pravilo čvrsto). Sažeto, na hrvatskom.
3. Sloj nosi samo pravila teksta i procesa. Margine, font, stilovi, prored, Word polja i numeracija su
   forma dokumenta i pripadaju Lekti; takvo pravilo u sloju je greška (test u `engine.test.ts`).
4. Dodaj sloj u `FACULTY_OVERLAYS` u `faculties/index.ts` i test u `engine.test.ts` da se primjenjuje
   (pisanje, recenzija, plan) i da ga bez sloja nema.

## Specifikacija rada (algoritam)

Kad student odabere fakultet (Lekta `unitId`), profil, vrstu rada i temu, server izračunava specifikaciju
deterministički (`lib/server/writing-engine/paper-spec/`, `resolvePaperSpec`): čista funkcija bez I/O i bez
modela, isti ulaz daje istu specifikaciju. Model piše unutar nje: plan mora slijediti njezine dijelove i
opseg, a nacrt poglavlja dobiva opseg svojeg dijela, citiranje i minimum izvora. Sve je prijedlog za sadržaj
i proces; formu dokumenta i dalje provjerava samo Lekta.

Ulaz: profil (`public/katedra-pack.json` kroz `packProfileRecord`), struka (`detectDiscipline`), vrsta rada
(`s`, `z`, `d`), tema (naslov rukopisa), razina (zadano po vrsti rada: `s` preddiplomski 1. i 2. godina, `z`
završni, `d` diplomski). Izlaz je `PaperSpec`; svako polje nosi podrijetlo (`provenance`), pa sučelje može
pokazati što je potvrđeno:

Usporedba s obranjenim radovima (`scripts/evals/obranjeni.mjs`, `caseSpec` u `lib/quality/obranjeni/spec.ts`) gradi
specifikaciju iz istog profila paketa kao produkcija; bez profila mjerenje bi pisalo prema opsegu struke.

| Podrijetlo | Značenje |
|---|---|
| `profil:verified` | vrijednost iz Lektina verificiranog profila |
| `profil:partial` | vrijednost iz djelomično potvrđenog profila (student potvrđuje u uputama) |
| `fakultet:profil` | opseg koji profil fakulteta navodi samo tekstom (napomene `facts`, `submissionFacts`), bez strukturiranog polja |
| `struka` | zadana vrijednost struke iz tablica ispod |
| `zadano` | vrijednost koju je zadao student ili sloj fakulteta (npr. `meta.citationStyle`), nije potvrđena |

### Struktura

1. Profil `sections` u Lekti su obvezni dijelovi (npr. izjava o autorstvu, sadržaj, uvod, zaključak, literatura,
   sažetak / abstract, ključne riječi), a ne popis poglavlja. Svaka oznaka dobiva ulogu kroz
   `lib/academic/section-roles.ts`; "sažetak / abstract" daje dva dijela, Sažetak i Summary.
2. Ako profil nabraja poglavlja s ulogom teorija, pregled literature, metodologija, rezultati, analiza ili
   rasprava, struktura je profilova (`source: profil`); inače je tijelo kanonska struktura struke
   (`lib/academic/disciplines.ts`, `source: struka`), a obvezni dijelovi profila se dodaju (`required: true`).
3. Redoslijed: izjava, sažetak, summary, ključne riječi, sadržaj, tijelo, literatura, prilozi.
   Medicina i prirodne znanosti imaju IMRaD (sažetak, uvod, cilj, metode, rezultati, rasprava, zaključak).
4. Izjava, sadržaj i ključne riječi nemaju riječi i nisu poglavlja plana.
5. Sloj fakulteta (`structure` za vrstu rada) preuređuje dijelove: "poglavlja razrade" je mjesto tijela, ostalo (uvod, zaključak, literatura, prilozi, sažetak, summary) ide redom sloja; izjava, sadržaj i ključne riječi ostaju naprijed. Podrijetlo je `fakultet:sloj`. Poglavlja koja nabraja sam profil imaju prednost pred slojem. Plan ispisuje samo jedan popis strukture, onaj iz specifikacije.

### Opseg i raspodjela riječi

Ukupni opseg ("tijelo rada", bez sažetka, summary i literature), prvi koji postoji:

1. profil `wordMin`/`wordMax` (cilj je sredina, zaokružena na 50);
2. profil `pageMin`/`pageMax` pomnoženo s 300 riječi po stranici (pretvorba piše u `totalWords.basis`);
3. opseg koji profil navodi samo tekstom (`profile-length.ts`, podrijetlo `fakultet:profil`, citat izraza u
   `totalWords.basis`): napomene `facts`, pa `submissionFacts`, prva rečenica s opsegom. Pretvorba: 1 kartica =
   1800 znakova s razmacima = 300 riječi = 1 stranica, dakle 6 znakova po riječi i 300 riječi po stranici.
   Unutar rečenice: izraz izvan zagrada pred inačicom u zagradi, puni raspon pred jednom granicom, riječi pred
   znakovima i karticama, a oni pred stranicama. Dio rečenice o sažetku, životopisu, citatima ili ključnim
   riječima nije opseg rada; definicija kartice nije opseg; rečenica u kojoj se opseg razlikuje po odsjeku,
   modelu ili varijanti rada, ili navodi dva opsega za različite vrste rada ("40 kartica za odsječni, 80 za
   međuodsječni"), ne daje ništa. Približna vrijednost ("oko 50 kartica") daje raspon 90 do 110 posto
   i cilj točno tu vrijednost;
4. jedna granica (iz 1 do 3): samo donja L daje raspon L do 1,25 L i cilj 1,1 L; samo gornja U daje 0,75 U do U i cilj 0,9 U;
5. zadano po vrsti rada i struci (samo kad profil ne navodi opseg ni poljem ni tekstom):

| Struka | seminarski | završni | diplomski | min. izvora s / z / d | primarni / recenzirani / knjige / ostalo, % | prozor objave, god. |
|---|---|---|---|---|---|---|
| Društvene | 3000 do 5000 | 8000 do 12000 | 15000 do 25000 | 5 / 10 / 20 | 25 / 45 / 25 / 5 | 15 |
| Ekonomija | 3000 do 5000 | 8000 do 12000 | 15000 do 22000 | 5 / 10 / 20 | 30 / 45 / 15 / 10 | 10 |
| Pravo | 3500 do 5500 | 9000 do 13000 | 18000 do 28000 | 6 / 12 / 25 | 40 / 25 / 30 / 5 | 15 |
| Medicina | 2500 do 4000 | 6000 do 9000 | 12000 do 20000 | 8 / 15 / 30 | 15 / 70 / 10 / 5 | 10 |
| Tehnika | 2500 do 4000 | 6000 do 10000 | 12000 do 20000 | 5 / 10 / 20 | 15 / 65 / 15 / 5 | 8 |
| Humanistika | 3500 do 5500 | 9000 do 13000 | 18000 do 28000 | 6 / 12 / 25 | 30 / 30 / 35 / 5 | 25 |
| Prirodne | 2500 do 4000 | 6000 do 9000 | 12000 do 20000 | 6 / 12 / 25 | 10 / 75 / 10 / 5 | 10 |
| Umjetnost | 2000 do 3500 | 5000 do 8000 | 8000 do 15000 | 4 / 8 / 15 | 30 / 20 / 40 / 10 | 25 |

Raspodjela po dijelovima (`allocate`, najveći ostatak, koraci od 50 riječi, zbroj je točno ukupni cilj):

| Dio | Udio ukupnog opsega (s / z / d) |
|---|---|
| Uvod | 10 / 8 / 7 posto |
| Cilj (ako postoji) | 3 posto |
| Zaključak | 8 / 7 / 6 posto |
| Ostatak: teorija i pregled literature naspram analize | po razini: preddiplomski 1. i 2. godina 60:40, završni 50:50, diplomski i poslijediplomski 40:60 |

Unutar skupine dijelovi se vagaju: teorija 1, pregled literature 1, analiza 1, rezultati 1, razrada 1,
rasprava 0,8, metodologija 0,6 (najviše 15 posto rada); dijelovi iste uloge dijele jednako. Ako postoji samo jedna
skupina, dobiva cijeli ostatak. Kad empirijski rad nema zaseban teorijski dio (npr. psihologija), teoriju nosi uvod:
uvod 33, cilj i problem zajedno 6, metoda 15, rezultati 20, rasprava 22, zaključak 4. IMRaD koristi udjele normalizirane
na uloge koje rad ima: medicina uvod 18, cilj 4, metode 14, rezultati 28, rasprava 28, zaključak 6; prirodne znanosti
uvod 28, cilj 4, metode 18, rezultati 22, rasprava 21, zaključak 5. Pregledni rad: uvod 16, cilj 4, pregled 50, rasprava 23,
zaključak 7. Izvori uz svaku tablicu su u `paper-spec/tables.ts`.

Bez priloženih podataka: rad u kojem ni profil ni tema ne traže vlastito istraživanje je pregledni (dopušta li ga fakultet
piše u `faculties/work-kinds.ts`, inače "nije potvrđeno"); tehnički rad nosi računski primjer ili javni skup podataka;
ostali empirijski radovi su nacrt, a student na to dobiva upozorenje prije odobrenja plana. Broj stranice uz parafrazu
ovisi o stilu i fakultetu (`page-locator.ts`).
Sažetak i Summary su izvan ukupnog opsega: cilj 150 / 200 / 250 riječi (raspon 100 do 200, 150 do 300, 150 do 350).
`wordMin` i `wordMax` dijela skaliraju se omjerom raspona profila prema cilju. Plan prima i stranice
(riječi / 300, na pola stranice), jer ih parser plana tako čita.

### Citiranje i izvori

- Citiranje: profil `citation`, pa `meta.citationStyle` ili sloj fakulteta, pa zadani dijalekt struke
  (`DISCIPLINES[x].defaultCitation`). `confirmed` je istina samo za poznat dijalekt iz verificiranog profila.
- Minimum izvora: profil `minReferences`, inače tablica gore; najmanje knjiga čita se iz napomena profila
  ("najmanje tri knjige"). Omjer vrsta pretvara se u brojeve (najveći ostatak) uz poštovanje najmanjeg broja knjiga.

### Plan istraživanja (redom traženja)

| Struka | Baze, redom |
|---|---|
| Društvene | 1. Hrčak, 2. Crossref i OpenAlex, 3. katalog NSK, 4. Eurostat i DZS, 5. Eurobarometer, 6. službene stranice institucija |
| Ekonomija | 1. DZS, 2. HNB, 3. Eurostat, 4. Hrčak, 5. SSRN (nije recenzirano), 6. Crossref i OpenAlex, 7. katalog NSK |
| Pravo | 1. Narodne novine, 2. sudska praksa (VSRH, Ustavni sud), 3. EUR-Lex, 4. HUDOC (ESLJP), 5. Hrčak, 6. HeinOnline (samo institucijski pristup), 7. katalog NSK |
| Medicina | 1. PubMed i MEDLINE, 2. Cochrane Library, 3. Hrčak, 4. HZJZ i WHO, 5. smjernice stručnih društava, 6. Scopus (institucijski) |
| Tehnika | 1. IEEE Xplore, 2. ACM Digital Library, 3. arXiv (preprinti), 4. norme i tehnička dokumentacija, 5. Hrčak |
| Humanistika | 1. Hrčak, 2. katalog NSK, 3. primarna građa, 4. JSTOR (institucijski), 5. Crossref i OpenAlex |
| Prirodne | 1. Crossref i OpenAlex, 2. DOAJ i Semantic Scholar, 3. PubMed Central (gdje je tema biološka), 4. Hrčak, 5. Web of Science i Scopus (institucijski) |
| Umjetnost | 1. katalog NSK, 2. arhivi i muzejske zbirke, 3. Hrčak, 4. monografije i kataloži izložbi, 5. JSTOR (institucijski) |

Upiti iz teme (bez AI-ja, `keywords.ts`): ključne riječi su riječi teme redom, bez veznika i općih riječi, najviše
šest (kratice poput EU ostaju). Hrvatski upiti su kombinacije prve tri do četiri riječi s `AND`, plus skraćeni
oblik (`riječ*`) jer Hrčak ne lematizira. Engleski upiti dolaze iz rječnika od 86 hrvatskih korijena
(`GLOSSARY` u `tables.ts`); riječ izvan rječnika ostaje bez engleskog para, pa engleski upiti mogu biti prazni.
Kriteriji uključivanja i isključivanja su predložak: prozor objave po struci, jezik, provjerljiv izvor, odgovor
na istraživačko pitanje, uz dodatke za medicinu (razina dokaza), pravo (važeća verzija propisa) i tehniku.

Ograničenja: dostupnost baza (npr. HeinOnline, Scopus) ovisi o ustanovi i ne provjerava se; sve brojke u
tablicama su zadane vrijednosti struke, ne pravila fakulteta, i profil ih uvijek nadjačava.

## Redoslijed uvođenja u kod

| Val | Što | Status |
|---|---|---|
| 1 | Doktrina u pisanju uživo: brief po dijelu, razina, dijalekt iz profila, struka; provjera citata po poglavlju | gotovo (PR #74, #75) |
| 1b | Autopilot: plan iz doktrine, struktura po struci, poglavlja, sažetak zadnji, audit, izjava o AI | u izradi |
| 2 | Struka paketi i kanonske strukture (podaci gotovi u `lib/academic`); onboarding po struci | djelomično |
| 3 | Dokazi: učitavanje PDF izvora, odlomci sa stranicom, tvrdnja ↔ dokaz | u izradi |
| 4 | Prikazi: tablice i grafikoni kao blokovi rukopisa; fusnote u modelu rukopisa | planirano |
| 5 | Mjerilo: mjerenje obranjenih radova (ritam, citati, oblik) i stil autora | planirano |
| 6 | Audit leće + nezavisni recenzent; agentni run uključen na produkciji | planirano |
| 7 | Profili: verifikacija Lekta profila za sve fakultete, prvo bez citatnog stila | planirano |

Granica koja se ne pomiče: Katedra ne izmišlja izvor, stranicu, brojku ni pravilo fakulteta. Gdje dokaza
nema, tekst nosi oznaku, a student odlučuje.

## Plan dorade pisanja (odluka vlasnika, 11. 12. 2026.)

| # | Val | Bit | Status |
|---|---|---|---|
| 1 | Word po fakultetu | naslovnica po predlošku, polje sadržaja, numeracija, brojevi stranica, popisi tablica i slika, margine i font iz Lekta profila; nakon izvoza automatski Lekta provjera i popravak | u izradi |
| 2 | Prave fusnote | čvor fusnote u rukopisu i Word fusnote; pravila iz `fusnote.md` (puni pa skraćeni oblik, ibid., kontinuitet) provjerava kod | gotovo: čvor, uređivač, Word izvoz i uvoz, provjera pravila u provjerama poglavlja |
| 3 | Tablice, grafikoni, slike | brojke samo iz stvarnih podataka (Eurostat, DZS, HNB, studentov Excel); prikaz crta kod, AI predlaže; natpis s izvorom; slike samo s licencom | gotovo: tablice, grafikoni i slike s licencijom (uređivač, Word), provjera da je svaki prikaz spomenut u tekstu |
| 4 | Prilagodba području | nazivlje (Struna) i dosljednost pojmova; pravo (NN, članak, stavak, sudska praksa); medicina (etika, statistika, CONSORT/STROBE); tehnika (jednadžbe, kod, sheme); humanistika (primarna građa); umjetnost (dokumentacija rada) | gotovo bez Strune: provjere po struci za svih osam struka gdje ima pravila i dosljednost pojmova; Struna čeka dozvolu IHJJ-a |
| 5 | Hrvatski jezik i tipografija | deterministički linter (pravopis, ravni navodnici " (kao na hrvatskoj tipkovnici), 1.234,56, raspon 12–15, razmaci); model prepravlja samo označeno | gotovo: `lib/language` u provjerama poglavlja i gumb Lektura u uređivaču |
| 6 | Empirijski radovi | analiza studentovih podataka kodom; bez podataka nema rezultata: nacrt istraživanja, upitnik, plan analize ili pregledni rad. Odluka vlasnika 12. 12. 2026.: i javni podaci koje Katedra zakonito prikupi, kodira i analizira u kodu, za sve struke; dizajn i radni paketi u `docs/product/EMPIRIJSKI_MODUL.md` | u izradi: brojke u tekstu naspram tablica i grafikona i veličina uzorka gotovi; analiza podataka kodom planirana |
| 7 | Dosljednost cijelog rada | memorija rada (sažetak svakog poglavlja, list stilskih odluka), unakrsne reference, popis kratica, provjera proturječja | u izradi: popis kratica, unakrsne reference i memorija rada (odluke) gotovi; proturječja planirana |
| 8 | Autopilot na serveru | pisanje teče u serverskoj obradi i kad je ekran ugašen; studio prikazuje napredak | u izradi, iza zastavice `KATEDRA_SERVER_AUTOPILOT` (zadano isključeno); ugovor u `docs/architecture/AGENTIC_RUN_CONTRACT.md` |
| 9 | Mentor i verzije | komentari iz Worda ili e-maila, popis zamjerki, provedba po zamjerci, usporedba verzija | gotovo: uvoz komentara, zadaci po poglavlju, priprema izmjene po primjedbi i usporedba verzija |
| 10 | Obrana | prezentacija iz rada, pitanja komisije, ključne brojke s izvorom | u izradi: kostur, ključne brojke i pitanja iz teksta rada gotovi; slajdovi i probna obrana modelom planirani |
| 11 | Mjerenje kvalitete | testni skup ocijenjenih radova po fakultetu, rubrika, automatski test svake promjene prompta ili modela | u izradi |
| 12 | Privatnost i pravno | rok čuvanja tekstova, popis podizvršitelja (Anthropic, OpenAI, Google), ugovori o obradi, smještaj podataka u EU | planirano |

### Val 6: Empirijski radovi (stanje, deterministički dio)

- `lib/empirical/text-numbers.ts`: rečenica koja poziva tablicu ili grafikon ("u tablici 2", "Grafikon 1") i navodi
  brojku koje u tom prikazu nema dobiva napomenu; vrijednost prikaza zaokružena na decimale rečenice prolazi (88,4 u
  tablici, 88 % u tekstu). Godine, redni brojevi, broj samog prikaza i rečenice s citatom ne ulaze. Poziv na prikaz
  koji ne postoji također se javlja.
- Veličina uzorka: rad koji je student označio kao empirijski, ili čija metodologija spominje anketu, upitnik,
  intervju ili ispitanike, a nigdje ne navodi N ni broj ispitanika, dobiva napomenu. Različite ukupne veličine uzorka
  za isti pojam javlja postojeći `sampleMismatches`.
- Napomene se pokazuju u dijalogu za izvoz u Word, uz ostale napomene. Alat pita, ne presuđuje.
- Još nije: analiza studentovih podataka kodom i javni podaci (dizajn u `EMPIRIJSKI_MODUL.md`).

### Val 10: Obrana (stanje)

- `lib/defense/defense-pack.ts` (`buildDefensePack`): kostur prezentacije od sedam slajdova (naslov, cilj i pitanje,
  teorijski okvir, metodologija, rezultati, zaključak, ograničenja). Točke su doslovne rečenice iz rada uz poglavlje
  iz kojeg dolaze; teorijski okvir su naslovi potpoglavlja. Kad rad nema građu za slajd, slajd kaže što dopisati.
- Ključne brojke: rečenice s postotkom, N, decimalnim brojem, p-vrijednošću ili brojem ispitanika, s oznakom ima li
  rečenica izvor (autor, godina). Literatura i prilozi ne ulaze.
- Vjerojatna pitanja povjerenstva iz sadržaja rada (istraživačko pitanje, svaka hipoteza H1..., metoda, uzorak,
  najcitiraniji autor, doprinos, ograničenja, daljnja istraživanja, brojke bez izvora), uz poglavlje gdje rad odgovara
  ili napomenu da izravnog odgovora nema.
- Ploča Obrana pokazuje sve troje; kostur se preuzima kao .md ili kopira. Bez modela i bez procjene ishoda.
- Još nije: gotovi slajdovi (Slides) i probna obrana s modelom koji glumi povjerenstvo.

### Val 9: Mentor i verzije (stanje)

- Uvoz komentara (`lib/manuscript/mentor-feedback.ts`): iz .docx-a koji je mentor vratio čita `word/comments.xml`
  (autor, tekst) i tekst rada na koji je komentar vezan (commentRangeStart do commentRangeEnd). Zalijepljeni e-mail
  rastavlja na primjedbe po numeriranim točkama ili odlomcima; pozdrav, potpis i citirani odgovor ispadaju.
- Svaka primjedba postaje mentorov zadatak (postojeći popis u ploči Mentor, i dalje samo na uređaju). Poglavlje se
  traži po tekstu iz Worda, pa po broju ("poglavlje 2") ili naslovu poglavlja u primjedbi; nejasno ostaje bez poglavlja.
  Ista primjedba se ne dodaje dvaput.
- Kad tekst uz komentar iz Worda u radu više ne postoji, zadatak to javlja kao znak da je student na tom mjestu radio.
  Oznaku "riješeno" uvijek stavlja student; Katedra je ne stavlja sama.
- Usporedba verzija (`lib/manuscript/version-diff.ts`): u povijesti verzija "Usporedi s trenutnim tekstom" pokazuje po
  poglavljima što je dodano, uklonjeno ili izmijenjeno, razliku u riječima i dodane i uklonjene odlomke.
- Provedba po zamjerci: otvorena primjedba s poznatim poglavljem ima gumb "Pripremi izmjenu s Katedrom". On otvara
  to poglavlje i upisuje u polje za pitanje zahtjev "Poboljšaj" s primjedbom i dijelom rada na koji se odnosi
  (`mentorFixInstruction`). Student ga može urediti i šalje ga sam; prijedlog ulazi u rad tek kad ga prihvati, kroz
  postojeći tok prijedloga (radi kad je AI na produkciji uključen).
- Još nije: uvoz komentara iz e-maila s privitkom kroz Gmail.

### Val 7: Dosljednost cijelog rada (stanje)

- Kratice (`lib/manuscript/consistency.ts`): uvođenje "Puni naziv (KRATICA)", "(u nastavku: KRATICA)" ili
  "(dalje: KRATICA)" prepoznaje se preko cijelog rada (i u fusnotama, bez literature). Dijalog izvoza
  imenuje kraticu upotrijebljenu prije uvođenja, kraticu bez punog naziva i dvostruko uvođenje. Opće
  poznate (EU, RH, SAD, UN, NATO, NN ...) su izuzete, a riječ velikim slovima (naslov "UVOD") nije kratica.
- Popis kratica: dijalog nudi kvačicu "Dodaj popis kratica" (zadano uključeno); Word dobiva dio "Popis
  kratica" iza popisa tablica i slika (kratica, tabulator, puni naziv, abecedno). Studentov vlastiti
  "Popis kratica" ima prednost.
- Unakrsne reference: poziv "u poglavlju 5" ili "potpoglavlje 2.3" na broj kojega u radu nema, prema
  brojevima koje daje Word izvoz (`headingNumbers`).
- Memorija rada (`workDecisions`): uputa za nacrt poglavlja (`buildChapterInstruction`) dobiva blok
  "MEMORIJA RADA" s kraticama koje su ranija poglavlja već uvela (dalje samo kratica) i oblikom pojma koji
  rad najčešće koristi. Računa se na serveru iz rukopisa i novih nacrta (`proposed`); bez odluka bloka nema.
  Server autopilot zasad čita samo spremljeni rukopis (nacrti iz istog runa nisu u kontekstu, jer bi to
  promijenilo identitet naplaćenog koraka).
- Još nije: sažetak svakog poglavlja u memoriji i provjera proturječja (traže model).

### Val 4: Prilagodba području (stanje)

- Pravila pisanja po struci model već dobiva (`lib/server/writing-engine/discipline-rules.ts`). Novo je
  determinističko provjeravanje napisanog (`lib/quality/field/check.ts`) u provjerama poglavlja (izvor
  `struka`, SIGNAL), uz struku rada iz `disciplineFor` (server i pisanje uživo):
  - pravo: miješani oblici navođenja Narodnih novina, broj članka ili stavka bez redničke točke (FPZG
    citat "(UEU, 2016: čl. 24)" je izuzet), propis bez oznake glasila, sudska odluka bez poslovnog broja;
  - medicina i prirodne znanosti (samo dio s metodologijom): etičko povjerenstvo i privola kad ima
    ispitanika, te stavke smjernica prema nacrtu (CONSORT, STROBE, PRISMA);
  - tehnika: evaluacija ili rezultati bez ijednog mjerenja s jedinicom.
- Oznake [PROVJERI ...] se ne broje kao kršenje. Statistiku već provjerava `lib/quality/numbers`.
  - humanistika: doslovni navod od barem osam riječi bez lokatora (stranica, stih, folio, signatura ili fusnota).
- Dosljednost pojmova (sve struke, `termVariants`): isti pojam napisan sa spojnicom, odvojeno i sastavljeno
  ("e-učenje", "e učenje", "eučenje"); u provjerama poglavlja i, preko cijelog rada, u dijalogu izvoza.
  Bez rječnika: uspoređuju se samo oblici koji se razlikuju spojnicom ili razmakom; kratice su izuzete.
- Struna (IHJJ) se besplatno pretražuje na webu, ali nema javnog sučelja ni licencije za preuzimanje
  podataka (provjereno 19. 12. 2026.), pa Katedra njezine podatke ne preuzima. Za stvarnu provjeru nazivlja
  treba dogovor s IHJJ-om; dotad savjet upućuje studenta na Strunu.
- Umjetnost: dio koji opisuje nastanak rada (skice, materijali, postav, izvedba) bez poziva na sliku.
- Tehnika: poziv na jednadžbu "(N)" bez retka s tom oznakom i poziv na ispis koda bez natpisa "Ispis N.".
  Katedra jednadžbe i kod ne crta; provjera hvata samo poziv koji nema na što upućivati.
- Društvene znanosti i ekonomija nemaju posebnu provjeru ovdje: njihova pravila (teza, vlastiti izračun)
  pokrivaju provjere argumenta i brojki.

### Val 3: Tablice, grafikoni, slike (stanje)

- Tablice: blok `dataTable` (`lib/manuscript/tables.ts`) s natpisom, izvorom i ćelijama kao tekstom (najviše
  200 redaka, 20 stupaca, 500 znakova po ćeliji). Brojke unosi student lijepljenjem iz Excela, Google
  tablica ili Worda (tabulatori, | ili ;); model ih ne piše. Bez natpisa i izvora dijalog ne umeće tablicu.
- Tekstualni oblik je jedan odlomak ("Tablica: natpis", retci "| a | b |", "Izvor: ..."); `documentText`
  ga piše, `plainTextDocument` vraća u blok. Uz to `documentText` sad odvaja blokove praznim retkom
  (prije su se odlomci spajali razmakom, pa se struktura gubila u polju za uređivanje prijedloga).
- Word: natpis "Tablica N. ..." u stilu natpisa (ulazi u popis tablica), prava tablica sa zaglavljem koje
  se ponavlja na novoj stranici, i redak "Izvor: ..." ispod. Uvoz Worda pretvara Wordove tablice u blok i
  spaja natpis iznad i redak izvora ispod; napomena o mediju ostaje samo za slike.
- Opseg ne broji tablice; lektor ih ne dira.
- Grafikoni: blok `dataChart` (`lib/manuscript/charts.ts`), podaci u obliku tablice (prvi stupac kategorije,
  ostali brojke, prvi redak nazivi), vrsta `stupci` ili `linija`. Kod crta SVG (`chartSvg`, sivi tonovi i
  uzorci crta za crno-bijeli ispis, os u hrvatskom zapisu, prazna ćelija je rupa, ne nula). Dijalog traži
  natpis, izvor i barem jedan stupac s brojkama. Word: "Grafikon N. ..." u stilu natpisa slike (popis
  slika), SVG uz PNG zamjenu koju preglednik iscrta iz istog SVG-a, i izvor ispod; kad PNG ne uspije,
  izvoz ne pogađa sliku nego daje tablicu istih podataka i dijalog to kaže. Uvoz Worda grafikon vraća kao
  sliku (napomena o mediju).
- Slike: blok `figureImage` (`lib/manuscript/figures.ts`) nosi referencu `imageId`, natpis, izvor, licenciju
  (vlastito djelo, CC0, CC BY, CC BY-SA, javno dobro, pisano dopuštenje) i opis; bajtovi su u spremištu na
  uređaju (`lib/manuscript/figure-store.ts`, IndexedDB), ne u rukopisu, snimci ni sinkronizaciji. Bez
  licencije, natpisa i izvora dijalog ne umeće sliku; Katedra ne preuzima slike s weba. Datoteka se smanji
  na najviše 1600 px (JPEG ostaje JPEG, ostalo PNG, do 3 MB). Word: "Slika N. ..." (popis slika), slika do
  15 cm i "Izvor: ..., licencija"; slika koje nema na uređaju izvozi se kao natpis s vidljivom napomenom.
  Tekstualni oblik ("Slika [id]: ...") vraća se u blok samo za sliku koja je već u rukopisu.
- Spominjanje prikaza (`lib/manuscript/displays.ts`): dijalog izvoza imenuje tablicu, grafikon ili sliku
  koju tekst ne poziva brojem ("u tablici 2", "grafikon 1", i u fusnoti); studentov vlastiti natpis nije poziv.
- Ograničenja: slike se ne prenose na drugi uređaj ni u JSON sigurnosnu kopiju rukopisa; uvoz Worda slike
  i dalje ne uvozi (napomena o mediju).

### Val 2: Prave fusnote (stanje)

- Rukopis: inline čvor `footnote` s tekstom bilješke u `attrs.text` (najviše 2.000 znakova, kao granica
  atributa u `backup-validation.ts`); modul `lib/manuscript/footnotes.ts`.
- Tekstualni oblik: `^[tekst bilješke]` odmah iza riječi ili interpunkcije. `documentText` ga piše,
  `plainTextDocument` ga vraća u čvor, pa prijedlozi modela, polje za uređivanje prijedloga i provjera
  citata vide bilješke. Opseg (`countDocumentWords`) broji samo glavni tekst.
- Model piše fusnote u tom obliku: dijalekti s bilješkama (`pravo-fusnote`, `chicago-notes`) i FPZG kućni
  stil nose `FOOTNOTE_SYNTAX` iz `lib/agents/doctrine.ts`.
- Uređivač: gumb "Fusnota" umeće bilješku ili uređuje označenu; prikaz je nadredni broj (CSS brojač).
  Studio pisanja uživo prikazuje bilješke kao nadredni znak (računalo) ili u popisu bilježaka (mobitel).
- Word: svaka fusnota postaje prava Wordova fusnota (`footnoteReference` i `word/footnotes.xml`), redom
  pojavljivanja, 10 pt jednostruko (zadano; pravilo fakulteta provjerava Lekta). Uvoz Worda pretvara
  Wordove fusnote i bilješke na kraju u čvorove; napomena ostaje samo za bilješku bez teksta.
- Veličina slova fusnote dolazi iz Lekta profila (`footnoteSize`, 67 profila), inače 10 pt zadano.
- Provjera bilježaka (`lib/quality/footnotes/check.ts`, prijenos `provjeri_fusnote.py`): "ibid." u prvoj
  fusnoti rada, lanac "ibid.", skraćeni oblik prije punog, ponovljeni puni oblik i prezime iz fusnote kojega
  nema u izvorima rada; propisi su izuzeti. Radi u provjerama poglavlja (izvor `fusnote`, SIGNAL) s
  bilješkama ranijih poglavlja (`priorFootnotes`); bez njih "prvo puni" nije izveden i poglavlje nije
  "provjereno". Numeracija otpada jer brojeve daje Word.

### Val 5: Hrvatski jezik i tipografija (stanje)

- Lektor `lib/language` (`lintCroatian`, sigurni ispravci `applySafeFixes`) sad radi u proizvodu: u
  provjerama poglavlja (izvor `jezik`, SIGNAL, jedan nalaz po pravilu s prvom pojavom, bez stilskih
  sitnica) i kao gumb Lektura u uređivaču (`lib/language/manuscript-lint.ts`): popis nalaza sekcije i
  fusnota, a "Primijeni sigurne ispravke" mijenja samo nalaze unutar jednog odsječka teksta, pa oznake
  i fusnote ostaju na mjestu. Model i dalje dobiva istu uputu (`TYPOGRAPHY_PROMPT_LINE`).

### Val 1: Word po fakultetu (stanje)

Izvoz ide kroz dijalog `app/pisi/components/docx-export-dialog.tsx`; dokument slaže
`lib/manuscript/docx-document.ts`, izgled razrješava `lib/academic/document-format.ts`.

- Iz Lekta profila (`public/katedra-pack.json`): font, veličina slova, prored, citatni ključ (raspored
  popisa literature: autor-godina i bilješke s visećom uvlakom, brojčani bez nje) i položaj sadržaja
  (kad popis dijelova profila navodi sadržaj). Naziv sastavnice i sveučilišta iz `units`.
- Iz Lektinih pravila profila, kad ih paket nosi: margine (`margins`, sve četiri strane u cm),
  obostrano poravnanje (`justify: true`) i shema brojeva stranica (`pageNumbering`: `od-uvoda` ili
  `rimski-pa-arapski`). Paket koji ih ne nosi daje zadane vrijednosti kao i prije, pa izvoz radi s
  oba oblika paketa. Lekta ta polja ima u `rules` (`margins`, `justify`,
  `checkPageNumberStartAtIntro`, `checkPageNumberScheme`); projekcija `src/integrations/katedra-pack.ts`
  ih mora prenijeti, a `node scripts/sync-katedra-pack.mjs` zatim osvježi `public/katedra-pack.json`.
- Shema brojeva: `od-uvoda` daje prednje stranice (sadržaj, sažetak, izjava) u odjeljku bez broja, a
  Uvod počinje novi odjeljak s brojem 1; `rimski-pa-arapski` prednjim stranicama daje i, ii, iii. Rad
  bez dijela Uvod ostaje neprekinuto numeriran i dijalog to kaže studentu.
- Zadano i tako prijavljeno studentu ("zadano, provjeri s mentorom") kad profil šuti: margine 2,5 cm,
  obostrano poravnanje, neprekinuti brojevi, broj stranice dolje desno, numeracija naslova 1., 1.1.,
  1.1.1., opći predložak naslovnice, popis tablica i slika iza literature.
- Naslovnica iz Lekta profila (`titlePage`, zasad 11 profila Pravnog fakulteta): retci koje profil traži, a
  nisu sveučilište ni sastavnica (npr. Studijski centar socijalnog rada), predložak socijalnog rada
  (Times New Roman 14 bold, naslov 16 bold) i napomena u dijalogu kad profil traži mentora, a polje je
  prazno. Ostali profili imaju opći predložak, označen kao zadano.
- Word polja: sadržaj (`TOC \o "1-3"`), popis tablica i slika (`TOC \t` nad stilovima
  `NatpisTablice` i `NatpisSlike`, samo kad rad ima natpise), `PAGE` u podnožju; `updateFields` u
  postavkama pa Word polja ažurira pri otvaranju. Naslovnica je zaseban odjeljak bez podnožja.
- Položaj sadržaja slijedi redoslijed dijelova u profilu: ispred prvog dijela koji profil navodi iza
  sadržaja, inače iza zadnjeg koji navodi ispred njega (npr. sadržaj iza literature). Studentov dio
  "Sadržaj" i popisi tablica i slika (npr. iz ponovno uvezenog izvoza) zamjenjuju se poljem, bez
  dupliciranja.
- Zadane vrijednosti su sloj dokumenta specifikacije rada; žive izvan `paper-spec` jer je paper-spec
  samo za server, a izvoz radi u pregledniku.
- Nakon preuzimanja dijalog nudi provjeru u Lekti preko postojeće veze projekta (`lektaUrl`, isti
  `project` i `unit`); prije odlaska aktivni nalazi `USER_CHANGED` prelaze u `RECHECK_REQUIRED`.
  Datoteka ne putuje automatski: ugovor predaje ne prenosi DOCX bajtove, pa je student učitava u Lekti.
  Katedra dokument ne provjerava i ne prikazuje ocjenu.
