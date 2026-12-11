# Product Constitution — Katedra × Lekta

Katedra i Lekta su dva odvojena proizvoda unutar jednog akademskog workflowa. Svaki engine radi samo ono u čemu je najbolji; zajednički backend služi kontinuitetu korisnika/projekta, ne brisanju produktnih granica.

## Dvije nepregovorljive granice

**Katedra nikada ne proglašava dokument formalno usklađenim.** Uz izričit pristanak smije izdvojiti semantički sadržaj korisničkih materijala za akademski proces. Ne provjerava Word polja i ne certificira marže, citate ni submission compliance. Kad spominje format/citate, to je coaching, ne verifikacija. Tehnički DOCX autoritet ostaje isključivo Lekta.

**Lekta nikada ne piše akademsku argumentaciju ni sadržaj rada.** Lekta deterministički mjeri dokument prema verificiranim pravilima; Katedra vodi proces, razmišljanje, semantičku recenziju i obranu.

## Podjela odgovornosti

| | Katedra | Lekta |
|---|---|---|
| | vodi proces | provjerava rezultat |
| | pomaže planirati | čita stvarni `.docx` |
| | radi s literaturom | uspoređuje dokument s pravilima |
| | AI copilot | deterministic checker |
| | semantički review | tehnički audit |
| | mentor feedback | faculty compliance |
| | priprema obrane | submission preflight |
| | AI usage ledger | AutoFix / re-check verification |

## Signal integritet

Katedra process score/progress i Lekta compliance score ostaju dva odvojena signala. Nikad ih ne spajamo u jedan “spremnost %”.

## Issue lifecycle

Canonical lifecycle:

`OPEN -> USER_CHANGED -> RECHECK_REQUIRED -> VERIFIED_FIXED`

Katedra može evidentirati da je student nešto promijenio. Samo novi Lekta check može potvrditi da je isti stabilni nalaz nestao. Ako se vrati, ponovno je `OPEN`. Legacy finding ID-jevi se ne auto-verificiraju.

## Privatnost

Raw `.docx` ostaje u local-first Lekta workflowu.

Shared backend ne smije spremati:

- raw `.docx`;
- document body text;
- free-form document-derived `detail` / `location`;
- mentor comments;
- source passages.

Smiju se spremati samo strukturirani workflow metapodaci: account/project ID, ruleset/profile reference, score i sanitizirani finding metadata.

Iznimka koju je vlasnik izričito odobrio 2026-09-08 jest privatna privremena
pohrana odabranih materijala, radnog konteksta i AI odgovora za agentički tijek.
Prije slanja potreban je zaseban, izričit korisnički pristanak. Sadržaj se čuva
najviše 72 sata te se briše nakon povlačenja pristanka ili brisanja tijeka.
Iznimka vrijedi samo za privatnu pohranu pod kanonskom Lektinom kontrolom
pristupa i brisanja; ne dopušta tekst rukopisa u `/api/state`, zajedničkim
logovima ni javnom bucketu. Lokalni rukopis ostaje kanonski sadržaj.
Pristanak za pohranu nije odobrenje plana, AI prijedloga ili aktivacije servisa.
Prije aktivacije treba dokazati pristanak, opoziv, istek i fizičko brisanje.

## Akademska pravila

Lekta Academic Core je jedini normative source of truth za **document-compliance
pravila** (font, margine, citatna mehanika, struktura dokumenta — sve što se svodi
na deterministički .docx check). Za tu kategoriju Katedra koristi isključivo
read-only coach projection (`katedra-pack` ili budući versioned export/API) i ne
održava paralelnu fakultetsku rule bazu.

Institucijske **politike/procedure** koje nisu machine-checkable protiv dokumenta
(AI-usage politika, prijava teme, rokovi referade, mentor-odobrenje) nisu "akademska
pravila" u gornjem smislu — to je proces/sadržaj iz Katedrine nadležnosti
(CLAUDE.md: "mentor-feedback workflows; progress, deadlines and defense
preparation"). Katedra smije voditi tu kategoriju kao vlastitu, zasebno sourced i
verzioniranu (`lib/academic-suite/process-facts.ts`), pod istim standardom
dokazivosti kao katedra-pack: svaki unos ima izvor i datum provjere, prazno polje >
nepotvrđena tvrdnja.

## Jedan account i jedan backend

**Existing Lekta Supabase project (`zrrjttizjyfcxmcpgzml`) je canonical Academic Suite backend.**

Katedra nema zaseban Supabase authority niti zasebnu production migration history.

Canonical identiteti:

- `auth.users.id` = account;
- `academic_projects.id` = akademski rad/projekt.

```text
LEKTA SUPABASE
│
├── auth.users
├── academic_projects
│   ├── katedra_project_state
│   └── lekta_checks
│
├── products
├── entitlements
│   └── document_slots
│
└── katedra_wallets / katedra_topups / katedra_usage
```

Database migrations za shared Core i Katedra-owned tablice žive samo u Lekta repou.

## AI sloj — isključivo preko API-ja (odluka vlasnika, 11. 12. 2026.)

Pisanje i sve AI provjere idu kroz dva sloja: deterministički sloj (profil fakulteta, struka,
specifikacija rada, budžeti, provjere) određuje što se piše i u kojim granicama; AI sloj piše tekst
unutar te specifikacije, isključivo preko plaćenih API poziva.

1. **Samo API, nikad potrošačke pretplate.** Katedra koristi isključivo komercijalne API račune
   (Anthropic Console, OpenAI Platform, Google Gemini API na plaćenom tieru). ChatGPT, Claude Pro/Max,
   Gemini aplikacija i slične pretplate vlasnika ili bilo koga drugog nikad se ne koriste za
   generiranje sadržaja za korisnike: njihovi uvjeti dopuštaju samo osobnu upotrebu i zabranjuju
   automatizirani pristup, dijeljenje računa i preprodaju.
2. **Dopušteni dobavljači:** Anthropic (Claude), OpenAI, Google (Gemini). Drugi dobavljači ne.
3. **Model bira server**, po ulozi zadatka (pisanje, provjere, neovisni završni pregled), iz registra
   modela s cijenama; klijent nikad ne bira model. Promjena modela je promjena postavke
   (`KATEDRA_MODEL_*`), ne koda; novi model ulazi tek nakon probe na testnom radu.
4. **Ključevi** (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`) žive samo u tajnama
   hostinga (Netlify), nikad u kodu, repozitoriju, logovima ili razgovoru.
5. **Upute i doktrina** (promptovi, slojevi fakulteta) žive samo na serveru; preglednik šalje zadatak,
   ne prompt. Tekst koji korisnik priloži ulazi u prompt ograđen kao podatak, ne kao uputa.
6. **Trošak:** naplata se računa po stvarnom modelu i stvarnoj potrošnji tokena; cilj je najbolji
   rezultat uz najmanji trošak (skupi model za pisanje, jeftini za provjere, priručna memorija gdje može).

## Smjer proizvoda (odluka vlasnika, 11. 12. 2026.)

Katedra služi dvije svrhe, i svaka ima svoja pravila.

1. **Demonstracija za fakultete.** Katedra pokazuje koliko lako nastaje cjelovit rad usklađen s
   pravilima fakulteta i sa stvarnim, provjerenim izvorima. Cilj demonstracije je uvjeriti fakultet da
   se isplati kupiti Ductura, vlasnikov proizvod za fakultete. Demonstraciju vodi prezenter, ne student.
2. **Za studente samo transparentan asistent.** Student dobiva pomoć koja je vidljiva i provjerljiva:
   izjava o korištenju AI alata, uvid mentora, studentove izmjene i studentovo odobrenje svakog teksta,
   uz poštivanje pravila njegova fakulteta. Katedra se ne reklamira kao usluga pisanja radova umjesto
   studenta.

Posljedice:

- Javni marketing prema studentima nikad ne obećava neprepoznatljivo korištenje (na primjer "prolazi
  provjeru AI sadržaja") ni "napiši umjesto mene da predam". Obećava transparentnu pomoć, vidljive
  izvore i rad koji student razumije i brani.
- Izjava o korištenju AI alata i uvid mentora u način nastanka rada ostaju uključeni za studente. Ne
  postoji postavka ni način rada za studente koji ih isključuje.
- Demo način rada namijenjen je isključivo prezentacijama za fakultete. To je stranica `/demo`, koja
  se uključuje samo postavkom poslužitelja `KATEDRA_DEMO_MODE=true` i samo za potvrđene e-mail
  adrese prezentatora iz `KATEDRA_DEMO_ACCOUNTS`; zadano je isključena i tada vraća 404. Nije put
  prema studentskom proizvodu i ne mijenja ništa u pravilima iz točke 2.
- Demonstracija ne daje nikakvu posebnu ovlast: projekt nastaje postojećim putem (`/api/state`) na
  računu prezentatora, s nazivom koji počinje s "DEMO", a pisanje se naplaćuje normalno, s Passa
  projekta ili iz novčanika računa.
- Sve što se o Ducturi kaže u demonstraciji piše vlasnik, u jednoj datoteci (`app/demo/ductura-tekst.ts`);
  dok je ne popuni, panel pokazuje vidljivu oznaku TODO. Katedra ne iznosi tvrdnje o Ducturi koje
  vlasnik nije potvrdio.

## Commerce

Academic Suite **ne stvara drugi entitlement sustav**.

Existing Lekta authority ostaje:

`products -> entitlements -> document_slots`

Foundation ga proširuje s vezom na `academic_projects.id`, tako da postojeći Lekta Pass/slot može biti vezan uz isti projekt koji Katedra koristi.

Katedra wallet je zaseban AI compute-cost accounting i nije access-right authority.

## Katedra persistence compatibility

Foundation v0.1 privremeno zadržava `katedra_projects` jer postojeći `/api/state` očekuje taj shape. DB trigger u Lekta Supabaseu zrcali ga u `academic_projects + katedra_project_state`.

To je migracijski most, ne trajni shared model. Nakon observation windowa `/api/state` se prebacuje direktno na Shared Core, a compatibility tablica se umirovljuje kroz Lekta migration history.

## Cross-domain SSO

Jedan Supabase Auth znači isti account, ali ne automatski isti browser cookie na `katedra.hr` i `lekta.hr`. Seamless SSO/session exchange dolazi kasnije i ne mijenja identity decision.

## Database authority rule

Ako Katedri treba nova tablica/kolona/RLS funkcija:

1. promjena se dizajnira cross-product;
2. production DDL ide u Lekta `supabase/migrations/`;
3. Katedra repo ažurira contracts/runtime consumer code;
4. Katedra ne uvodi competing migration copy.

## Brand

Katedra: *“Od teme do obrane.”*

Lekta: *“Provjeri prije predaje.”*

Obje ostaju zasebni proizvodi; shared backend je infrastruktura, ne treći javni brand.
