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

Nakon plaćanja tijek F0 do F8 ide sam, korak po korak, uživo u studiju. Student ne mora ništa odobravati:
- F0 popunjava iz onboardinga i profila; što nedostaje postaje deklarirana pretpostavka, vidljiva u studiju.
- F3 plan se prihvaća automatski i prikazuje; student u svakom trenutku može reći "promijeni" (tezu, strukturu, ton, izgled).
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
