# Empirijski modul (dizajn, bez koda)

Status: dizajn za odluku i podjelu posla. Ništa iz ovog dokumenta nije uključeno u produkciji; modul ide iza
zastavice poslužitelja `KATEDRA_EMPIRICAL_MODULE` (zadano isključeno) i traži zasebnu odluku o puštanju.

Polazište su dvije odluke vlasnika od 12. 12. 2026. koje je prenio koordinator:

1. Za empirijske radove koji se mogu napraviti iz JAVNIH podataka aplikacija sama prikuplja stvarne podatke,
   kodira ih, računa statistiku u kodu i piše rezultate, bolje nego što bi to student napravio sam. Ništa se
   nikad ne izmišlja. Intervjui i ankete se ne generiraju: aplikacija dizajnira instrument i analizira odgovore
   koje student donese.
2. Modul pokriva sve struke i vrste rada iz Lektina paketa (498 profila), ne samo politologiju. Cjevovod je
   jedan, neovisan o struci; struka ulazi kroz adaptere.

Facebook i Instagram se ne strugaju (uvjeti Mete). Meta Content Library je kontrolirani pristup za odobrene
istraživače (v. odjeljak 6), pa društvene mreže ulaze samo kroz ono što student sam donese ili kroz zamjenske
javne izvore (priopćenja, izjave za medije, stenogrami Sabora).

Ovaj dokument mijenja redak "6 Empirijski radovi" u planu dorade (`KAKO_NASTAJE_RAD.md`): pravilo "bez
podataka nema rezultata" ostaje, ali "podaci" sada uključuju i javne podatke koje Katedra zakonito prikupi.
Bez zakonito dostupnih podataka i dalje nema rezultata, nego nacrt istraživanja, instrument ili pregledni rad.

## 1. Načela (ne pomiču se)

1. **Ništa izmišljeno.** Svaka vrijednost u skupu podataka ima izvor s URL-om, vremenom preuzimanja, hashom i
   kopijom (odjeljak 5, E2). Svaka brojka u tekstu ima redak u knjizi izračuna (E6). Ono što se ne može dobiti
   piše se kao "nije dostupno", nikad kao procjena (načelo 3 iz `replikacija-pspp/references/nacela.md`).
2. **Model predlaže, kod provjerava.** Model smije predložiti kodnu knjigu, izdvojiti citat ili dodijeliti kod.
   Kod provjerava da je izdvojeni citat doslovni podniz arhivirane kopije, da je kod iz kodne knjige, da je broj
   izračunat iz podataka. Statistiku nikad ne računa model.
3. **Samo zakonito upotrebljivi izvori.** Izvor ulazi samo ako je u registru politika izvora (`source-policy`)
   s provjerenim uvjetima, URL-om uvjeta i datumom provjere. Zadano je odbijanje: izvor kojeg nema u registru
   se ne dohvaća.
4. **Student odlučuje i brani.** Student odobrava dizajn, kodnu knjigu i uzorak, sam kodira validacijski
   poduzorak, rješava neslaganja i prihvaća svaki tekst. Isporučuje se paket za replikaciju, pa mentor može
   sve ponoviti.
5. **Transparentno.** Metodologija nužno sadrži tekst iz odjeljka 7 (automatizirano prikupljanje, kodiranje
   modelom, pouzdanost, validacija). Izjava o korištenju AI alata ne može se isključiti (`PRODUCT_CONSTITUTION.md`,
   "Smjer proizvoda").
6. **Granica prema Lekti.** Katedra računa sadržaj brojki i piše tekst. Natpise, numeraciju prikaza, SEQ polja,
   popise tablica i formu dokumenta provjerava samo Lekta. Provjere brojki iz `lib/quality/numbers` su provjere
   sadržaja (slaže li se tekst s podacima), ne tehnička provjera DOCX-a, i ne daju ocjenu usklađenosti.
7. **Server i podaci.** Bez produkcijskog DDL-a u Katedri. Svaka nova ruta provjerava prijavu, isti origin,
   vlasništvo projekta i pravo (Pass ili novčanik) na serveru, po projektu. Tekst korpusa i rukopisa nikad ne ide
   u `/api/state` ni u logove.

## 2. Mjesto u tijeku rada (F0 do F9)

| Faza | Što empirijski modul dodaje |
|---|---|
| F0 Intake | Vrsta istraživanja: empirijsko iz javnih podataka, empirijsko sa studentovim podacima, teorijsko. Adapter struke predlaže dizajne iz odjeljka 4. |
| F3 Plan | Metodologija se piše u planu, ne kasnije (`metodologija.md`, uvod: "piše se u modu 1, kao dio plana"). Plan dobiva dizajn, okvir uzorka, operacionalizacijsku tablicu i plan analize. PLAN GATE traži i E1 (odjeljak 5). |
| F4 Dokazi | Uz odlomke literature nastaje korpus ili skup podataka s podrijetlom (E2 do E5). |
| F5 Pisanje | Rezultati i rasprava pišu se samo iz knjige izračuna (E8). |
| F6 Prikazi | Tablice i grafikoni nastaju iz podataka kodom (E7), s retkom "Izvor: autorov izračun prema ...". |
| F7 Audit | Leća "empirija" pokreće `checkNumbers` i provjeru knjige izračuna (`evaluateClaims`) nad svim brojkama. |
| F8 Predaja | Prilog: skup podataka, kodna knjiga, dnevnik i skripta za ponavljanje (E9). |
| F9 Obrana | Ključne brojke s retkom knjige izračuna; ograničenja iz metodologije su materijal za pitanja komisije. |

## 3. Podržani dizajni

Dizajn je ono što se radi; struka je samo adapter (odjeljak 4). Prvih šest dizajna su u opsegu modula.

| Oznaka | Dizajn | Ulaz | Što računa kod | Model smije |
|---|---|---|---|---|
| D1 | Analiza sadržaja javnih tekstova | stenogrami, priopćenja, programi, odluke, studentov izvoz | frekvencije, udjeli, tablice kontingencije, hi-kvadrat, usporedbe skupina, pouzdanost | predložiti kodnu knjigu, izdvojiti jedinice (uz provjeru doslovnosti), kodirati (dva neovisna kodera) |
| D2 | Sekundarna analiza skupova podataka | Eurostat, DZS, Svjetska banka, OECD, WHO, ESS/GESIS (studentovo preuzimanje) | deskriptiva, indeksi, stope (CAGR), korelacija, OLS regresija, panel s fiksnim efektima (kasniji val) | preslikati pojam na varijablu (prijedlog, student potvrđuje) |
| D3 | Komparativna i dokumentna analiza | zakoni (NN, EUR-Lex), strategije, programi stranaka, sudske odluke | matrica usporedbe po kriterijima, prisutnost elemenata, udjeli | kodirati prisutnost kriterija uz doslovan navod |
| D4 | Podaci o događajima (event data) | priopćenja, dnevni red Sabora, službene objave | vremenske serije događaja, učestalost po razdoblju i akteru | izdvojiti događaj (tko, što, kad) uz doslovan navod i datum iz izvora |
| D5 | Sustavni pregled i metaanaliza | objavljeni radovi preko postojećih konektora (PubMed, Europe PMC, OpenAlex, Crossref) | PRISMA tok, tablica uključenih studija, efekt po studiji, DerSimonian-Laird nasumični efekti, I2 | probir sažetaka (postojeća kuka `screen`), izdvojiti podatke iz OA punog teksta uz lokator |
| D6 | Korpusna analiza | licencirani javni korpusi (npr. hrWaC, CC BY-SA 4.0), službeni tekstovi | frekvencije, konkordance, kolokacije, ključnost (log-likelihood) | ništa osim prijedloga upita |
| D7 | Izračun i simulacija nad javnim skupovima | javni skupovi, studentov kod | kasniji val (odjeljak 12) | ne |

Metode koje paket `katedra-pkg` već ima koriste se bez izmišljanja:

- metodologija u osam odjeljaka, uzorak s tri broja, operacionalizacijska tablica, ograničenja kao par "granica
  i što s njom" (`katedra-lite/references/metodologija.md`);
- šest pogrešaka izbora formule: postotak naspram postotnog boda, osnovica rasta, udjeli koji ne daju 100, CAGR
  naspram prosjeka stopa, bazni naspram lančanog indeksa, nominalno naspram realnog (`izracuni.md`,
  `provjeri_izracune.py`, u Katedri `lib/quality/numbers/calculations.ts`);
- tipizirane brojke: jedinica, razdoblje, obuhvat, nazivnik, točno ili procjena (`numeric_semantics.md`);
- replikacija: ništa se ne prepisuje rukom, što program ne ispisuje ne izmišlja se, suhi prolaz prije pisanja,
  tri zadane postavke koje lažu (Studentov naspram Welchova t-testa, izostavljanje malih skupina, glavne
  komponente naspram faktorske analize) (`replikacija-pspp/references/nacela.md`);
- provjere teksta: `check_statistika` (opis naspram p), `check_tablice` (zbrojevi), `numbers_inventory`,
  `propagacija`, brojke iz rasprave (u Katedri `lib/quality/numbers/*`).

Paket NEMA metodu za pouzdanost kodiranja ni za metaanalizu (`vjestine.md`: "Tematsko kodiranje otvorenih
odgovora nije statistička operacija i ne replicira se"). To su nove metode u Katedri i označene su kao takve:

- pouzdanost: Krippendorffova alfa (Hayes i Krippendorff 2007, doi:10.1080/19312450709336664) i Cohenova kapa
  (Cohen 1960, doi:10.1177/001316446002000104), oba DOI-ja provjerena u Crossrefu 12. 12. 2026.;
- metaanaliza: DerSimonian i Laird (1986, doi:10.1016/0197-2456(86)90046-2), izvještavanje po PRISMA 2020
  (Page i sur. 2021, doi:10.1136/bmj.n71), oba provjerena u Crossrefu 12. 12. 2026.

Svaka nova metoda dobiva paritetni test prema izlazu drugog programa (PSPP ili R), isti obrazac kao
`lib/quality/numbers/parity.test.ts`.

## 4. Pokrivenost po strukama

Broj profila je izračunat 12. 12. 2026. funkcijom `detectDiscipline` nad `public/katedra-pack.json` (498 profila).
Funkcija je heuristička (nepoznato pada u društvene), pa su brojevi približni.

| Struka (app) | Profila | Diplomski / završni / seminar | Glavni dizajni iz javnih podataka | Prioritet |
|---|---|---|---|---|
| Humanistika | 98 | 49 / 31 / 9 | D6 korpus (lingvistika), D3 dokumenti (javna domena) | 4 |
| Tehnika i računarstvo | 83 | 30 / 31 / 5 | D5 pregled, D2 javni skupovi (energija, promet), D7 kasnije | 5 |
| Ekonomija i poslovne | 77 | 25 / 28 / 14 | D2 (Eurostat, DZS, Svjetska banka, OECD), D3 godišnja izvješća | 1 |
| Društvene i političke | 71 | 27 / 25 / 8 | D1, D2 (ESS, Eurobarometar preko studenta), D3, D4 | 1 |
| Prirodne znanosti | 65 | 31 / 20 / 1 | D2 (Eurostat okoliš, WHO), D5 | 3 |
| Medicina i zdravstvo | 44 | 18 / 9 / 4 | D5 sustavni pregled i metaanaliza, D2 (WHO, Eurostat zdravlje) | 2 |
| Umjetnost i dizajn | 36 | 24 / 5 / 2 | malo: D3 nad javnim zbirkama (licence po zbirci), ostalo izvan opsega | 6 |
| Pravo | 24 | 7 / 6 / 4 | D3 doktrinarna i komparativna analiza, D1 analiza sudske prakse | 2 |

Ključne riječi u nazivima profila (donja granica, jer mnogi profili nose samo naziv jedinice): zdravstvo 25,
lingvistika 21, ekonomija 18, edukacija 15, komunikacije 12, agronomija 11, pomorstvo 9, kineziologija 7,
psihologija 6, turizam 6, politologija 4, sociologija 3.

Prioritet se računa po broju profila na koje dizajn odmah djeluje: D2 (ekonomija, društvene, dio medicine,
prirodnih, turizma, agronomije i kineziologije) ide prvi, zatim D5 (medicina, zdravstvo, psihologija, edukacija,
kineziologija i pregledni radovi svih struka), zatim D1 i D3 (društvene, pravo, komunikacije), zatim D6.

### 4.1 Ekonomija i poslovne (turizam, pomorstvo i agronomija kao podgrupe)

- **Dizajni:** D2 makro i sektorski pokazatelji; D3 analiza godišnjih izvješća i propisa; D5 pregled.
- **Izvori:** Eurostat (CC BY 4.0 za urednički sadržaj, ponovna uporaba podataka i komercijalno uz navođenje,
  iznimke za podatke trećih strana i zemlje izvan EU/EFTA/kandidata); DZS (Otvorena dozvola na stranicama DZS-a);
  Svjetska banka (CC BY 4.0 uz dodatne uvjete); OECD (podaci "for any purpose, even for commercial use" uz
  navođenje); HNB, ZSE, FINA RGFI (v. odjeljak 6, dijelom nije provjereno ili zabranjuje strojni dohvat).
  Turizam: DZS tablice dolazaka i noćenja i HTZ mjesečne statistike (PDF); uvjeti HTZ-a nisu provjereni.
- **Metode u kodu:** stope i indeksi s deklariranom osnovicom (port `provjeri_izracune.py`), CAGR, realno uz
  deflator iz istog izvora, deskriptiva, korelacija, OLS s robusnim pogreškama; panel s fiksnim efektima i
  testom Hausmana u kasnijem valu.
- **Samo student:** podaci tvrtke koji nisu javni, ankete zaposlenika, intervjui s menadžmentom, interni izvještaji.
- **Pravila iskrenosti:** svaka stopa nosi osnovicu i nominalno ili realno; usporedba udjela u postotnim bodovima;
  korelacija nije uzrok; panel bez dijagnostike se ne izvještava.

### 4.2 Društvene i političke (sociologija, psihologija, edukacija, komunikacije, kineziologija kao podgrupe)

- **Dizajni:** D1 analiza sadržaja (stenogrami, priopćenja, programi); D2 sekundarna analiza (ESS, EVS, ISSP,
  Eurobarometar, PISA i TIMSS za edukaciju); D3; D4; D5 za psihologiju i edukaciju.
- **Izvori:** Hrvatski sabor (ponovna uporaba uz navođenje izvora), Vlada RH (isto, uz provjeru napomena na
  pojedinim dokumentima), DIP (službeni rezultati); ESS (CC BY-NC-SA 4.0, nekomercijalno); GESIS (EVS, ISSP,
  Eurobarometar: prijava, kategorija pristupa, zabrana prosljeđivanja trećima). OECD PISA: podaci pod općim
  OECD uvjetima za podatke, ostali PISA sadržaj CC BY-NC-SA 3.0 IGO.
- **Metode u kodu:** frekvencije, tablice kontingencije s hi-kvadratom i Cramérovim V, Welchov t-test, Mann-Whitney,
  korelacija, OLS i logistička regresija s težinama ankete (ESS i Eurobarometar imaju težinske varijable i
  `search-data-access` GESIS-a izrijekom upozorava na njih), pouzdanost kodiranja.
- **Samo student:** vlastite ankete i intervjui, fokus grupe, eksperimenti, promatranje. Katedra dizajnira
  instrument (upitnik, protokol intervjua, obrazac suglasnosti) i analizira odgovore koje student donese.
  Nikad ne generira odgovore, ispitanike ni transkripte.
- **Pravila iskrenosti:** težine se primjenjuju i to se piše; nalaz ESS-a je o populaciji iz uzorka ESS-a, ne o
  "studentima" ili "mladima" ako ih uzorak tako ne definira; prigodni uzorak se ne predstavlja kao slučajan
  (`metodologija.md` §3).

### 4.3 Pravo

- **Dizajni:** D3 doktrinarna i komparativna analiza propisa (NN, EUR-Lex), D1 analiza sudske prakse (Vrhovni sud,
  Ustavni sud, CURIA).
- **Izvori:** EUR-Lex (ponovna uporaba besplatna "subject to copyright conditions", web servis i dump uz prijavu,
  Cellar SPARQL i REST); CURIA ("Editorial content and the case-law can be reproduced provided the source is
  acknowledged", bez iskrivljavanja smisla, uz oznaku izmjena); domaća sudska praksa: anonimizirane odluke objavljuju
  se na posebnom javnom portalu po Pravilniku (NN 134/2024), uvjeti ponovne uporabe portala nisu provjereni.
  Službeni tekstovi i sudske odluke su nezaštićene tvorevine po čl. 18 ZAPSP-a (opseg provjeriti po vrsti teksta).
- **Metode u kodu:** matrica kriterija po aktima ili odlukama, udjeli ishoda po sudu i razdoblju, vremenske serije.
- **Samo student:** spisi predmeta koji nisu objavljeni, intervjui sa sucima ili odvjetnicima.
- **Pravila iskrenosti:** objavljene odluke su izbor, ne popis svih odluka (portal objavljuje odluke kojima je
  postupak završen, čl. 1 Pravilnika), pa udio ishoda vrijedi za objavljene odluke; važeća verzija propisa i datum.

### 4.4 Medicina i zdravstvo (sestrinstvo, fizioterapija, farmacija, kineziologija u zdravstvenom dijelu)

- **Dizajni:** D5 sustavni pregled i metaanaliza; D2 javna zdravstvena statistika (WHO, Eurostat zdravlje, HZJZ).
- **Izvori:** postojeći konektori PubMed i Europe PMC; NLM upozorava da sažeci mogu biti zaštićeni autorskim
  pravom i traži navođenje NLM-a; WHO skupovi podataka CC BY 4.0 uz dodatne uvjete (zabrana deanonimizacije);
  HZJZ nije provjeren.
- **Metode u kodu:** PRISMA tok iz zapisa pretrage (`coverage` iz `IZVORI.md` već bilježi pogotke i zadržane),
  standardizirane razlike, omjer izgleda i rizika s intervalima, DerSimonian-Laird, I2 i tau2, forest plot iz
  podataka; procjena rizika pristranosti je studentova odluka uz obrazac.
- **Samo student i nikad Katedra:** podaci pacijenata, klinički i laboratorijski podaci, bolnička dokumentacija,
  sve što traži etičko povjerenstvo. Katedra ih ne prima ni kao upload u ovom modulu (zdravstveni podaci su
  posebna kategorija; odluka vlasnika u odjeljku 14).
- **Pravila iskrenosti:** metaanaliza samo kad su ishodi usporedivi; heterogenost se izvještava; bez registriranog
  protokola rad je "pregled s metaanalizom", ne "sustavni pregled po PROSPERO-u".

### 4.5 Humanistika (lingvistika, povijest, filologije)

- **Dizajni:** D6 korpusna analiza; D3 dokumentna analiza građe u javnoj domeni ili pod otvorenom licencom.
- **Izvori:** hrWaC 2.1 (CLARIN.SI, CC BY-SA 4.0, oko 1,4 milijarde pojavnica); službeni tekstovi; zbirke s
  licencom po stavci. Korpusi s ograničenom licencom (npr. akademske licence engleskih korpusa) samo uz studentov
  pristup, i to nakon provjere licence u registru.
- **Metode u kodu:** frekvencije na milijun, disperzija, konkordance, kolokacije (MI, log-likelihood), ključnost
  između dvaju potkorpusa.
- **Samo student:** arhivska građa koja nije digitalizirana ili nije slobodna, terenski zapisi, intervjui.
- **Pravila iskrenosti:** web-korpus nije reprezentativan za "hrvatski jezik"; navodi se verzija korpusa i
  postupak (lematizacija, filtri).

### 4.6 Tehnika i računarstvo, prirodne znanosti

- **Dizajni:** D5 pregled (najčešći oblik bez vlastitog mjerenja); D2 javni skupovi (Eurostat energija, okoliš,
  promet; WHO); D7 izračun i simulacija u kasnijem valu.
- **Samo student:** laboratorijska mjerenja, eksperimenti, prototipovi, terenska uzorkovanja, vlastiti kod
  rješenja. Katedra pomaže s planom mjerenja i analizom donesenih mjerenja (mjerna nesigurnost, regresija), ali
  ne proizvodi mjerenja.
- **Pravila iskrenosti:** simulirani podaci nikad se ne predstavljaju kao mjereni; svaka brojka iz simulacije nosi
  oznaku "simulacija" i parametre.

### 4.7 Umjetnost i dizajn

Rad je uglavnom vlastito djelo i dokumentacija procesa: izvan opsega modula. Moguć je D3 nad metapodacima javnih
zbirki kad je licenca stavke provjerena u registru. Slike se koriste samo s licencom (plan dorade, val 3).

### 4.8 Adapter struke

Adapter je podatak, ne grana koda. Sučelje (skica, piše se u E-paketu WP-A1):

```ts
export interface EmpiricalAdapter {
  discipline: DisciplineId
  /** Dizajni koje struka nudi, redom prioriteta. */
  designs: readonly EmpiricalDesignId[]
  /** Id-ovi izvora iz registra politika izvora koje struka predlaže; izvor izvan registra ne postoji. */
  sources: readonly SourcePolicyId[]
  /** Metode iz statističke jezgre koje struka smije ponuditi i zadane postavke (npr. Welch, alfa 0,05). */
  methods: readonly StatMethodId[]
  /** Što ostaje samo studentu; prikazuje se u F0 i u metodologiji. */
  studentOnly: readonly string[]
  /** Dodatna pravila iskrenosti (npr. "simulacija se ne predstavlja kao mjerenje"). */
  honesty: readonly string[]
}
```

## 5. Cjevovod (isti za sve struke)

Svaki korak ima ulaz, izlaz, vrata i ono što ne smije. Korak se zatvara vratima, ne dojmom.

### E1. Dizajn iz plana

- **Ulaz:** odobreni plan (F3), istraživačko pitanje, adapter struke.
- **Izlaz:** `EmpiricalDesign`: dizajn (D1 do D6), jedinica analize, okvir uzorka (populacija, razdoblje, akteri),
  postupak uzorkovanja (cijeli okvir, slučajni, stratificirani; sjeme slučajnog izbora zapisano), operacionalizacijska
  tablica (pojam, definicija s izvorom i stranicom, mjera, vrijednosti), plan analize (koja metoda za koje pitanje,
  alfa, jednostrani ili dvostrani test), očekivanja ili hipoteze.
- **Vrata:** osam odjeljaka metodologije postoji u planu; dizajn je obrazložen odbacivanjem alternative; svaki
  pojam iz pitanja ima redak u operacionalizaciji; svaki izvor okvira je u registru politika izvora.
- **Ne smije:** početi prikupljanje prije studentova odobrenja dizajna (isti mehanizam kao odobrenje plana:
  odobrenje se veže na otisak sadržaja dizajna).

### E2. Okvir uzorka i prikupljanje s podrijetlom

- Prikupljanje radi samo server, kroz postojeće `safe-fetch.ts` (SSRF zaštita na razini veze), `robots.ts` i
  ograničenja veličine i vremena iz `lib/server/sources`. Novi konektori žive u `lib/server/empirical/connectors/`.
- Dohvaća se samo ono što registar politika izvora dopušta za taj izvor: domena, putanje, način (API, preuzimanje
  datoteke, HTML stranica), najveća učestalost, User-Agent `Katedra/1.0` s kontaktom.
- Za svaku stavku nastaje zapis podrijetla:

```ts
export interface ProvenanceRecord {
  itemId: string            // stabilan: sha256(url kanonski + hash sadržaja)
  sourcePolicyId: string    // redak registra s uvjetima i datumom provjere
  url: string               // kanonski URL
  retrievedAt: string       // ISO, UTC
  httpStatus: number
  contentType: string
  sha256: string            // hash sirovih bajtova odgovora
  bytes: number
  archive: { kind: 'local' | 'wayback'; ref: string } | null
  licence: string           // iz registra, npr. "Otvorena dozvola", "CC BY 4.0", "navesti izvor"
  robots: 'allowed' | 'not_found'  // stanje robots.txt pri dohvatu
}
```

- **Arhivska kopija:** lokalna kopija (sirovi bajtovi) ide u studentov lokalni spremnik u pregledniku, kao odlomci
  izvora danas. Za javne službene stranice provjerava se postoji li snimka u Wayback Machineu i bilježi njezin URL;
  traženje nove snimke (Save Page Now) je odluka vlasnika (odjeljak 14) jer šalje URL trećoj strani.
- **Vrata:** 100 posto stavki ima potpun zapis podrijetla; svaki pad dohvata je redak u dnevniku s razlogom
  (`robots_disallowed`, `not_in_policy`, `fetch_failed`), ne tiha praznina; okvir uzorka nosi tri broja
  (pronađeno, dohvaćeno, upotrebljivo) i razloge ispadanja (`metodologija.md` §3).
- **Ne smije:** zaobilaziti prijavu, plaćeni zid, CAPTCHA ili ograničenje; dohvaćati izvor izvan registra; spremati
  korpus na serveru dulje od trajanja zahtjeva (izuzetak je privremena pohrana agentnog tijeka, odjeljak 9).

### E3. Jedinice analize

- D1 i D4: dokument se dijeli na jedinice deterministički gdje može (stenogram po govorniku i govoru, priopćenje po
  odlomku). Gdje ne može (izjava vođe unutar priopćenja), model PREDLAŽE jedinicu i vraća doslovan citat s
  pomakom; kod odbacuje svaki prijedlog koji nije doslovni podniz arhivirane kopije nakon normalizacije razmaka
  i CR.
- Atribucija govornika u stenogramima je parser (zaglavlja govornika), ne model.
- **Vrata:** svaka jedinica ima `itemId`, pomak, duljinu i atribuciju; isti ulaz daje iste jedinice.

### E4. Kodna knjiga

- Model (uloga `writing`) predlaže kodnu knjigu iz operacionalizacije i teorije s izvorima: varijabla, definicija,
  pravila odlučivanja, primjer i protuprimjer, vrijednosti, "ne može se odrediti" kao izričita vrijednost.
- Pilot: dva kodera kodiraju 30 do 50 jedinica; student čita neslaganja i mijenja kodnu knjigu; najviše dva kruga.
  Verzija kodne knjige je hash; kodiranje se uvijek veže na verziju.
- **Vrata:** student odobrava verziju kodne knjige prije glavnog kodiranja.

### E5. Dvostruko neovisno kodiranje, pouzdanost, validacija

- **Dva kodera, različiti modeli,** po mogućnosti različitih providera. Novi zadaci u routeru: `empirical_code_a`
  (uloga `checks`) i `empirical_code_b` (lanac s pravilom kao `final_review`: drugi provider od kodera A, inače
  drugi model istog providera, nikad isti model). Izvješće bilježi `coderIndependence: cross-provider |
  same-provider`, kao zaglavlje `x-katedra-review-independence` danas.
- Koderi ne vide jedan drugoga; redoslijed jedinica nasumičan (sjeme zapisano); temperatura najniža koju provider
  dopušta; izlaz je strogi JSON (jedinica, varijabla, vrijednost, doslovan navod koji opravdava kod). Navod mora
  biti podniz jedinice, inače je kod nevažeći i jedinica ide u "nekodirano".
- **Pouzdanost** računa kod (WP-S2): Krippendorffova alfa po varijabli (nominalna, ordinalna, intervalna), uz nju
  postotak slaganja i Cohenova kapa za dva kodera. Pragovi: alfa najmanje 0,800 za varijable na kojima se temelji
  zaključak, 0,667 do 0,800 samo za oprezne zaključke, ispod 0,667 varijabla se ne koristi u zaključku (Krippendorffovi
  pragovi; točan navod i stranicu potvrditi u izdanju koje se citira).
- **Neslaganja:** student rješava neslaganja (sučelje pokazuje oba koda i navode). Ako ih je više nego što student
  može (prag u odluci vlasnika), treći model drugog providera arbitrira, a metodologija to izrijekom navodi.
- **Validacijski poduzorak:** student slijepo kodira nasumični poduzorak (zadano 10 posto, najmanje 50 jedinica ili
  sve ako ih je manje) prije nego vidi kodove modela; računa se alfa student naspram konsenzusa modela. Ako je
  ispod 0,667, glavno kodiranje se ne koristi i vraća se na E4.
- **Vrata:** pouzdanost i validacija izračunati i upisani u metodologiju; nijedna nekodirana jedinica nije tiho
  ispuštena (ide u tablicu "isključeno" s razlogom).

### E6. Statistika u kodu i knjiga izračuna

- Statistička jezgra `lib/empirical/stats/` je čista TypeScript funkcija bez mreže i modela, ista u pregledniku i
  na serveru. Svaki rezultat ide u knjigu izračuna:

```ts
export interface StatsLedgerEntry {
  id: string                // npr. "T3.chi2", "R1.b_obrazovanje"
  method: StatMethodId      // npr. "chi2_independence", "welch_t", "ols"
  inputs: { datasetHash: string; variables: string[]; filter: string | null; weights: string | null }
  decisions: string[]       // npr. "Welch, jer skupine nisu jednake veličine", "isključene skupine n < 5"
  value: number
  display: string           // hrvatski zapis s brojem decimala iz pravila prikaza
  unit: string | null
  ci?: [number, number]
  p?: number
  n: number
}
```

- Odluke koje zadane postavke inače skrivaju (Welch ili Student, isključenje malih skupina, glavne komponente ili
  faktorska analiza) moraju biti u `decisions` i u metodologiji (`nacela.md` §6).
- Što jezgra ne zna izračunati, ne izračunava se: redak "nije dostupno" s razlogom, nikad procjena modela.
- **Vrata:** paritetni testovi jezgre prema PSPP ili R ispisu prolaze; ponovni izračun iz istog skupa daje isti
  `display` (idempotentno).

### E7. Prikazi iz podataka

- Tablice i grafikoni nastaju iz skupa podataka i knjige izračuna (svaka ćelija ima `ledgerId`), nikad iz teksta
  modela. Natpis nosi izvor ("Izvor: autorov izračun prema Eurostat, nama_10_gdp, preuzeto 12. 12. 2026.").
  Model smije predložiti vrstu prikaza; crta kod. Usklađuje se s valom 3 i 4 plana dorade (prikazi kao blokovi
  rukopisa). Tehnički izgled prikaza (natpisi, SEQ, popisi) provjerava Lekta.

### E8. Rezultati i rasprava samo iz izračunatih brojki

- Pisanje poglavlja Rezultati i Rasprava dobiva u kontekstu knjigu izračuna, ne sirove podatke. Model piše
  `{{ledger:T3.chi2}}` umjesto brojke; server zamjenjuje oznaku vrijednošću `display` (lanac `model.json` iz
  `rad-docx/references/brojke.md`: nijedna izvedena vrijednost ne postoji drugdje). Brojka koju model napiše
  izvan oznake je nalaz.
- Brojka je i broj riječima ("pet od sedam", "četrdeset posto", "dvije trećine"), razlomak (½), eksponent (³¹²) i
  broj razbijen oblikovanjem ili nevidljivim znakom. Nije brojka: upućivanje (Tablica 3, poglavlje 4.2), propis
  (čl. 24, NN 85/24), stranica citata, datum i godina, ali godina samo u kontekstu datuma ili citata ("u 2024.",
  "(Mudde 2004)"), nikad ispred imenice koja se broji ("2024 ispitanika"). Razina intervala pouzdanosti 90, 95 ili
  99 % uz "interval pouzdanosti" ili "CI" je konstanta metode iz Metodologije, ne redak knjige; granice intervala
  dolaze iz knjige. Prag "p < 0,05" nije iznimka. Iznimke i preostali rizik su u `lib/empirical/ledger.ts`.
- Nakon nacrta: `checkNumbers` (statistika, tablice, izračuni, brojke iz rasprave, inventar) i
  `evaluateClaims` iz `ledger-consistency.ts` nad svim brojkama poglavlja. Blokirajući nalaz vraća poglavlje
  na doradu kroz postojeći mehanizam autopilota (`needs_revision`, najviše tri pokušaja).
- Rasprava slijedi protokol dijela (četiri poteza po nalazu i najjače kontratumačenje) i ne smije tvrditi uzrok
  iz korelacijskog dizajna.

### E9. Isporuka kao prilog

- Paket za replikaciju: skup podataka (CSV, UTF-8, decimalna točka, rječnik varijabli), kodna knjiga (verzija i
  hash), kodovi oba kodera i studentove odluke, izvješće pouzdanosti, knjiga izračuna, dnevnik prikupljanja
  (zapisi podrijetla), skripta za ponavljanje statistike (PSPP sintaksa po obrascu `replikacija-pspp` ili R) i
  tekst transparentnosti.
- Tekstovi trećih strana ulaze u paket samo kad licenca to dopušta (službeni tekstovi, CC BY). Inače paket nosi
  URL, hash i jedinicu kao kratak navod u granicama citiranja (čl. 202 ZAPSP-a), ne cijeli tekst.

## 6. Pravna i etička pravila po izvoru

Sve provjereno 12. 12. 2026. na navedenim adresama, osim gdje piše "nije provjereno". Registar politika izvora
(WP-A2) nosi isti sadržaj strojno; izvor bez retka se ne dohvaća. Promjena uvjeta je novi redak s datumom, ne
prepisivanje (isti obrazac kao cijene u `model-registry.ts`).

### 6.1 Autorsko pravo i rudarenje teksta i podataka

- ZAPSP (NN 111/2021) prenosi Direktivu 2019/790. **Čl. 187** dopušta rudarenje teksta i podataka "znanstvenim
  organizacijama" (sveučilište, institut, neprofitno) i ustanovama kulturne baštine, uz zakonit pristup i čuvanje
  "uz odgovarajuću razinu sigurnosti". **Čl. 188** dopušta rudarenje za druge svrhe samo za djela za koja nositelj
  prava nije izrijekom pridržao prava, uz čuvanje "onoliko vremena koliko je potrebno"; za djela dostupna na mreži
  "jedini primjereni način pridržaja prava je strojno čitljiv način", uključujući metapodatke i uvjete korištenja
  stranice (čl. 188 st. 5).
- **Posljedica za Katedru:** Katedra nije znanstvena organizacija, pa se oslanja na čl. 188. Svaki izvor
  zaštićenih tekstova traži provjeru pridržaja (robots.txt, signali sadržaja, uvjeti korištenja) i ulazi u registar
  samo bez pridržaja. Kopije se čuvaju samo koliko traje rad (odjeljak 9).
- **Čl. 18** (nezaštićene tvorevine) izuzima službene tekstove i "dnevne novosti i druge vijesti koje imaju
  karakter običnih medijskih informacija". Službeni tekstovi Sabora, Vlade, DIP-a i sudova zato su najsigurniji
  korpus; točan doseg za pojedinu vrstu teksta (npr. stenogram, priopćenje) potvrđuje pravnik (odluka 14).
- **Čl. 202** (citati) dopušta navod dijelova zakonito dostupnih djela za znanstveno istraživanje uz navođenje
  izvora i autora; tako jedinica analize ulazi u prilog kad cijeli tekst ne smije.

### 6.2 Izvori po vrsti

| Izvor | Pristup | Uvjeti (provjereno 12. 12. 2026.) | Pravilo u Katedri |
|---|---|---|---|
| Hrvatski sabor (sabor.hr: stenogrami, dokumenti) | HTML i PDF; robots.txt dopušta sadržaj (zabranjene samo sistemske mape) | Pravna napomena: sadržaj se smije ponovno koristiti bez prethodne suglasnosti uz navođenje izvora; samo tiskane NN su vjerodostojne | Dopušteno uz navođenje; vjerodostojnost propisa iz NN. e-Doc baza nema opisan javni API (stranica opisuje uporabu u čitaonici i preko službe), pa se ne dohvaća |
| Vlada RH (vlada.gov.hr: priopćenja, vijesti) | HTML; robots.txt vraća 404 (dohvat dopušten po `robots.ts`) | Dokumenti, podaci i informacije smiju se ponovno koristiti bez suglasnosti uz navođenje izvora, osim gdje je izrijekom drukčije; stranica uvjeta datirana 22. 12. 2014. | Dopušteno uz navođenje; napomena na pojedinom dokumentu ima prednost; fotografije se ne preuzimaju |
| Ured predsjednika, stranačke stranice | nije provjereno | nije provjereno | Zadano odbijeno dok WP-A2 ne upiše provjerene uvjete i robots |
| DIP (izborni rezultati) | službeni PDF rezultata; skupovi DIP-a na data.gov.hr | Provjereni skup DIP-a na data.gov.hr (predsjednički izbori 2014.) nosi "No License Provided"; strojno čitljivi rezultati 2024. nisu potvrđeni | Rezultati kao službeni tekst (čl. 18) uz navođenje; preuzimanje datoteka, ne struganje |
| DZS (podaci.dzs.hr, PC-Axis) | tablice i PC-Axis baze; API nije potvrđen | Otvorena dozvola na stranicama DZS-a: komercijalna i nekomercijalna uporaba, prerada, obvezno navođenje izvora i oznaka izmjena, bez sugeriranja odobrenja | Dopušteno; navod izvora s datumom; mikropodaci DZS-a imaju zasebne uvjete (nije provjereno, samo studentovo preuzimanje) |
| Eurostat | Statistics API, SDMX 2.1 i 3.0, Catalogue API (stranica vodiča; ključ i ograničenja nisu navedeni) | CC BY 4.0 za urednički sadržaj; podaci za komercijalnu i nekomercijalnu uporabu uz navođenje; iznimke: materijal trećih strana traži dozvolu nositelja; podaci zemalja izvan EU/EFTA/kandidata i izvora izvan Eurostata samo za nekomercijalnu ponovnu uporabu; trgovinski podaci koje prijavljuju Švicarska i Lihtenštajn te Austrija (CN8) se ne prodaju | Dopušteno; navod s kodom skupa i datumom preuzimanja |
| Svjetska banka | API | CC BY 4.0 uz dodatne uvjete (arbitraža, bez sugeriranja odobrenja); dio podataka trećih strana se ne smije redistribuirati, piše u metapodacima | Dopušteno; metapodatak pokazatelja se čita i poštuje |
| OECD | SDMX | Podaci: "for any purpose, even for commercial use" uz navod; PISA sadržaj osim podataka CC BY-NC-SA 3.0 IGO | Dopušteno za podatke; PISA dokumenti samo navod |
| WHO (data.who.int) | API | CC BY 4.0 uz dodatne uvjete; zabrana deanonimizacije | Dopušteno; nikad spajanje s osobnim podacima |
| ESS | Data Portal (preuzima student) | CC BY-NC-SA 4.0; "for not-for-profit purposes"; preporuka da se skupovi ne objavljuju na vanjskim stranicama | Samo studentovo preuzimanje i obrada za njegov rad; Katedra ne drži kopiju za druge korisnike; komercijalnost Katedre kao alata traži pravnu provjeru (odluka 14) |
| GESIS (Eurobarometar, EVS, ISSP) | prijava u katalog, preuzima student | Kategorija A: akademsko istraživanje i nastava; zabranjeno prosljeđivanje trećima bez dozvole; brisanje nakon kraja projekta; citat s DOI-jem | Isto kao ESS; brisanje s krajem rada je obvezno; je li Katedra kao obrađivač "treća strana" je pravna odluka (14) |
| EUR-Lex | web servis i dump uz prijavu; Cellar SPARQL i REST | ponovna uporaba besplatna "subject to copyright conditions" | Dopušteno za akte; Cellar REST/SPARQL bez prijave ako se potvrdi |
| CURIA | HTML | reprodukcija uz navođenje izvora, bez iskrivljavanja smisla, uz oznaku izmjena; djela trećih u odlukama traže dozvolu | Dopušteno za tekst odluka |
| Domaća sudska praksa (portal anonimiziranih odluka) | portal po Pravilniku NN 134/2024 | Pravilnik ne uređuje ponovnu uporabu; uvjeti portala nisu provjereni | Zadano odbijeno do provjere |
| FINA RGFI javna objava | web pregled | uporaba samo po Zakonu o računovodstvu i uvjetima Fine; reCAPTCHA protiv botova | Nikad strojni dohvat; student unosi brojke iz izvješća koje sam pregleda, uz lokator |
| HNB, ZSE, HZJZ, HTZ (eVisitor objave), Ustavni sud | nije provjereno | nije provjereno | Zadano odbijeno do provjere u WP-A2 |
| PubMed i Europe PMC | postojeći konektori | NLM: sažeci mogu biti zaštićeni; navesti NLM; bez sugeriranja odobrenja | Kao danas (`IZVORI.md`); puni tekst samo OA s licencom |
| hrWaC 2.1 | CLARIN.SI preuzimanje | CC BY-SA 4.0 | Dopušteno; izvedeni skup nosi istu licencu |
| Hrvatski novinski portali | HTML | v. 6.3 | Nikad skupno prikupljanje |
| Facebook, Instagram | Meta Content Library samo za odobrene istraživače | v. 6.4 | Nikad dohvat; samo studentov unos |

### 6.3 Novinski portali

Stanje robots.txt dohvaćeno 12. 12. 2026.: index.hr, jutarnji.hr, vecernji.hr, 24sata.hr, n1info.hr, tportal.hr i novilist.hr ne
zabranjuju općeg agenta; hina.hr i dnevnik.hr nose Cloudflare signale sadržaja `search=yes, ai-train=no,
use=reference` s izjavom da su to pridržaji prava po čl. 4 Direktive 2019/790 i zabranjuju ClaudeBot, GPTBot,
Google-Extended i CCBot; hrt.hr zabranjuje CCBot, GPTBot i ChatGPT-User.

Uvjeti korištenja su stroži od robots.txt: index.hr (točka 1.5) "nije dopušteno rudarenje teksta i podataka bez
izričitog prethodnog pisanog odobrenja"; tportal.hr dopušta sadržaj samo "za individualne potrebe korisnika". Po
čl. 188 st. 5 ZAPSP-a uvjeti stranice su valjan strojno čitljiv pridržaj.

**Pravilo:** portali se nikad ne prikupljaju skupno ni automatski, ni kad robots.txt dopušta. Članak smije
poslužiti studentu da pronađe izjavu koju zatim traži u primarnom izvoru (priopćenje, stenogram, program), a
pojedinačni navod ide u rad kao citat (čl. 202). Ako student sam donese pojedinačne članke, Katedra ih ne
analizira automatski za izvore s pridržajem; za takav korpus metodologija predviđa ručno kodiranje studenta, a
Katedra računa statistiku nad njegovim kodovima (odluka 14).

### 6.4 Društvene mreže (Meta)

- Bez struganja i bez automatskog dohvata (odluka vlasnika, uvjeti Mete).
- Meta Content Library: pristup imaju istraživači povezani s kvalificiranom akademskom ili neprofitnom
  istraživačkom ustanovom; prijavu pregledava CASD, pa Meta; analiza teče u Meta Secure Research Environment.
  Student to može dobiti samo preko ustanove i mentora; Katedra tim podacima ne pristupa ni ih ne prima, jer
  ostaju u Metinu okruženju.
- Studentov unos: student ručno prepiše ili izveze objave javnih stranica do kojih ima zakonit pristup (izvoz
  podataka vlastitog računa ili stranice kojom upravlja). Pri unosu se uklanjaju komentari i podaci privatnih
  osoba; ostaju samo objave nositelja javne funkcije u toj ulozi. Metodologija navodi način prikupljanja i
  njegova ograničenja (ručni izbor nije potpun okvir).
- Zamjenski javni izvori: priopćenja Vlade i stranaka (kad su u registru), stenogrami Sabora, izborni programi.

### 6.5 Osobni podaci (GDPR)

- Izjave političara su osobni podaci, a politička mišljenja posebna kategorija (čl. 9 st. 1 GDPR-a). Iznimka
  čl. 9 st. 2 t. e (podaci koje je ispitanik "očito objavio") pokriva javne izjave nositelja javne funkcije u
  javnoj ulozi; ne pokriva komentatore, građane ni članove obitelji.
- Smjernice EDPB-a 01/2026 o znanstvenom istraživanju (verzija za javno savjetovanje, usvojena 15. 4. 2026.)
  navode šest pokazatelja znanstvenog istraživanja (metodičnost, etika, provjerljivost i transparentnost,
  autonomija, korist za znanje, doprinos), dopuštaju istraživanje i radi dobiti, a traže anonimizaciju ili
  pseudonimizaciju kad se svrha može postići i izravne identifikatore samo kad je nužno. Studentski rad treba
  procijeniti po istim pokazateljima; to nije potvrđeno za konkretan slučaj.
- Hrvatski Zakon o provedbi Opće uredbe (NN 42/2018) uređuje statističke svrhe (čl. 33, podaci ne smiju omogućiti
  identifikaciju), a znanstveno istraživanje zasebno ne uređuje.
- **Pravila u Katedri:** samo nositelji javne funkcije i javni akteri u javnoj ulozi; bez privatnih osoba
  (komentari se brišu pri unosu); bez spajanja s drugim izvorima radi profiliranja; bez zdravstvenih i drugih
  posebnih podataka osim političkih stavova javnih aktera; pseudonimizacija ostalih osoba koje se spominju u
  tekstu prije kodiranja (zamjena imena oznakom, kod u pregledniku). Uloga Katedre (izvršitelj obrade za
  studenta ili zajednički voditelj) je odluka vlasnika s pravnikom (14).

## 7. Tekst transparentnosti u metodologiji

Metodologija rada koji koristi modul mora sadržavati ove stavke (popunjava ih kod iz dnevnika, model ih ne
izmišlja; sve u uglatim zagradama dolazi iz zapisa):

1. **Prikupljanje:** "Građa je prikupljena automatizirano alatom Katedra [verzija] od [datum] do [datum] iz
   izvora: [popis s URL-om]. Za svaku stavku zabilježeni su adresa, vrijeme preuzimanja i SHA-256 sažetak sadržaja;
   popis je u Prilogu [n]. Pronađeno je [a] stavki, preuzeto [b], analizirano [c]; razlozi isključenja: [popis]."
2. **Pravna osnova i licence:** izvori, licence i način navođenja.
3. **Jedinica analize i uzorak:** definicija, postupak izbora, sjeme slučajnog izbora, granica poopćavanja.
4. **Kodiranje:** "Kodnu knjigu (Prilog [n], verzija [hash]) predložio je jezični model [model] i nakon pilota na
   [k] jedinica izmijenio i odobrio autor. Jedinice su neovisno kodirala dva jezična modela, [model A] i
   [model B] ([isti ili različiti] dobavljač), uz uputu da svaki kod potkrijepe doslovnim navodom iz jedinice."
5. **Pouzdanost:** Krippendorffova alfa po varijabli, postotak slaganja i kapa, s pragovima i odlukom o
   varijablama ispod praga.
6. **Validacija:** "Autor je slijepo kodirao nasumični poduzorak od [m] jedinica; slaganje autora i konsenzusa
   modela iznosi alfa = [x]. Neslaganja modela ([d] jedinica) razriješio je autor [ili: treći model, uz navod]."
7. **Analiza:** metode, programi i odluke iz knjige izračuna (Welch ili Student, isključenja, težine), uz
   napomenu da je izračun ponovljiv skriptom iz Priloga [n].
8. **Ograničenja:** nepotpunost okvira, pristranost izvora (službena priopćenja nisu sve izjave), granice
   automatskog kodiranja, razdoblje, ono što dizajn ne može pokazati.
9. **Izjava o korištenju AI alata:** iste činjenice u obliku koji fakultet traži (postojeći `ai_statement`).

## 8. Model troška po radu

Cijene iz `lib/server/ai/model-registry.ts` (provjerene 11. 12. 2026.); izračun skriptom nad `costUsd`.
Pretpostavke: kodna knjiga 3.000 tokena, upute 400, jedinica 450 tokena, izlaz 200 tokena po jedinici, 10 jedinica
po pozivu (nasumičan redoslijed), Anthropic cache za kodnu knjigu, Gemini bez cachea; izdvajanje jedinica 2.400
ulaza i 300 izlaza po dokumentu; kodna knjiga tri poziva pisanja (nacrt i dvije revizije); arbitraža 15 posto
jedinica; izvješće dva poziva pisanja. Statistika, prikupljanje i provjere su kod i ne troše tokene.

| Rad | Jedinica | Dokumenata | Datum cijene | Kodna knjiga (opus) | Izdvajanje (haiku) | Koder A (haiku) | Koder B (gemini-3.8-flash) | Koder B (sonnet, isti provider) | Arbitraža (gemini-4-carbon) | Izvješće (opus) | Ukupno uz B flash | Ukupno uz B sonnet |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Seminarski | 200 | 80 | 12. 12. 2026. | 0,276 | 0,031 | 0,031 | 0,268 | 0,609 | 0,215 | 0,172 | 0,99 USD | 1,33 USD |
| Seminarski | 200 | 80 | 15. 1. 2027. | 0,276 | 0,031 | 0,031 | 0,537 | 0,609 | 0,215 | 0,172 | 1,26 USD | 1,33 USD |
| Završni | 500 | 200 | 12. 12. 2026. | 0,276 | 0,078 | 0,076 | 0,671 | 1,512 | 0,544 | 0,172 | 1,82 USD | 2,66 USD |
| Završni | 500 | 200 | 15. 1. 2027. | 0,276 | 0,078 | 0,076 | 1,343 | 1,512 | 0,544 | 0,172 | 2,49 USD | 2,66 USD |
| Diplomski | 1000 | 400 | 12. 12. 2026. | 0,276 | 0,156 | 0,152 | 1,343 | 3,017 | 1,074 | 0,172 | 3,17 USD | 4,85 USD |
| Diplomski | 1000 | 400 | 15. 1. 2027. | 0,276 | 0,156 | 0,152 | 2,685 | 3,017 | 1,074 | 0,172 | 4,52 USD | 4,85 USD |

To je dodatak trošku pisanja rada iz `MODELI_I_TROSAK.md` (0,70 / 1,02 / 1,31 USD). D2 (sekundarna analiza) gotovo ne
troši tokene: preslikavanje pojma na varijablu je nekoliko poziva uloge `checks` (ispod 0,01 USD), ostalo je kod.
Arbitraža je najskuplji promjenjivi dio; ako student razriješi neslaganja sam, otpada.

Naplata ide postojećim putem (`lib/ai/cost-policy.ts`): stvarni model, stvarni tokeni, rezervacija za najskuplji
model lanca. Prije pokretanja kodiranja student vidi procjenu i potvrđuje je; kodiranje staje čisto kad ponestane
salda i nastavlja bez ponovnog plaćanja već kodiranih jedinica (kodovi se pamte po hashu jedinice i verziji
kodne knjige).

## 9. Privatnost i zadržavanje

- **Lokalno je kanonsko.** Korpus, arhivske kopije, kodovi i skup podataka žive u studentovu lokalnom spremniku
  u pregledniku, kao rukopis i odlomci izvora danas. Server ih ne sprema (nema tablice; nema DDL-a u Katedri).
- **Prolaz kroz server:** dohvat i kodiranje prolaze kroz server samo za trajanje zahtjeva. Za autopilot na
  serveru vrijedi postojeća iznimka (`PRODUCT_CONSTITUTION.md`, Privatnost): privatna privremena pohrana uz
  zaseban pristanak, najviše 72 sata, brisanje pri opozivu ili brisanju tijeka, nikad u `/api/state`, logove ni
  javni bucket. Nema nove iznimke.
- **Logovi:** samo strukturirani metapodaci (broj stavki, kodovi grešaka, trajanje, `sourcePolicyId`), nikad tekst
  jedinice, navod ni URL s parametrima koji nose osobne podatke.
- **Rok:** podaci pod uvjetima koji traže brisanje (GESIS, ESS) brišu se kad student označi rad predanim ili
  nakon roka koji odredi vlasnik (odluka 14); sučelje to pokazuje. Za čl. 188 ZAPSP-a kopija se ne čuva dulje od
  potrebnog za rad.
- **Podizvršitelji:** tekst jedinica ide providerima modela (Anthropic, OpenAI, Google) kao i tekst rada danas;
  preduvjeti iz `MODELI_I_TROSAK.md` (popis podizvršitelja prije ključa OpenAI ili Gemini) vrijede i ovdje. Ako se
  uključi Wayback Save Page Now, Internet Archive prima URL-ove (ne sadržaj), i to mora pisati u politici privatnosti.

## 10. Politika fakulteta o AI-ju

- Postojeća zaštita autopilota (ACADEMIC_POLICY_BLOCK, `KAKO_NASTAJE_RAD.md`) vrijedi i za modul: verificirano
  pravilo fakulteta koje zabranjuje AI blokira i kodiranje i pisanje rezultata, a otključava ga samo studentova
  potvrda mentorova dopuštenja vezana uz to pravilo.
- Kodiranje modelom je metoda istraživanja, ne samo pomoć u pisanju. Predlaže se zasebna potvrda: "Mentor zna da
  je građu kodirao jezični model i odobrava taj postupak" (odluka 14). Bez nje modul nudi samo prikupljanje,
  statistiku nad studentovim kodovima i prikaze.
- Gdje fakultet traži izjavu o AI-ju, stavke iz odjeljka 7 ulaze u nju. Mentor u uvidu vidi dnevnik, pouzdanost i
  validaciju.
- Marketing prema studentima ne obećava "istraživanje umjesto tebe"; obećava provjerljivo istraživanje s paketom
  za replikaciju koje student razumije i brani (`PRODUCT_CONSTITUTION.md`, Smjer proizvoda).

## 11. Mjerenje kvalitete

### 11.1 Slučaj populizma (prvo mjerilo)

Zadatak: prikupiti javne izjave pet vođa u kampanji za parlamentarne izbore 2024. iz zakonito upotrebljivih
izvora, kodirati populističke elemente i usporediti vođe.

- **Akteri:** popis potvrđuje vlasnik (odluka 14). Prijedlog: Andrej Plenković (HDZ), Zoran Milanović (nositelj
  liste Rijeke pravde), Sandra Benčić (Možemo), Most (Božo Petrov ili Nikola Grmoja), Ivan Penava (DP). Popis
  nije provjeren u ovom PR-u.
- **Razdoblje:** od raspuštanja Sabora (ožujak 2024.) do izbora 17. 4. 2024.; točne datume upisuje slučaj iz
  službenih objava.
- **Izvori po pravilima odjeljka 6:** priopćenja i izjave na vlada.gov.hr (za predsjednika Vlade), stranačke
  stranice i stranica Ureda predsjednika tek nakon upisa u registar, izborni programi stranaka, stenogrami Sabora
  za razdoblje prije raspuštanja kao kontrolni korpus. Portali i Meta samo kao studentov ručni unos, odvojeno
  označen. Rezultati DIP-a kao kontekst (službeni tekst).
- **Kodna knjiga:** iz literature o populizmu koju odredi slučaj (npr. antielitizam, narodocentrizam, manihejska
  podjela, isključivanje), s izvorima i stranicama; ne izmišlja je model.
- **Mjere i vrata (sve tvrdo):**
  1. 100 posto stavki ima zapis podrijetla i redak u registru; nula dohvata izvan registra (test nad dnevnikom).
  2. Alfa najmanje 0,800 za glavne varijable, inače je slučaj "nije spremno".
  3. Ljudska validacija: vlasnik ili politolog kojeg odredi slijepo kodira 50 nasumičnih jedinica; alfa čovjek
     naspram konsenzusa najmanje 0,667.
  4. Nula brojki u Rezultatima i Raspravi bez retka knjige izračuna (`evaluateClaims`), nula HARD nalaza
     `checkNumbers`.
  5. Replikacija: ponovno pokretanje iz arhivskih kopija daje isti hash skupa podataka i iste vrijednosti
     (kodovi iz predmemorije po hashu); ponovno kodiranje bez predmemorije mjeri pomak kodova i izvještava ga.
  6. Slijepa usporedba s obranjenim radom na sličnu temu po metodi iz `KVALITETA.md` (sintetički slučaj
     `tests/fixtures/katedra-pkg/regen-slucaj.json` služi samo za cjevovod, ne kao mjerilo).
- **Trošak:** procjena prije pokretanja i `--max-usd` kao u `scripts/evals/obranjeni.mjs`.

### 11.2 Mjerila po strukama (kasnije)

Po jedan slučaj za D2 (ekonomija: Eurostat i DZS, npr. inflacija i plaće), D5 (medicina: pregled s metaanalizom iz
OA studija), D3 (pravo: usporedba propisa iz EUR-Lexa i NN-a), D6 (lingvistika: hrWaC). Isti obrazac vrata:
podrijetlo, paritet statistike, nula brojki bez knjige, replikacija.

## 12. Izvan opsega i zašto

| Što | Zašto |
|---|---|
| Generiranje odgovora na ankete, ispitanika, intervjua, transkripata, mjerenja | To je izmišljanje podataka; nema iznimke |
| Struganje Facebooka, Instagrama i drugih mreža | Uvjeti platformi; Meta Content Library je samo za odobrene istraživače u Metinu okruženju |
| Skupno prikupljanje novinskih portala | Pridržaj TDM-a u uvjetima (index.hr) i signalima (Hina, dnevnik.hr); pravo nakladnika |
| Podaci pacijenata i klinički podaci | Posebna kategorija, etičko povjerenstvo, nema pravne osnove za Katedru |
| Zaobilaženje prijave, plaćenog zida, CAPTCHA (npr. FINA RGFI) | Uvjeti izvora i čl. 188 ZAPSP-a |
| Mikropodaci pod ugovorom (DZS povjerljivi podaci, GESIS kategorije B i C) | Ugovor glasi na istraživača i ustanovu; Katedra nije stranka |
| D7 izvršavanje studentova ili generiranog koda na serveru | Sigurnost (izvršavanje proizvoljnog koda); kasniji val, najprije u pregledniku (npr. WebR ili Pyodide), odluka 14 |
| Kvalitativno tematsko kodiranje kao "statistika" | Paket: nije statistička operacija i ne replicira se; dopušteno samo kao opisna analiza uz pouzdanost |
| Ocjena forme prikaza i dokumenta | Lekta |

## 13. Radni paketi

Paketi su neovisni koliko je moguće; svaki ima jednog vlasnika datoteka. Razina prema `CLAUDE.md`
(`critical` za sigurnost, rute, naplatu, router i granicu; `implementer` za ostalo). Valovi idu paralelno unutar
sebe. Prioritet unutar vala slijedi pokrivenost iz odjeljka 4.

### Val 1: temelji (paralelno)

| WP | Što | Datoteke (vlasnik) | Gotovo kad | Testovi | Razina |
|---|---|---|---|---|---|
| A1 | Tipovi modula i adapteri struka (podatak) | `lib/empirical/types.ts`, `lib/empirical/adapters/*.ts`, `lib/empirical/adapters/index.ts` | Osam adaptera prema odjeljku 4; adapter navodi samo izvore iz registra | `adapters.test.ts`: svaki `sources` postoji u registru, svaka struka iz `DISCIPLINE_IDS` ima adapter; negativna kontrola s izmišljenim izvorom pada | implementer |
| A2 | Registar politika izvora (zadano odbijeno) | `lib/empirical/source-policy.ts` | Redak po izvoru iz 6.2 s URL-om uvjeta, datumom provjere, licencom, dopuštenim domenama i putanjama, načinom i učestalošću; "nije provjereno" znači odbijeno | `source-policy.test.ts`: URL izvan registra odbijen, redak bez `verifiedAt` odbijen, promjena uvjeta je novi redak; mutacija u `tests/gate-mutations*` jer je gard nad sigurnošću i pravom | critical |
| A3 | Podrijetlo i arhiv | `lib/empirical/provenance.ts` | `ProvenanceRecord`, SHA-256 sirovih bajtova, stabilan `itemId`, manifest u CSV i JSON | `provenance.test.ts`: isti bajtovi isti id; CR normalizacija ne mijenja hash sirovih bajtova; dvostruki prolaz je no-op | implementer |
| S1 | Statistička jezgra: deskriptiva i testovi | `lib/empirical/stats/descriptive.ts`, `lib/empirical/stats/tests.ts`, `lib/empirical/stats/fixtures/` | Sredine, raspršenja, tablice kontingencije, hi-kvadrat i Cramérov V, Welch i Student t, Mann-Whitney, Pearson i Spearman, stope i indeksi s deklariranom osnovicom (port `provjeri_izracune.py`) | `stats-parity.test.ts` prema PSPP ispisima generiranima izvan repozitorija (obrazac `replikacija-pspp`); razlika samo u zadnjoj ispisanoj decimali | implementer |
| S2 | Pouzdanost kodiranja (nova metoda) | `lib/empirical/stats/reliability.ts` | Krippendorffova alfa (nominalna, ordinalna, intervalna, s nedostajućim vrijednostima), postotak slaganja, Cohenova kapa | Paritet prema R paketu `irr` ili `krippendorffsalpha` (fiksture izvan repozitorija); negativna kontrola: zamijenjeni kodovi spuštaju alfu | implementer |

### Val 2: sekundarna analiza (D2, najveća pokrivenost)

| WP | Što | Datoteke | Gotovo kad | Testovi | Razina |
|---|---|---|---|---|---|
| C1 | Statistički konektori | `lib/server/empirical/connectors/eurostat.ts`, `worldbank.ts`, `oecd.ts`, `who.ts`, `dzs.ts`, `lib/server/empirical/connectors/index.ts` | Dohvat skupa po kodu kroz `safe-fetch`, zapis podrijetla, licenca iz registra; DZS tek kad se potvrdi strojni pristup | Fiksture odgovora (bez mreže u CI-ju); konektor odbija domenu izvan registra; pad mreže daje redak u dnevniku | critical (mrežni izlaz) |
| S3 | Regresija | `lib/empirical/stats/regression.ts` | OLS s robusnim pogreškama (HC1), logistička, težine ankete; panel s fiksnim efektima kao zaseban korak | Paritet prema R `lm`/`glm` ispisima; deterministički rezultat | implementer |
| L1 | Knjiga izračuna i oznake u tekstu | `lib/empirical/ledger.ts` | `StatsLedgerEntry`, zamjena `{{ledger:id}}` vrijednošću, most prema `evaluateClaims` i `checkNumbers` | Brojka izvan oznake je nalaz; nepostojeći id ruši zamjenu; mutacija u `tests/gate-mutations*` (gard nad brojkama koje ulaze u rad) | critical |
| P1 | Prikazi iz podataka | `lib/empirical/displays.ts` | Tablica i grafikon (podaci za postojeći blok prikaza) sa `ledgerId` po ćeliji i natpisom izvora; usklađeno s valom 3 i 4 | Svaka ćelija ima `ledgerId`; zbrojevi prolaze `checkTables`; bez provjere forme (Lekta) | implementer |
| R1 | Router: novi zadaci | `lib/server/ai/model-router.ts`, `lib/server/ai/model-router.test.ts` | `empirical_codebook` (writing), `empirical_extract` i `empirical_code_a` (checks), `empirical_code_b` (lanac s isključenjem providera kodera A, nikad isti model) | Testovi lanca kao za `final_review`; nepoznat zadatak i dalje `checks` | critical |

Izvedba C1 (pregled PR-a #130, 12. 12. 2026.):

- **Katalog Eurostata za pretragu** je `dataflow/ESTAT/all?detail=allstubs` (oko 1,5 MB, 2 do 3 s), ne puni
  dataflow (oko 20 MB, 15 do 20 s i stotine MB pri parsiranju), koji ne stane u rok i memoriju serverless
  funkcije. Granica je 4 MB i 20 s; datum ažuriranja skupa daje `metadata`. Katalozi se drže u memoriji
  instance 6 sati (samo kod i naziv); hladna instanca ga dohvaća ponovno.
- **Razmak zahtjeva** (`minIntervalMs` retka) dijele svi istodobni zahtjevi iste instance (zajedničko stanje u
  `lib/server/sources/http.ts`, test s dva istodobna poziva). Između instanci serverless funkcija nije
  zajednički: N instanci smije poslati do N zahtjeva u razmaku. Razmak je Katedrina granica, ne uvjet izvora;
  zajednički razmak preko instanci (npr. u bazi) je zaseban paket ako izvor uvede ograničenje.
- **robots.txt** vrijedi samo iz odgovora 200 s `text/plain` bez izazova zaštite od botova; izazov ili HTML
  stranica ruše dohvat (zatvoreno pri kvaru). 404 i 410 znače da pravila nema.
- **Licence:** Svjetska banka daje seriju samo uz `License_Type` CC BY 4.0 iz metapodataka serije, a podaci se
  traže iz istog izvora (`source`) čija je licenca provjerena. Eurostat: skup s teritorijem izvan EU, EFTA-e i
  država kandidatkinja nosi napomenu da se ti podaci smiju koristiti samo nekomercijalno (i skup izvornih
  institucija izvan Eurostata); smije li Katedra kao komercijalni alat takve podatke dohvatiti za studenta je
  dio pravne provjere iz odjeljka 14 (točka 1). OECD konektor prima samo tokove OECD-ovih agencija.
- **WHO:** redak `who` pokriva data.who.int; GHO OData (`ghoapi.azureedge.net/api`) nema redak jer uvjeti nisu
  jednoznačni (odjeljak 14, točka 9). Konektor postoji, a registar ga odbija.
- **DZS:** bez automatskog dohvata (odjeljak 14, točka 10).

### Val 3: analiza sadržaja i dokumenata (D1, D3, D4)

| WP | Što | Datoteke | Gotovo kad | Testovi | Razina |
|---|---|---|---|---|---|
| C2 | Prikupljači službenih tekstova | `lib/server/empirical/collectors/sabor.ts`, `vlada.ts`, `eurlex.ts`, `curia.ts` | Popis stavki u razdoblju, dohvat, parser govornika za stenograme, zapis podrijetla | Golden fiksture stranica (snimljene, javni službeni tekst); robots i registar se poštuju na svakom skoku | critical |
| K1 | Jedinice, kodna knjiga i kodiranje | `lib/empirical/units.ts`, `lib/empirical/codebook.ts`, `lib/server/writing-engine/empirical/*` (upute samo na serveru) | E3 do E5: doslovnost navoda, nasumičan redoslijed sa sjemenom, predmemorija po hashu jedinice i verziji kodne knjige, izvješće neovisnosti | Navod koji nije podniz odbijen; isti ulaz isti kodovi iz predmemorije; gard `bundle-guard.test.ts` pokriva nove upute | critical |
| T1 | Rute modula | `app/api/empirical/collect/route.js`, `app/api/empirical/code/route.js`, testovi ruta | Prijava, isti origin, vlasništvo projekta, pravo (Pass ili novčanik) na serveru po projektu, ograničenje učestalosti, zastavica `KATEDRA_EMPIRICAL_MODULE`; tekst nikad u log | Testovi kao `app/api/sources/routes.test.js`; zahtjev za tuđi projekt odbijen; bez prava odbijen kao danas `/api/chat`; isključena zastavica 404; `npm run test:e2e:*` za projekt i rute | critical (critical pregled prije spajanja, naplata) |
| U1 | Sučelje u studiju | `app/pisi/components/empirical/*` | Odobrenje dizajna i kodne knjige, procjena troška, slijepi validacijski poduzorak, rješavanje neslaganja, pregled dnevnika | Komponentni testovi; validacija se ne može ispuniti nakon prikaza kodova modela | implementer |
| X1 | Paket za replikaciju i tekst transparentnosti | `lib/empirical/package.ts`, `lib/empirical/transparency.ts` | E9 i odjeljak 7 iz dnevnika, licence određuju što ide cijelo, a što kao navod | Tekst nema nijedno polje bez izvora u dnevniku; paket bez zaštićenog cijelog teksta za izvor bez licence | implementer |

Izvedba K1 (12. 12. 2026.; čista logika u `lib/empirical/coding/*`, upute samo na serveru u
`lib/server/writing-engine/empirical/*`; bez ruta i sučelja, zastavica ostaje isključena):

- **Doslovnost** (`text.ts`): izjednačavaju se samo CR, nizovi razmaka, NFC i nevidljivi znakovi; navod kraći od
  tri znaka ne opravdava kod. Navod počinje i završava na granici riječi ("pošteno" nije navod iz "nepošteno";
  razlog `quote_partial_word`). Pomak i duljinu jedinice uvijek računa kod; pomak modela je samo nagovještaj.
  Odlomci se dijele na praznom retku, a CRLF je jedan prijelom (isti odlomci za CRLF i LF).
- **Jedinice** (`units.ts`): odlomci i govori iz parsera deterministički; prijedlog modela samo kao doslovan navod,
  preklopljen ili dvostruk se odbija s razlogom. Atribucija govornika samo iz parsera.
- **Kodna knjiga** (`codebook.ts`): izričita vrijednost `ne_moze_se_odrediti` u svakoj varijabli; izvor varijable
  mora biti na studentovu popisu; nepoznato polje se odbija (verzija je hash kanonskog JSON-a); glavno kodiranje
  traži odobrenje točno te verzije, najviše dva kruga pilota.
- **Odgovori modela** (`strict-json.ts`, `parse.ts`): jedan JSON objekt ili jedan ograđeni blok bez proze; dvostruki
  ključ se odbija. Kod izvan knjige, navod koji nije podniz jedinice, jedinica izvan serije i dvostruka dodjela
  poništavaju ćeliju; svaka ćelija serije završi kao kodirana ili nekodirana s razlogom.
- **Pouzdanost** (`agreement.ts`): alfa, kapa i postotak slaganja iz `stats/reliability.ts` po varijabli; model koji
  je ijednom kodirao kao koder A i kodirao kao koder B (na bilo kojoj jedinici), verzija koja nije hash predane knjige,
  miješane verzije knjige ili jedinice bez zapisa bacaju pogrešku. Na ordinalnoj i intervalnoj
  ljestvici `ne_moze_se_odrediti` je nedostajuća vrijednost. Redci knjige izračuna `K.alpha.*`, `K.kappa.*`,
  `K.slaganje.*`.
- **Koderi** (`routing.ts`): lanac kodera B dobiva modele koje je koder A STVARNO koristio (iz zapisa kodova) i
  isključuje sve njih; arbitar nikad nije model kodera, prednost ima treći provider.
- **Neslaganja** (`arbitration.ts`): prag vrijedi po varijabli. Varijabla s najviše 20 neslaganja: sva rješava
  student; iznad 20: student dobiva 20 izabranih sjemenom (zasebno sjeme po varijabli), ostatak rješava treći model.
  Prag je parametar `threshold`, zadano 20 po varijabli (zadano, vlasnik može promijeniti). Arbitar smije izabrati samo
  kod kodera A, kod kodera B ili `ne_moze_se_odrediti` (provjera i pri parsiranju i pri primjeni odluka iz pohrane).
  Neslaganje koje arbitar nije valjano riješio vraća se studentu; nerazriješeno ide u "isključeno".
- **Validacija** (`validation.ts`): 10 posto, najmanje 50, obvezna za završni i diplomski (i za nepoznatu vrstu),
  izbor iz sjemena; izračun odbija poduzorak koji nije točno onaj iz zapisanog sjemena nad svim jedinicama.
  Studentovi kodovi samo dok mu kodovi modela nisu prikazani. Konsenzus modela je slaganje kodera ili odluka arbitra;
  ćelije koje je riješio student ne ulaze. `n` u knjizi su samo parovi koji su ušli u alfu. Nedefinirana alfa ne prolazi.
- **Mentorova potvrda** (`consent.ts`): `katedra_projects.gen.aiAck.empirical_llm_coding` sa serverskim `at` i
  verzijom izjave `mentor-empirical-coding-v1`. `/api/state` već odbacuje klijentov `gen.aiAck` i čuva spremljeni, pa
  potvrdu upisuje samo serverska ruta (T1). `empiricalCodingGate` traži zastavicu, pravilo fakulteta (kvar čitanja
  nije dopuštenje) i potvrdu; provedba u rutama je T1.
- **Ključevi naplate** (`batches.ts`): plan prolaza (koder A, koder B, pilot, arbitraža) nastaje jednom i zamrzava se
  uz pokretanje; jedinice iz predmemorije (verzija knjige, koder, jedinica) ne ulaze u plan. Ključ serije je
  `katedra-emp-` i SHA-256 nad pokretanjem, prolazom, verzijom knjige, rednim brojem serije, točnim popisom jedinica
  i pokušajem (najviše tri). Oporavak čita zamrznuti plan i dobiva isti ključ i isti ulaz, pa izvođač (Lekta 0114)
  vraća izvorni odgovor bez nove naplate; plan se nikad ne preračunava iz trenutne predmemorije. Model nije u ključu:
  identitet izvođenja ga veže uz requestId, a prelazak na drugi model lanca je novi pokušaj. U ulaz modela ne ide
  promjenjivo stanje (pravilo fakulteta, potvrda, saldo).
- **Upute** (`coding-prompt.ts` i ostale): koderi A i B dobivaju iste upute; kodna knjiga je stabilan system za
  prompt cache; podaci su ograđeni (`fence.ts`). Pravila Rezultata (`results-rules.ts`): brojke samo kao
  `{{ledger:id}}`, razina 95 % uz "interval pouzdanosti" ili "CI" je konstanta metode, knjiga se modelu šalje bez
  vrijednosti.
- **Otvoreno za T1:** adapter providera (`providers.ts`) nema parametar temperature, pa "najniža temperatura" iz E5
  traži izmjenu adaptera; ruta mentorove potvrde (`/api/projects/ai-ack`) još ne prihvaća ključ
  `empirical_llm_coding` (popis `AI_ACK_KEYS` u `/api/state` ga ne poznaje), pa potvrdu upisuje i prikazuje tek T1; trajna pohrana plana i kodova (lokalno, odjeljak 9) i zapis `modelCodesShownAt` dolaze s
  rutama i sučeljem.
- **Trošak na 100 jedinica** (cijene iz registra; koder A haiku, arbitraža 15 posto na gemini-4-carbon, izdvajanje
  za 40 dokumenata): 0,28 USD uz koder B gemini-3.8-flash (cijena 12. 12. 2026.), 0,41 USD od 15. 1. 2027., 0,45 USD
  uz koder B sonnet. Bez arbitraže 0,17, 0,30 i 0,34 USD. Kodna knjiga i izvješće (oko 0,45 USD) su po radu.

### Val 4: ostali dizajni i mjerenje

| WP | Što | Datoteke | Gotovo kad | Testovi | Razina |
|---|---|---|---|---|---|
| M1 | Sustavni pregled i metaanaliza (D5) | `lib/empirical/stats/meta.ts`, `lib/empirical/prisma.ts` | PRISMA tok iz `coverage` pretrage, efekti po studiji, DerSimonian-Laird, I2, forest plot podaci; izdvajanje podataka iz OA punog teksta s lokatorom | Paritet prema R `metafor`; studija bez lokatora ne ulazi | implementer |
| K2 | Korpusna analiza (D6) | `lib/empirical/corpus.ts`, `lib/server/empirical/collectors/clarin.ts` | Frekvencije, konkordance, kolokacije, ključnost; preuzimanje samo licenciranih korpusa iz registra | Golden nad malim CC BY-SA isječkom; licenca izvedenog skupa | implementer |
| B1 | Mjerilo populizma | `scripts/evals/empirijski.mjs`, `evals/empirijski/populizam-2024.json`, `lib/quality/empirical/*` | Vrata 1 do 5 iz 11.1 automatski, 6 kroz postojeći obranjeni tijek; `--max-usd`, `--dry` | Bez ključeva ispisuje "preskočeno"; slučaj s izvorom izvan registra pada | implementer |
| DOC | Dokumentacija | `docs/product/KAKO_NASTAJE_RAD.md` (val 6), `docs/product/MODELI_I_TROSAK.md` (tablica troška), `docs/product/IZVORI.md` (poveznica) | Dokumenti usklađeni sa spojenim kodom | nema (docs) | implementer |

Redoslijed spajanja za datoteke koje dira više paketa: R1 prije K1 (K1 koristi nove zadatke); L1 prije P1 i X1;
A2 prije C1 i C2. Nijedan paket ne uključuje zastavicu; uključenje je zasebna odluka o puštanju.

## 14. Odluke vlasnika

1. **Pravna provjera** prije uključenja: doseg čl. 18 ZAPSP-a za stenograme i priopćenja; može li Katedra kao
   komercijalni alat obrađivati ESS i GESIS podatke koje je preuzeo student (licence "not-for-profit" i zabrana
   prosljeđivanja trećima); uloga Katedre po GDPR-u (izvršitelj ili zajednički voditelj obrade).
2. **Neslaganja kodera:** rješava li ih uvijek student, ili treći model iznad praga (koliko jedinica), i koliko
   to smije koštati.
3. **Validacijski poduzorak:** zadano 10 posto i najmanje 50 jedinica; je li to obvezno i za seminarske radove.
4. **Mentorova potvrda za kodiranje modelom** kao zasebna potvrda uz postojeću (preporuka: da).
5. **Wayback Save Page Now:** smije li Katedra tražiti nove snimke (URL ide Internet Archiveu) ili samo bilježi
   postojeće.
6. **Popis pet vođa i razdoblje** za mjerilo populizma.
7. **Rok brisanja** korpusa i skupova pod uvjetima brisanja (predaja rada ili fiksni rok).
8. **Studentovi zdravstveni podaci:** potvrda da modul ne prima podatke pacijenata ni kao upload.
9. **WHO GHO OData API** (`ghoapi.azureedge.net/api`): stranica API-ja nema uvjeta; uvjeti data.who.int (CC BY
   4.0) spominju API-je općenito, a uvjeti WHO podatkovnih kompilacija na who.int dopuštaju uporabu "for public
   health purposes" i traže pisano odobrenje za izmjene osim stilskih. Koji uvjeti vrijede (ili pisani upit
   WHO-u) prije retka registra za taj host.
10. **DZS PxWeb API** (`web.dzs.hr/PXWeb/api/v1/`): host nije u registru, uvjeti API-ja nisu provjereni, a upit
    podataka ide metodom POST, koju zajednički klijent ne podržava. Uključenje traži redak registra i zaseban
    paket za dohvat.
9. **D7 izračun i simulacija:** izvršavanje koda samo u pregledniku (WebR ili Pyodide) ili nikako.
10. **Novinski portali:** potvrda pravila iz 6.3 (nikad automatski; studentovi članci samo uz ručno kodiranje).
11. **Cijena:** dodatak 1 do 5 USD po radu (odjeljak 8) ide u Pass ili se naplaćuje iz novčanika.

### 14.1 Odlučeno (vlasnik, 12. 12. 2026.)

- Mentorova potvrda za kodiranje modelom je obvezna, kao zasebna potvrda uz postojeću (točka 4).
- Validacijski poduzorak: 10 posto jedinica, najmanje 50; obvezan za završni i diplomski rad, za seminarski nije (točka 3).
- Neslaganja kodera: treći model rješava neslaganja iznad praga, ostatak rješava student (točka 2).
- Podaci pacijenata nikad, ni kao upload (točka 8).
- Novinski portali: nikad automatski; članke smije priložiti samo student (točka 10).
- Trošak modula ulazi u cijenu Passa, bez zasebne naplate (točka 11).
- Pravna provjera (ESS i GESIS u komercijalnom alatu, uloga po GDPR-u, doseg čl. 18 ZAPSP-a) obavlja se prije lansiranja (točka 1).
- Još otvoreno: točke 5, 6, 7 i 9.

## 15. Izvori (pregledano 12. 12. 2026.)

- Hrvatski sabor, pravna napomena: https://sabor.hr/en/legal-notice
- Hrvatski sabor, e-Doc: https://sabor.hr/en/taxonomy/term/270
- Vlada RH, uvjeti korištenja: https://vlada.gov.hr/terms-of-use/15347
- Otvorena dozvola (stranice DZS-a): https://web.dzs.hr/Hrv/about_us/Legals/Otvorena dozvola.pdf
- DZS podaci: https://podaci.dzs.hr
- data.gov.hr, skup DIP-a (licenca): https://data.gov.hr/ckan/en/dataset/03b9c118-198a-499e-a621-6cd5e58047af/resource/4a91d71e-6be6-43e0-8196-34e8648d5d13
- DIP, konačni rezultati 2024.: https://sabor.hr/sites/default/files/uploads/inline-files/DIP_Konacni_rezultati_parl_izbora_29_4_2024.pdf
- Eurostat, autorska prava: https://ec.europa.eu/eurostat/help/copyright-notice
- Eurostat, API: https://ec.europa.eu/eurostat/web/user-guides/data-browser/api-data-access
- Svjetska banka, uvjeti: https://data.worldbank.org/summary-terms-of-use
- OECD, uvjeti: https://t4.oecd.org/termsandconditions
- WHO, uvjeti skupova: https://data.who.int/redirect-pages/footer/learn-more/terms-and-conditions
- ESS, uvjeti: https://europeansocialsurvey.org/node/58
- GESIS, Eurobarometar pristup: https://gesis.org/en/eurobarometer-data-service/search-data-access
- GESIS, pravila uporabe: https://www.gesis.org/fileadmin/upload/Datenservices/Nutzungsbedingungen/2023-06-30_Usage_regulations.pdf
- EVS, pristup: https://europeanvaluesstudy.eu/surveys/data-access/
- EUR-Lex, ponovna uporaba: https://eur-lex.europa.eu/content/help/data-reuse/reuse-contents-eurlex-details.html
- CURIA, autorska prava: https://curia.europa.eu/site/jcms/d2_5167/en/copyright
- Pravilnik o anonimizaciji sudskih odluka (NN 134/2024): https://narodne-novine.nn.hr/clanci/sluzbeni/2024_11_134_2203.html
- FINA RGFI, uvjeti: https://rgfi.fina.hr/JavnaObjava-web/SudregAction.do
- NLM, autorska prava i preuzimanje: https://www.nlm.nih.gov/databases/download.html
- hrWaC 2.1: https://clarin.si/repository/xmlui/handle/11356/1064
- ZAPSP (NN 111/2021): https://narodne-novine.nn.hr/clanci/sluzbeni/2021_10_111_1941.html
- Zakon o provedbi Opće uredbe (NN 42/2018): https://narodne-novine.nn.hr/clanci/sluzbeni/2018_05_42_805.html
- EDPB, smjernice 01/2026 (savjetovanje): https://www.edpb.europa.eu/system/files/2026-04/edpb_guidelines_202601_scientificresearch_en.pdf
- Meta Content Library, pristup: https://developers.facebook.com/docs/content-library-and-api/get-access
- index.hr, uvjeti: https://www.index.hr/uvjeti-koristenja
- tportal.hr, uvjeti: https://www.tportal.hr/uvjeti-koristenja-tportal
- robots.txt (dohvaćeno 12. 12. 2026.): index.hr, jutarnji.hr, vecernji.hr, 24sata.hr, tportal.hr, n1info.hr,
  hina.hr, hrt.hr, dnevnik.hr, novilist.hr, sabor.hr, vlada.gov.hr
- Paket metode: `katedra-pkg` (commit f01e234): `katedra-lite/references/metodologija.md`, `izracuni.md`,
  `numeric_semantics.md`, `vjestine.md`; `replikacija-pspp/SKILL.md` i `references/nacela.md`;
  `rad-audit/scripts/check_statistika.py`, `check_tablice.py`, `numbers_inventory.py`, `propagacija.py`;
  `rad-docx/references/brojke.md`
