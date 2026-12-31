# Staging bez AI ključeva

Odluka vlasnika 2026-12-11: prije bilo kojeg plaćenog AI API-ja cijela aplikacija
mora raditi od početka do kraja na stagingu, bez ijednog AI ključa.

**Pravilo: API ključevi tek nakon zelenog staginga.** Pravi AI provider
(Anthropic, OpenAI, Google) uključuje se tek kad `scripts/staging/provjera.mjs`
na stagingu završi s `ZELENO`, i to zasebnom odlukom o izdanju.

## Kako staging radi

- **Deploy:** Netlify branch deploy grane `staging` na
  `https://staging--katedra.netlify.app`. Produkcija (`master`,
  `https://katedra.netlify.app`) se ne mijenja.
- **Baza:** staging Supabase projekt `bnyemcnsphlitjradrst`. Produkcijski
  projekt `zrrjttizjyfcxmcpgzml` se na stagingu nikad ne koristi.
- **Javne vrijednosti** su u `netlify.toml` pod `[context.staging.environment]`:
  `KATEDRA_ENV=staging`, `KATEDRA_AI_SIMULATION=true`, staging
  `NEXT_PUBLIC_SUPABASE_URL` i `NEXT_PUBLIC_APP_URL`. Netlify te vrijednosti daje
  samo buildu, ne funkcijama, pa ih `next.config.mjs` u buildu upisuje u server
  kod (`KATEDRA_BUILD_CONTEXT`, `KATEDRA_BUILD_ENV`,
  `KATEDRA_BUILD_AI_SIMULATION`); `NEXT_PUBLIC_*` Next.js ionako upisuje u buildu.
  Vrijednosti iz `netlify.toml` imaju prednost pred onima iz Netlify sučelja.
- **Simulirani AI ("simulacija"):** `lib/server/ai/simulation.ts` odlučuje,
  `lib/server/ai/simulated-provider.ts` odgovara. Model router i dalje bira
  stvarne modele iz registra (cijena, rezervacija i naplata rade kao inače), a
  umjesto mreže odgovara lažni provider u formatu Anthropica, OpenAI-ja ili
  Googlea, sa streamom, potrošnjom tokena i završnim događajem. Odgovori su
  deterministički i prepoznaju zadatak: plan (PLAN:JSON po specifikaciji rada),
  nacrti poglavlja tražene duljine koji citiraju samo dane izvore (autor i godina,
  id odlomka), sažetak i Summary, provjera citata (CITATI:JSON), završni pregled
  (PREGLED:JSON), izjava o AI-ju i proširenje upita za izvore. Svaki tekst rada
  počinje vidljivom oznakom `[SIMULACIJA: tekst nije napisao AI]`, a `/api/chat`
  šalje zaglavlje `x-katedra-ai-simulation: active`.
- **Kašnjenje** simuliranog toka: `KATEDRA_AI_SIMULATION_LATENCY_MS` (zadano 15 ms
  po okviru, najviše 2000).

### Zaštite (zatvoreno na kvar)

Simulacija je aktivna samo kad vrijedi sve: `KATEDRA_AI_SIMULATION=true`,
izričit `KATEDRA_ENV=staging`, Netlify kontekst nije `production` i svaki
postavljeni Supabase URL je ne-produkcijski Supabase projekt. Zatražena simulacija koja to ne zadovoljava se
**odbija**: model router vraća prazan lanac, `/api/chat` i agent worker vraćaju
503 s jasnom porukom (`code: ai_simulation_refused`), agentni tijek se ne nudi
(run ne nastaje), a mrežni sloj ne zove nijednog providera, ni pravog. Na stagingu simulacija ima prednost i pred
pravim ključevima, pa slučajno postavljen ključ ne troši novac. Vanjski gatewayi
(istraživanje, neovisni verifikator) se u simulaciji ne zovu.

## Što vlasnik postavlja jednom

### 1. Netlify: branch deploy

Site configuration > Build & deploy > Continuous deployment > Branches and deploy
contexts > Branch deploys: "Let me add individual branches" i dodaj `staging`.
Zatim napravi granu iz trenutnog mastera:

```bash
git push origin origin/master:refs/heads/staging
```

Staging se osvježava pushanjem mastera u granu `staging` (fast-forward). Na
grani `staging` se ne razvija.

### 2. Netlify: varijable s vrijednošću za granu `staging`

Site configuration > Environment variables. Za svaku varijablu ispod odaberi
"Different value for each deploy context", pa "Add branch value" za granu
`staging`, s opsegom **Builds i Functions**. Tajne označi kao "Contains secret
values". Nijedna od ovih vrijednosti ne ide u Git.

Tajne (staging ili Stripe test vrijednosti, nikad produkcijske):

| Varijabla | Vrijednost |
|---|---|
| `SUPABASE_SERVICE_ROLE_KEY` | service role ili secret ključ staging projekta `bnyemcnsphlitjradrst` |
| `STRIPE_SECRET_KEY` | Stripe **test** ključ (`sk_test_...`) |
| `STRIPE_WEBHOOK_SECRET` | `whsec_...` test webhook endpointa iz koraka 4 |
| `KATEDRA_AGENT_WORKER_TOKEN` | novi dugi slučajni niz, samo za staging (ako se testira server autopilot) |
| `KATEDRA_AGENT_WORKER_CRON_SECRET` | novi dugi slučajni niz, samo za staging (ako se testira server autopilot) |
| `RESEND_API_KEY` | samo ako se na stagingu testiraju e-mailovi; inače ne postavljati |

Javne vrijednosti koje moraju biti u sučelju jer ih funkcije čitaju tek pri
izvođenju (netlify.toml do funkcija ne dolazi):

| Varijabla | Vrijednost |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | `https://bnyemcnsphlitjradrst.supabase.co` (zaštita simulacije čita i vrijednost pri izvođenju; ako funkcije vide produkcijski URL, simulacija se odbija) |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | publishable ključ staging projekta (`sb_publishable_...`, Supabase > Project Settings > API Keys) |
| `KATEDRA_ENV` | `staging` |
| `KATEDRA_AI_SIMULATION` | `true` |
| `KATEDRA_BILLING_RPC_CONTRACT` | `v2` |
| `KATEDRA_RATE_LIMIT_STORE` | `supabase` |
| `KATEDRA_PROJECT_LOCKS_ENABLED` | `true` |
| `KATEDRA_SELLABLE_PASSES` | `seminarski` (ili popis Passova koji se testiraju) |

Neobavezno: `NEXT_PUBLIC_LEKTA_URL` (opseg Builds) s adresom staging Lekte, ako
postoji. Poveznice iz Katedre u Lektu (predaja projekta, tehnička provjera) tada
vode na nju; bez te varijable ili uz neispravnu vrijednost vode na produkcijsku
Lektu `https://lektahr.netlify.app`. Prihvaća se samo `https://` adresa (ili
`http://localhost`), a koristi se samo njezino ishodište.

Za server autopilot dodatno (inače studio piše iz preglednika kroz `/api/chat`,
što simulacija također pokriva): `KATEDRA_AGENT_RUNS_ENABLED=true`,
`KATEDRA_MATERIALS_ENABLED=true`, `KATEDRA_MATERIAL_DELETE_RPC_CONTRACT=v1`,
`KATEDRA_SERVER_AUTOPILOT=true`, `KATEDRA_AGENT_MODEL=claude-opus-5-6`,
`KATEDRA_WORKER_APP_URL=https://staging--katedra.netlify.app` i Lekta Edge
Function prema [AGENTIC_STAGING_DEPLOY.md](./AGENTIC_STAGING_DEPLOY.md).

`KATEDRA_WHOLE_PAPER=true` uz to uključuje pisanje cijelog rada u jednom razgovoru. Traži stvaran `ANTHROPIC_API_KEY` i ne
radi u simulaciji. Ne uključuj ga dok vlasnik ne odluči o proračunu Passa i pravilima fakulteta
([ugovor](../architecture/AGENTIC_RUN_CONTRACT.md)).

Provjeri i suprotan smjer: produkcijski `STRIPE_SECRET_KEY` i AI ključevi
(`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`) neka imaju vrijednost
samo za kontekst Production, ne "All deploy contexts". Simulacija bi AI ključeve
ionako ignorirala, ali živi Stripe ključ na stagingu stvara prave naplate
(provjera tada javlja `STRIPE ŽIVI KLJUČ NA STAGINGU`).

### 3. Supabase staging

- Authentication > URL Configuration: dodaj
  `https://staging--katedra.netlify.app/**` u Redirect URLs.
- Lekta migracije i RPC-ovi naplate moraju biti na staging projektu (deploy iz
  Lekta repozitorija, `supabase db push` prema `bnyemcnsphlitjradrst`; nikad iz
  Katedre).
- Napravi testni račun (e-mail i lozinka) samo za staging.

### 4. Stripe test

U Stripe test načinu dodaj webhook endpoint
`https://staging--katedra.netlify.app/api/webhook` s događajima
`checkout.session.completed`, `checkout.session.async_payment_succeeded`, `charge.refunded`,
`charge.dispute.created`, `charge.dispute.funds_withdrawn`, `charge.dispute.closed` i `refund.failed`; njegov signing secret ide u `STRIPE_WEBHOOK_SECRET`.
Aplikacija ne koristi Stripe publishable ključ (checkout se otvara s poslužitelja),
pa ga ne treba postaviti.

### 5. Raspored povrata

Povrat dvostruke uplate dovršava `POST /api/internal/refund-reconciliation`. Rutu ništa ne zakazuje: nema je u
`netlify.toml`, GitHub Actionsu ni Lektinu repozitoriju (provjereno 2026-12-24). Bez rasporeda povrat koji ne uspije
odmah ostaje otvoren, a brisanje tog računa stoji na `billing_unreconciled`. Vrijedi i za produkciju, prije prodaje.

- Zakaži poziv svakih 5 minuta (npr. Supabase Cron, vrsta "HTTP request"), metoda `POST`, bez tijela, zaglavlje
  `x-katedra-agent-worker-token` s vrijednošću `KATEDRA_AGENT_WORKER_TOKEN` tog okruženja, najdulji dopušteni timeout.
  Token treba i kad server autopilot nije uključen; ne upisuj ga u Git.
- Potreban je i `KATEDRA_PROJECT_LOCKS_ENABLED=true` te migracija Lekta `0221`.
- Ispravan odgovor je `200` s `checked`, `succeeded`, `pending` i `deferred`. `401` je krivi token, `503` nedostaje
  zastavica, baza ili Stripe.
- Povrat koji ostane `failed` ili `canceled` ruta nikad ne ponavlja sama. Napravi novi povrat punog iznosa u Stripeu;
  ruta ga sama nađe i zapiše u sljedeća dva poziva.

### Preflight

`npm run preflight:production` i `npm run preflight:agentic` simulaciju
prihvaćaju umjesto AI ključa (`ANTHROPIC_API_KEY`; za agentni tijek i
`KATEDRA_VERIFIER_*`, jer ih worker u simulaciji ne zove) samo pod istim
uvjetima pod kojima je aplikacija aktivira (`lib/server/ai/simulation-policy.mjs`).
Zatražena a odbijena simulacija ruši preflight (`invalid: KATEDRA_AI_SIMULATION`).

## Pokretanje provjere

Na računalu s klonom repozitorija i instaliranim ovisnostima:

```bash
KATEDRA_STAGING_EMAIL=testni@primjer.hr KATEDRA_STAGING_PASSWORD='...' \
  node scripts/staging/provjera.mjs --url=https://staging--katedra.netlify.app --plati-testno
```

Lozinka se zadaje samo kroz okolinu, nikad kao argument. Provjera koristi
sistemski Chrome ako postoji, inače Playwrightov Chromium. Odbija produkcijsku
adresu i adresu bez "staging" u imenu hosta (osim `localhost`).

Koraci, svaki s `PASS`, `FAIL` ili `SKIP`:

1. zdravlje (stranice 200, API bez prijave 401),
2. prijava testnim računom,
3. novi seminarski projekt kroz onboarding (spremljen na račun),
4. otkrivanje izvora (registri, bez AI-ja),
5. Pass checkout: sesija mora biti Stripe `cs_test_`; `cs_live_` je odmah `FAIL`,
6. aktivacija Passa testnom karticom 4242 (samo uz `--plati-testno`; bez Passa
   AI koraci vraćaju 402),
7. autopilot kroz `/api/chat` sa simulacijom: plan, poglavlja (zadano 2,
   `--poglavlja=0` za sva), provjera citata uz svako poglavlje, sažetak, završni
   pregled i izjava o AI-ju; svaki odgovor mora nositi zaglavlje simulacije i
   završni događaj, a nacrti smiju citirati samo izvore iz rada,
8. Word izvoz i struktura DOCX-a (dijelovi paketa i upisani tekst),
9. poveznica za predaju u Lekti nosi ID projekta,
10. brisanje testnog projekta.

Izlazni kod je 0 samo za `ZELENO` (nijedan `FAIL`).

## Poznati nedostaci koje provjera pokazuje

- **Brisanje projekta:** Katedra nema API za brisanje samog projekta, samo za
  kopiju rukopisa u oblaku (`DELETE /api/manuscripts/<projekt>`). Korak 10 zato
  ostaje `FAIL` dok se ne odluči gdje brisanje projekta živi.
- **Lekta poveznica** vodi na produkcijsku Lektu (`lektahr.netlify.app`) i sa
  staginga, osim ako je postavljen `NEXT_PUBLIC_LEKTA_URL` (vidi korak 2).
- **Duga poglavlja:** jedan poziv provjere citata prima najviše 60.000 znakova
  ulaza (od 2026-12-12; prije 20.000). Poglavlje do 46.500 znakova ide jednim
  pozivom, dulje studio i autopilot dijele na dijelove do 36.000 znakova
  (`lib/manuscript/citation-chunks.ts`); "Poglavlje je predugo za jednu
  provjeru citata" vraća samo poziv koji zaobiđe dijeljenje.
- **Agentni tijek izvan autopilota** u simulaciji staje na neovisnoj provjeri
  odlomaka, jer se verifikator gateway ne simulira.

## Nakon zelenog staginga

Tek tada, zasebnom odlukom: AI ključevi u produkciju (kontekst Production),
`KATEDRA_AI_SIMULATION` nikad u produkciji (produkcija bi je ionako odbila i
isključila AI).
