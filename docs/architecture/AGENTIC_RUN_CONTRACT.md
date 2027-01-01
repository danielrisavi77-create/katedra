# Agenticni run contract — Lekta handoff

Katedra koristi postojeći Lekta Supabase kao canonical backend. Ovaj dokument je ugovor za koordinirani Lekta migration/RPC posao; Katedra ga ne primjenjuje sama.

## Required tables

`katedra_project_locks` mora imati jedinstveni zaključani zapis po `project_id`, uz `user_id`, `topic`, `work_type`, `product_key`, `payment_id`, `locked_at` i `status`. `payment_id` mora biti idempotentan.

`agent_runs` mora sadržavati `run_id`, `user_id`, `project_id`, `mode`, `source_policy`, `status`, `created_at` i `updated_at`.

`agent_steps` mora sadržavati `step_id`, `run_id`, `project_id`, `agent`, `verifier`, `section_id`, `step_order`, `attempt`, `status`, `last_verification`, `lease_owner`, `lease_expires_at`, `created_at` i `updated_at`.

Worker rezultat nije canonical rukopis niti nova tablica u Katedri. Worker ga sprema kao privatni temporary payload s `material_id` prefiksom `agent-result:`, a u `last_verification` zapisuje samo `resultPayloadId`. GET run endpoint učitava payload samo nakon provjere vlasništva runa i projekta te ga vraća `/pisi` za pregled. Prihvat rezultata uvijek radi lokalni snapshot i stale-check prije mergea u rukopis.

## Required invariants

- RLS ograničava sve redove na vlasnika projekta.
- Jedan `project_id` može imati samo jedan aktivni lock.
- Jedan `payment_id` ne može zaključati više projekata.
- Claim koraka je atomican i lease istječe bez ručnog čišćenja.
- Korak se ne može označiti `verified` bez prethodnog pripadajućeg agenta i verifikatora.
- `attempt` je ograničen na 1–3.
- `blocked` i `completed` runovi ne mogu se ponovno pokrenuti bez novog runa.
- Novi run prvo ima status `initializing`; worker ga ne smije claimati dok
  `run-context` manifest nije registriran i dok Katedra ne pozove
  `activate_agent_run`.
- Run context se ne smije mijenjati dok je run u statusu `running`; promjena
  je dopuštena samo tijekom inicijalizacije ili pauzirane/blokirane intervencije.
- Temporary payload ima default TTL 72 sata i apsolutni TTL 7 dana.

Neovisni verifier prolaza vraća strukturirani rezultat s `claims`, `provider`,
`model`, `usage` kada ga gateway može dokazati i ishodom
`verified`/`needs_review`/`blocked`. Katedra za taj poziv stvara zaseban
`requestId` s nastavkom `:passage` i u operativni ledger zapisuje samo
identitet zahtjeva, providera, model, pokušaj, trajanje, tokene, broj citata i
ishod. Rukopis, prompt, odgovor providera i citati ne ulaze u log. Ako gateway
ne vrati usage, događaj dobiva `verifier_usage_missing`; takav zapis nije dokaz
da je verifier billing poravnat. Passage poziv zato koristi isti atomic
reservation/consume/release lifecycle kao agent, a nedostajući usage ili
nepoznat consume ishod prelazi u `pending_reconciliation` i ne može dovršiti
korak kao verificiran.

## Verified artifact dependencies

Sekvencijalni redoslijed sam po sebi nije dovoljan dokaz agent-to-agent
suradnje. Katedrin worker zato u prompt sljedećeg koraka uključuje samo
verificirane artefakte iz istog projekta i runa koji pripadaju eksplicitnoj
upstream matrici:

- `sources` dobiva `intake`;
- `structure` dobiva `intake` i `sources`;
- `planning` dobiva `sources` i `structure`;
- `writing` dobiva `sources`, `structure` i `planning`;
- `citation` dobiva `sources`, `planning` i `writing`;
- `review` dobiva prethodne sadržajne i citation artefakte;
- `export` dobiva `writing`, `citation` i `review`.

Rezultati sa statusom `needs_revision`, `blocked` ili `failed`, budući koraci,
drugi projekt ili drugi run nikada ne ulaze u kontekst. Provider dobiva samo
ograničeni artefact projection; billing, promptovi i sirovi rukopis ostaju izvan
te projekcije.

## Required functions

Implementirati atomic `lock_paid_project`, `create_agent_run`, `claim_agent_step`, `complete_agent_step`, `attach_agent_payloads_to_run`, `replace_agent_payloads_for_run` i idempotent cleanup funkciju u Lekta migration historyju. Katedra ih može uključiti tek nakon staging provjere i postavljanja `KATEDRA_PROJECT_LOCKS_ENABLED=true` i `KATEDRA_AGENT_RUNS_ENABLED=true`.

Katedra poziva RPC-e ovim parametrima:

- `cleanup_stale_initializing_agent_run(p_user_id, p_project_id)` — owner-scoped recovery cancels only an `initializing` run older than ten minutes before a replacement run is created.

- `activate_agent_run(p_user_id, p_run_id)` — prelazi samo pripremljeni run iz `initializing` u worker-eligible `pending` nakon provjere konteksta, locka i entitlementa.

- `lock_paid_project(p_user_id, p_project_id, p_topic, p_work_type, p_product_key, p_payment_id, p_locked_at)` — mora biti idempotentan po `payment_id` i `project_id`.
- `create_agent_run(p_user_id, p_project_id, p_mode, p_source_policy, p_section_ids?)` — atomically stvara run i početne sekvencijalne korake; `p_section_ids` je opcionalan jer se rukopis canonicalno čuva lokalno.
- `claim_agent_step(p_run_id, p_worker_id)` — vraća samo jedan korak s aktivnim leaseom ili `null`.
- `complete_agent_step(p_run_id, p_step_id, p_status, p_attempt, p_provider, p_usage, p_verification, p_requeue)` — jedini način promjene rezultata koraka; `p_requeue=true` vraća neuspjeli pokušaj u red do maksimalno tri pokušaja.
- `cleanup_expired_agent_payloads(p_now)` — idempotentno uklanja samo temporary payload manifeste kojima je istekao TTL.
- `attach_agent_payloads_to_run(p_user_id, p_project_id, p_run_id, p_material_ids)` — veže samo žive, još nedodijeljene materijale vlasnika uz aktivni run.
- `replace_agent_payloads_for_run(p_user_id, p_project_id, p_run_id, p_material_ids)` — atomski odvaja prethodno odabrane ulazne materijale i veže novu cjelinu; ne dira run-context ni generirane rezultate.

Katedrin adapteri u `lib/academic-suite/project-lock.ts` i `lib/agents/backend-contract.ts` namjerno fail-closed ako RPC nije dostupan. Nema direktnog production fallback upisa u lock/run/step tablice.

## Worker lifecycle

`/api/internal/agent-worker` je privatni Katedra worker endpoint. Prihvaća samo
dedicirani `KATEDRA_AGENT_WORKER_TOKEN`, atomarno claim-a jedan korak, učitava
privatni rukopis/materijale, izvršava provider kroz billing reservation i
poziva completion RPC. Jedan poziv obrađuje najviše jedan korak.

Lekta Edge funkcija `katedra-agent-worker` periodično dohvaća samo `pending` i
`running` runove te ih dispatch-a na taj endpoint. Ona koristi zasebni
`KATEDRA_AGENT_WORKER_CRON_SECRET`; service-role ključ se ne šalje Katedra
endpointu. Ako callback ne uspije, funkcija vraća 502 kako bi cron ponovio
poziv, dok lease/claim zaštita sprječava dvostruku obradu istog koraka.

Staging scheduler pokreće funkciju jednom u minuti. Operativni deploy order,
secret ownership, rollback i provjere `cron.job_run_details` definirani su u
[Agent worker staging runbooku](../release/AGENT_WORKER_RUNBOOK.md). Lokalni
endpoint bez aktivnog canonical ugovora ostaje na kontroliranom 503.

## Autopilot na serveru (val 8)

Autopilot studija može pisati na serveru kroz isti agent run, bez nove sheme. Uključuje ga
`KATEDRA_SERVER_AUTOPILOT=true` uz cijeli agentni tijek (`isServerAutopilotAvailable`); zadano je
isključen i studio piše iz preglednika kao i dosad.

- Plan nastaje i primjenjuje se u studiju (student ga vidi i može promijeniti). `POST /api/agent-runs`
  s poljem `autopilot: { plan }` prima samo `mode=autonomous`, `uploaded_only`, bez materijala i s
  praznim `sectionIds`. Sekcije za pisanje (prazna poglavlja, zaključak, zatim sažetak) i reviziju
  plana računa server (`lib/agents/autopilot-run.ts`) i sprema ih u zamrznuti run-context kao
  `autopilot` uz rukopis. Pokretanje s tim planom je studentova potvrda plana; worker provjerava
  da plan i rukopis iz konteksta odgovaraju reviziji, a promjena konteksta za takav run se odbija.
- U bazi se run bilježi kao `autonomous` samo za Passove s mogućnošću `autonomous_run`; seminarski je
  nema pa se bilježi kao `accelerated` (`autopilotRunMode`), jer bi ga Lektin okidač inače odbio.
- Mogućnost Passa je `full_generation` (kao `chapter_draft` u `/api/chat`), a pravilo fakulteta i
  mentorova potvrda provjeravaju se pri pokretanju (isti 403 kao chat) i prije svakog novog poziva
  modela. Blokada zaključuje korak kao `blocked` s kodom `academic_policy_block`, bez poziva
  providera i bez naplate; nečitljiva pravila vraćaju korak u red, nikad dopuštenje.
- Provjera pravila ide tek nakon kanonskog claima ključa koraka (`run:step:attempt`), kroz
  `authorizeStart` (`lib/agents/provider-execution-recovery.server.ts`). Odgovor koji je pod tim
  ključem već nastao vraća se bez nje: nečitljivo pravilo inače bi povećalo pokušaj (novi ključ,
  novo pisanje i druga naplata istog poglavlja), a blokada bi odbacila već plaćeni tekst. Takav
  odgovor uz pravilo koje sada blokira isporučuje se s oznakom `policyNotice`
  (`produced_before_policy_block`, poruka za studenta) u rezultatu koraka; sljedeći korak koji
  zove model blokira se kao i inače. Kad stanje claima nije poznato (greška RPC-a), korak ostaje
  na istom pokušaju do isteka leasea (`reconciliation_pending`), nikad novi pokušaj. Povećanje
  pokušaja kod nečitljivog pravila ostaje samo kad pod ključem ništa nije pokrenuto, pa nema troška.
  Studio oznaku prikazuje uz poglavlje, sažetak i izjavu (`lib/manuscript/server-autopilot.ts`,
  `LiveChapter.policyNotice`), i nakon studentove izmjene teksta.
- Obični agent run (`lib/agents/provider-worker.ts`) slijedi isto pravilo: upute modelu ne ovise o
  trenutnom stanju pravila (inače bi promjena pravila između pokušaja i oporavka promijenila otisak
  ulaza, claim bi javio sukob identiteta i korak bi zauvijek ostao u rekoncilijaciji uz plaćen,
  neisporučen odgovor). Koraci `writing` i `export` pravilo čitaju kroz `authorizeStart`: blokada
  je `academic_policy_block` s pravilom za mentorov dijalog (kao 403 u `/api/chat`), nečitljivo
  pravilo novi pokušaj; oporavljen odgovor pod blokadom nosi `policyNotice`.
- Raspored koraka ostaje Lektin: `intake`, `sources`, `structure`, `planning` i `citation` su
  deterministički (provider `katedra-autopilot`, bez naplate; worker ih verificira bez potrošnje samo
  kad ih je proizveo izvršitelj autopilota), `writing` po sekciji je `chapter_draft`, `summary` ili
  `summary_en`, `review` je `final_review` (neovisni recenzent iz model routera), `export` je
  `ai_statement`. Upute modelu sastavlja `lib/server/writing-engine` uz istu granicu proizvoda kao
  `/api/chat`; izlaz je čisti tekst, granica izlaza po koraku je ista u rezervaciji i pozivu.
- Naplata i oporavak su isti kao za svaki agent korak: `requestId` je `run:step:attempt`, a ulaz
  koraka je deterministički iz zamrznutog konteksta i verificiranih rezultata, pa se nakon pada
  vraća izvorni odgovor bez novog poziva i bez druge naplate.
- Otisak ulaza računa kod koji je objavljen, ne zamrznuti kontekst: promjena stroja uputa ili granica (npr. #127:
  granica ulaza 60.000 znakova, doktrina, `MAX_SIZED_OUTPUT_TOKENS`, `AUTOPILOT_OUTPUT_CAPS.citation_check`,
  `CITATION_CHUNK_CHARS`) mijenja otisak koraka i broj dijelova provjere citata, a time i ključeve dijelova. Korak
  pokrenut prije takve objave i oporavljen poslije nje javlja sukob identiteta i ostaje u rekoncilijaciji. Prije
  objave takve promjene uz uključen `KATEDRA_SERVER_AUTOPILOT` runove u tijeku treba dovršiti ili otkazati.
- **Cijeli rad u jednom razgovoru (`pipelineVersion: 3`).** Uključuje ga `KATEDRA_WHOLE_PAPER=true` uz server autopilot i
  Anthropic ključ (`lib/server/writing-agent/availability.ts`); zadano je isključen. Server verziju bira pri pokretanju i
  zamrzava je u kontekst zajedno s `startedAt`. Run koji preskače sekcije, već ima tekst poglavlja ili nosi vlastite podatke
  studenta ostaje na verziji 2.
  - Rad nastaje u prvom koraku `writing` (`lib/agents/whole-paper.ts`); ostali koraci poglavlja preuzimaju svoj tekst iz
    `wholePaper` tog rezultata bez modela i bez naplate, a `review` iz njega slaže nalaze. Sažetak i izjava ostaju koraci modela.
  - Razgovor je podijeljen na odsječke. Svaki ima svoj ključ (`run:step:attempt:rad:n`), rezervaciju, naplatu i spremljen
    odgovor. Lease koji ne stigne do kraja vraća korak u red na istom pokušaju, a sljedeći nastavlja od zadnjeg odsječka.
  - Otisak odsječka je samo njegova oznaka jer razgovor ovisi o odgovorima modela. Odsječak koji je počeo, a nema odgovora,
    piše se ponovno pod zamjenskim ključem (`:r1`, `:r2`) i nije naplaćen. Zabilježen odgovor bez
    potvrđene pohrane od svojeg pokretanja dobiva 20 min da se potvrdi. Nakon toga se trajno odbacuje (`recoverRecorded`), pa
    svaki lease dolazi do iste zamjene i naplaćuje se samo ona. Prolazan kvar naplate čeka; pisanje zaustavlja samo
    `insufficient_balance`.
  - Pravila fakulteta i zastavica čitaju se prije svakog novog odsječka. Prekid nakon prvog predanog dijela isporučuje ono što
    postoji (`status: 'incomplete'`), a prije njega blokira korak uz zapisanu potrošnju.
  - Izvori koje je pisac našao u rezultatu su neprovjereni i bez presude o relevantnosti. Tvrdnja „provjereno” znači samo da je
    pisac tekst usporedio s izvorima; tehničku provjeru dokumenta i dalje radi isključivo Lekta.
  - Nečitljiv popis provjere znači `status: 'unchecked'`. Rad čiji zapis nije ispravan ne pohranjuje se kao uspjeh, a rad s više
    od 150 vlastitih izvora ostaje na verziji 2.
  - Otvoreno prije uključivanja: gašenje i ponovno paljenje zastavice usred runa i promjena modela usred runa nisu pokriveni
    (plaćeni odsječci tada ne nastavljaju razgovor).
  - Studio literaturu rada upisuje u rukopis jednom po runu (`withPaperSources`): novo djelo dolazi bez presude i čeka probir
    u Literaturi, a ispravak postojećeg mijenja samo bibliografske podatke. Citati se uspoređuju s literaturom rada, otvorena
    mjesta stoje u završnom pregledu, a nedovršena provjera piše uz poglavlje.
  - Objava koja mijenja upute ili alate pisca usred runa može prekinuti razgovor: prije nje dovrši ili otkaži runove u tijeku.
  - Trošak u probama bio je veći od sadašnjih proračuna Passa (Lekta, `katedra_pass_budgets`). Prije uključivanja treba odluka
    vlasnika o proračunu i o pravilu fakulteta za završne i diplomske radove.
- Rezultat koraka je privatni privremeni payload kao i drugi agent rezultati. Studio ga čita
  (`GET /api/agent-runs/[runId]`) i nudi kao prijedlog; sekcija koja u rukopisu već ima tekst ne
  nudi se ponovno. Zaustavljanje je `cancel`, pauza i nastavak koriste postojeće rute.
- Zastavica je i prekidač: kad `KATEDRA_SERVER_AUTOPILOT` nije `true`, worker korak autopilot runa
  zaključuje kao `blocked` (`provider_capability_unavailable`) bez poziva providera i bez naplate.
  Prekidač se kao i pravilo provjerava tek nakon kanonskog claima (`authorizeStart`): odgovor koji
  je ovaj pokušaj već platio isporučuje se, a nova provjera citata se ne pokreće (vidljiv razlog).
- Zamjena konteksta (`POST /api/agent-runs/[runId]/context`) vrstu runa čita iz zamrznutog konteksta,
  a kad on nije čitljiv iz providera koraka `intake` (`lib/agents/autopilot-flow.ts`). Autopilot
  dobiva 409, a neodređena vrsta 503: zamjena bi autopilot (provjeren samo za `full_generation`)
  pretvorila u običan autonomni run bez provjere mogućnosti `autonomous_run`.
- Studio se na preglednik vraća samo kad je sigurno da run nije aktivan (4xx ili
  `server_autopilot_unavailable`). Izgubljen odgovor ili 5xx prvo provjerava aktivni run projekta
  (`GET /api/agent-runs/[runId]?flow=1` vraća vrstu runa iz zamrznutog konteksta); ako ni to ne
  odlučuje, studio ne piše ni na jednom mjestu. Aktivirani autopilot run vraća `runId` i kad čitanje
  njegova stanja ne uspije. Run koji se dovrši nakon studentova zaustavljanja odmah se otkazuje.
- AI provjera citata (`citation_check`, uloga `checks`) ide uz svako isporuceno poglavlje, u istom
  koraku pisanja, kao drugo naplaceno izvodenje s vlastitim kljucem `run:step:attempt:citati`.
  Lektina naplata (`agent_provider_executions`, Katedra migracija 0114) jedinstvena je po
  `request_id`, ne po paru korak i pokusaj, pa vise naplacenih izvodenja u jednom koraku ne trazi
  promjenu sheme. Rezultat (`citationCheck`: sirovi odgovor ili iskren neuspjeh) sprema se uz
  poglavlje u rezultatu koraka; studio ga cita istim parserom i spaja s lokalnim nalazima kao u
  pregledniku. Neuspjeh provjere nikad ne zadrzava vec naplaceno poglavlje: nema modela, predugo
  poglavlje ili greska izvodenja (provider, naplata, lease) daju vidljiv `failed` uz poglavlje. Kod
  greske izvodenja isti kljuc se cita jos jednom, pa izgubljena potvrda vraca izvorni odgovor bez novog
  poziva; zapoceto izvodenje bez spremljenog odgovora ostaje kanonski nerijeseno, a korak se ipak zakljucuje.
- Popravak izvora (`source_repair`, uloga `checks`) ide iza dovrsene provjere citata u istom koraku, istim tijekom i
  granicama kao u pregledniku (`lib/manuscript/source-repair`), nad odlomcima zamrznutima uz run i bez nove pretrage.
  Izmjena tvrdnje (suzavanje, drugi citat) je ukljucena (`REPAIR_TEXT_CHANGES`), a recenica se nikad ne uklanja. Trazenje novih izvora je iskljuceno (`REPAIR_SEARCH`). Recenica bez
  citata smije izgubiti samo rijeci opsega. Uz to rade potvrda stranice i odlomak, te citat dodan nepromijenjenoj recenici kad je provjera sama navela izvor koji je nosi (`citat_dodan`).
  Svaki poziv ima kljuc `run:step:attempt:izvori:<n>`, pa kao ni provjera citata ne trazi promjenu sheme. Zapis
  (`sourceRepair`) i provjera nad popravljenim tekstom spremaju se uz poglavlje. Granica od 30 poziva po radu zbraja se iz
  spremljenih rezultata runa. Bez vremena, dopustenja ili odgovora poglavlje se isporucuje s otvorenim mjestima.
- Nacrt (do 150 s) i provjera citata dijele lease koraka (5 minuta od `claim_agent_step`). Nova
  provjera dobiva samo ostatak leasea umanjen za 30 s pricuve (naplata, pohrana rezultata,
  zakljucenje koraka), najvise 150 s, kao signal prekida izvan otiska ulaza. Kad je ostatak manji
  od 45 s, provjera se ne pokrece i uz poglavlje stoji razlog; vec postojeca provjera pod istim
  kljucem vraca se bez obzira na ostatak. Lease se cita iz `lease_expires_at`, a bez njega iz
  `claimed_at` uz 5 minuta.
- Otvoreno, ceka koordiniranu odluku s Lektom o rasporedu koraka (ne implementira se u Katedri):
  kad pravilo blokira `review` ili `export` nakon sto su svi koraci pisanja isporuceni, student
  nakon mentorove potvrde nema kako nastaviti. Nastavak (`autopilot.excludeSectionIds`) preskace
  sva isporucena poglavlja, pa novi run nema sto pisati (`prepareAutopilotSpec` vraca 400), a
  raspored koraka zadaje Lektin `create_agent_run` i Katedra ga ne mijenja. Rjesenje trazi Lektin
  raspored koji smije poceti od pregleda ili izjave (run bez koraka pisanja) ili zaseban ulaz za
  samo pregled i izjavu, s istom naplatom i oporavkom po koraku.
- Upute sustava za korake autopilota ne ovise o trenutnom stanju pravila fakulteta: run se pokrece
  samo uz `allowed`, a svaki kasniji poziv modela (i pregled i izjava) trazi svjeze `allowed`
  (`blocked` je blokada, kvar citanja je ponovni pokusaj). Ulaz koraka je zato isti nakon pada i
  oporavak ne zapinje na sukobu identiteta naplate.
- Blokada pravilom usred runa sprema u `last_verification.issues[0].policy` pravilo (`sourceFactId`,
  `capability`, `stance`, `mentorUnlockable`, `statementVersion`); studio po njemu odmah otvara
  mentorov dijalog. Nakon potvrde i odluke o vec isporucenim poglavljima studio pokrece novi run s
  `autopilot.excludeSectionIds` (isporucena poglavlja), pa se nista napisano ne pise ni ne naplacuje
  ponovno; popis je zbirni kroz cijeli lanac nastavaka, a nastavak krece tek u renderu u kojem rukopis
  vec sadrzi upravo prihvacena poglavlja. Novi run prolazi istu provjeru pravila (fail-closed).
  Ponovni pokusaj nakon nejasnog pokretanja prvo trazi aktivni run projekta, pa najnoviji run nastao
  nakon tog pokretanja i kad je vec zavrsen ili blokiran; tek kad ga sigurno nema pokrece novi.
  Zaustavi prekida i provjeru i nastavak (run stvoren nakon zaustavljanja se otkazuje).
- Odlomci punog teksta (dokazi svugdje). Studio pri pokretanju salje `autopilot.evidence`: za svako
  poglavlje koje run pise isti izbor odlomaka koji bi poglavlje dobilo u pregledniku (OA puni tekst iz
  koraka izvora i studentovi PDF-ovi, `serverRunEvidence`). Server ih provjerava istim parserom i
  granicama kao `context.evidence` u `/api/chat` (najvise 40 odlomaka i 12.000 znakova po poglavlju,
  ukupno `SERVER_AUTOPILOT_EVIDENCE_CHARS`), samo za poglavlja koja run pise i samo za izvore s popisa
  rada; sve ostalo je 400 ili 413 prije stvaranja runa. Kanonski oblik sprema se u `autopilot.evidence`
  zamrznutog konteksta, a `readAutopilotSpec` odbija svaki drugaciji zapis. Odlomci idu u nacrt, u svako
  potpoglavlje i u AI provjeru citata tog poglavlja, i u mjerenje pokrivenosti (`measureCoverage`), pa
  poglavlje s punim tekstom svih planiranih izvora moze biti "provjereno" i na serveru.
  Izabrana opcija i razlog: worker ne dohvaca puni tekst sam (`lib/server/sources/fulltext` u koraku
  `sources`). Pohrana uz kontekst nema novog mreznog izlaza iz workera (nema nove SSRF povrsine ni
  ovisnosti o robots i dostupnosti izdavaca usred runa), ne trosi lease koraka na dohvat i parsiranje
  PDF-a, obuhvaca i studentove PDF-ove koje server nikad ne vidi, i daje isti ulaz pri svakom
  oporavku jer je kontekst nepromjenjiv (isti otisak naplate, nema druge naplate). Nema nove tablice ni
  migracije: odlomci zive u istom privatnom objektu `manuscript-context.json` (bucket
  `katedra-temporary-materials`), s istim TTL-om, ciscenjem i brisanjem runa kao rukopis, i nikad ne
  idu u `/api/state`, log ni odgovor rute (`GET /api/agent-runs/[runId]` vraca samo vrstu runa).
  Povjerenje je isto kao u `/api/chat`: odlomke salje studentov preglednik, a server jamci samo oblik,
  granice i pripadnost popisu izvora. Runovi bez polja pisu bez odlomaka kao prije.
- Pokrivenost dokazima (RP1) zivi u `lib/academic/evidence-coverage.ts` (cisto, smije u preglednik;
  `lib/server/writing-engine/evidence-coverage.ts` je ponovni izvoz). Preglednik je mjeri istom
  funkcijom nad odlomcima poglavlja: poglavlje bez ikakve grade staje prije prvog poziva modela s
  pitanjem za autora (bez troska), a poglavlje s punim tekstom svih planiranih izvora moze biti
  "provjereno". Plan nastao prije koraka izvora ne imenuje izvore koje je taj korak tek pronasao: tada
  izvori odlomaka izabranih za poglavlje postaju planirani skup (`plannedFrom: 'odlomci'`), ali presuda
  je najvise `smanjen_opseg` s razlogom, dok student izvore ne upise u plan.
- Ciljana revizija (dio B). Kad poglavlje zavrsi s `needs_revision`, sljedeci pokusaj istog koraka cita
  spremljene rezultate ranijih pokusaja tog koraka (`loadAgentRunResults` sa `stepAttempts`; tekuci pokusaj
  se ne cita) i iz zadnjeg s blokirajucim nalazom gradi plan revizije (`revisionPlan`). Vrijedi samo kad je
  svaki blokirajuci nalaz mehanicki ili strukturni i vezan uz jedno potpoglavlje, a prethodni tekst se
  tocno rastavlja na potpoglavlja plana; inace se poglavlje pise cijelo. Potpoglavlja bez nalaza preuzimaju
  se iz spremljenog rezultata kao sadrzaj rada (bez poziva modela, bez naplate, bez ponavljanja tudeg kljuca);
  potpoglavlja s nalazom pisu se pod kljucem tekuceg pokusaja (`run:step:attempt:dio:n`) uz nalaze i
  prethodni tekst kao ogradene podatke (`context.revision`). Revizija se prihvaca samo ako je verify-rewrite
  (`stil`) potvrdi: nijedna brojka, citat ni oznaka ne smije nestati ni nastati, osim brojke koju nalaz
  izricito oznacava i njezine zamjene. Odbijena revizija ostavlja prethodni tekst (nalaz trazi sljedeci
  pokusaj, treci staje). Trag je `autopilotChecks.revision`. Spremljeni rezultat se ne mijenja, pa oporavak
  vidi isti plan i isti ulaz. Isto vrijedi u pregledniku izmedu krugova.
- Kratko nedostupna pravila fakulteta izmedu potpoglavlja odgadaju korak na isti pokusaj
  (`AutopilotStepDeferredError`, kao kod leasea) umjesto da poglavlje zavrsi prekinuto; prije ikakvog
  napretka u koraku placenog u tom pokusaju (i kad su dijelovi samo preuzeti iz ranijeg pokusaja) to ostaje
  ponovni pokusaj bez troska, ogranicen s tri pokusaja. Odgoda je ogranicena: najvise
  `AUTOPILOT_RULES_DEFERRAL_MAX_MS` (30 min, oko 6 leaseova) od kanonskog pokretanja zadnjeg placenog dijela
  (`createdAt` izvodenja, isti pri oporavku). Nakon toga korak isporucuje placene dijelove uz popis nenapisanih
  potpoglavlja u RUCNO PROVJERI, pa placeni tekst ne ostaje neisporucen kad spremljeni odgovori (72 h) i
  kontekst runa isteknu.
- Napomene nakon teksta. Popis koji model daje na kraju odgovora (RUCNO PROVJERI, NAKON TEKSTA, stavke s
  [PROVJERI STR.] ili [TREBA IZVOR]) deterministicki se odvaja od tijela (`lib/academic/answer-notes`) u svakom
  odgovoru pisanja: po potpoglavlju prije slaganja poglavlja, u popravku, u sazetku, u pregledniku, u "Promijeni", u
  prijedlogu urednika i u benchmarku. Tijelo ide u sekciju i u provjere (opseg, stil, pokrivenost, provjera citata);
  napomene se spremaju uz rezultat koraka (`answerNotes`, isti privatni payload kao tekst) i uz poglavlje u studiju
  (`LiveChapter.notes`) i prikazuju kao "Ručno provjeri". Nikad ne idu u izvoz. Oznake unutar proze ostaju u tekstu.
- Prihvat poglavlja je idempotentan po sekciji (`lib/manuscript/live-acceptance.ts`): tekst koji je
  vec u sekciji ne dodaje se ponovno, a sekcija promijenjena nakon pokretanja runa (druga revizija s
  tekstom) se ne puni.

## Run-context payload

Novi agent-run mora uz zahtjev dobiti lokalni snapshot rukopisa. Katedra ga prije odgovora klijentu:

- validira prema `ManuscriptV1` shemi i canonical `projectId`-u;
- sanitizira tako da se u payload sprema samo validirani `manuscript` objekt;
- sprema u privatni bucket pod namespaceom `user/project/run`;
- registrira kroz `register_agent_payload` s default TTL-om od 72 sata i maksimumom od 7 dana.

Canonical run metadata ne sadrži tekst rukopisa. Ako upload ili registracija ne uspije, server otkazuje upravo stvoreni run kako ne bi ostao aktivan bez konteksta. Endpoint za ponovni upload konteksta služi samo za aktivan, vlasnički run.

Dok ugovor nije deployan, Katedra endpointi za agent runove vraćaju `503`, a state lock enforcement ostaje isključen kako lokalni development bez nove sheme ne bi lažno prikazao aktivan Pass.

## Security advisor interpretation

Neki owner-facing RPC-i (`create_agent_run`, `register_agent_payload`,
`attach_agent_payloads_to_run`, `pause_agent_run`, `resume_agent_run` i
`cancel_agent_run`) su `SECURITY DEFINER` i namjerno imaju `EXECUTE` za
`authenticated` rolu. To je potrebno za atomarne upise nad tablicama kojima
authenticated korisnici nemaju direktan write grant. Svaki takav RPC prije
mutacije provjerava `auth.uid() = p_user_id`, vlasništvo projekta, aktivni
lock/entitlement gdje je primjenjivo, validaciju ulaza i ograničenja veličine.

Worker-only RPC-i (`claim_agent_step`, `complete_agent_step`, cleanup i
`lock_paid_project`) ostaju dostupni samo `service_role` roli. Supabase advisor
upozorenje za authenticated `SECURITY DEFINER` funkciju zato je očekivani,
ali nadzirani trade-off, a ne razlog za automatsko ignoriranje drugih
security nalaza. Svaka nova funkcija mora dobiti isti owner/role test prije
staging odobrenja.

Ako provider router ne pronađe traženi capability (`vision` ili
`web_research`), worker ne pokušava fallback na tekstualni provider i ne
naplaćuje poziv. Korak se završava kao `blocked` s razlogom
`provider_capability_unavailable`, kako bi staging konfiguracija morala
eksplicitno uključiti odgovarajući provider.
