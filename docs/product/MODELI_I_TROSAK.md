# Modeli i trošak

Odluka vlasnika (2026-12-11): najbolji proizvod za najmanji trošak. Dopušteni provideri su samo
Anthropic (Claude), OpenAI i Google (Gemini API). Model bira isključivo server po ulozi zadatka;
klijent nikad ne šalje ni ne bira model (`/api/chat` ignorira `body.model`).

Kod:

- `lib/server/ai/model-registry.ts`: modeli, cijene s datumom stupanja na snagu, izvor i datum provjere.
- `lib/server/ai/model-router.ts`: uloge, zadani lanci, env nadjačavanje, mapiranje vrste zadatka i agenta na ulogu.
- `lib/server/ai/providers.ts`: adapteri (Anthropic Messages, OpenAI Responses, Gemini streamGenerateContent) s istim tokom teksta i potrošnjom `{ inputTokens, outputTokens, cachedInputTokens }`.
- `lib/ai/cost-policy.ts`: rezervacija i naplata u internim jedinicama.
- `lib/server/ai/cost-estimate.ts` i `scripts/cost-per-paper.mjs`: procjena troška po radu.

## Uloge i zadani modeli

| Uloga | Vrste zadatka | Zadani model | Fallback redom |
|---|---|---|---|
| `writing` | chapter_draft, expand, improve, plan, plan_revision, summary, summary_en, ai_statement | claude-opus-5-6 | claude-sonnet-5-6, gpt-6.2-sol |
| `checks` | citation_check, source_concepts, source_screen, source_web_search (samo Anthropic, bez failovera), mentor_photo, shorten, question, next, coach, mentor, review_section; naslijeđeni oblik bez zadatka | claude-haiku-5-5 | gemini-3.8-flash, claude-sonnet-5-6 |
| `final_review` | final_review (nezavisni recenzent) | gemini-4-carbon | gpt-6.2-sol, zatim drugi model providera pisca (npr. claude-sonnet-5-6) |

Agent worker koristi isti router: structure, planning i writing idu u `writing`; intake, sources,
citation i export u `checks`; review u `final_review`. Odobreni verifier gateway i dalje preuzima
citation i review kad je konfiguriran.

Pravila lanca:

- Nepoznat id modela ili provider bez ključa (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`) preskače se na sljedeći fallback. Vrijednost koja počinje s `REPLACE_` vrijedi kao nepostavljena.
- `final_review` daje prednost recenzentu drugog providera od prvog upotrebljivog modela za pisanje. Na kraj lanca ide DRUGI model istog providera (pisac `claude-opus-5-6` -> recenzent `claude-sonnet-5-6`; odluka vlasnika 2026-12-11), nikad sam model pisca. Zaglavlje `x-katedra-review-independence` javlja `cross-provider` ili `same-provider` za model koji je stvarno odgovorio; agent worker dodjeljuje agentu `review` isti lanac.
- Granica izlaza prema modelu je granica teksta uvećana za 6.144 tokena razmišljanja (`withThinkingReserve`, `lib/server/writing-engine/output-cap.ts`), jer modeli 5.6 uvijek razmišljaju i time troše isti izlaz. Dodatak se smanji ako rezervacija ne bi stala pod dnevni strop; naplaćuje se samo stvarna potrošnja. Plan ima granicu teksta 11.264.
- Pojmovi, probir, web pretraga, provjera citata i popravak izvora idu s naporom `low` (`effortForTask`): uz zadani napor Haiku je na istom probiru potrošio do 36.000 tokena na razmišljanje i ostao bez odgovora.
- Poglavlje koje stane usred rečenice je blokirajući nalaz (`tekst-prekinut`) i dio se piše ponovno.
- Tok koji se zatvori bez završnog događaja providera (Anthropic `message_stop`, OpenAI `response.completed`/`response.incomplete`, Gemini `finishReason`) završava greškom, ne s `message_stop` prema klijentu; potrošnja viđena do tada se naplaćuje.
- Rezervacija, granica izlaza i naplata koriste cijenu istog trenutka (početak zahtjeva), pa promjena cijene u ponoć UTC usred toka ne podiže naplatu iznad rezervacije.
- `/api/chat` prelazi na sljedeći model samo prije prvog bajta prema klijentu (mrežna greška, ne-2xx, odgovor bez tijela). Kad tok krene, nema prebacivanja. Zaglavlje `x-katedra-model` javlja model koji je stvarno odgovorio.
- Agent worker ne prebacuje model unutar koraka (model je dio identiteta naplate koraka); bira prvi upotrebljivi model lanca.
- Agent worker naplaćuje cache dio ulaza po cache cijeni modela (`cachedInputTokens`, `cacheWriteInputTokens` u potrošnji koraka); nedosljedna razrada se odbacuje i ulaz plaća punu cijenu.
- Uz `KATEDRA_ANTHROPIC_VISION_ENABLED=true` intake sa skenovima ostaje na odobrenom Anthropic vision putu (`anthropic-vision`, prvi Anthropic model iz lanca checks pa writing) i kad je checks model drugog providera.
- Svi provideri se klijentu šalju u istom Anthropic-kompatibilnom SSE okviru (`content_block_delta` / `text_delta`, `message_stop`), pa klijent ne zna ni ne mora znati providera.
- OpenAI se zove sa `store: false`. Anthropic system prefiks nosi `cache_control` (cache se aktivira tek iznad minimalne duljine prefiksa); OpenAI i Gemini cacheiraju implicitno.

## Zadržavanje podataka (odluka vlasnika 2026-12-25: Opus 5.6, Sonnet 5.6, Haiku 5.5)

- `claude-opus-5-6` radi samo ako organizacija kod Anthropica dopušta zadržavanje podataka 30 dana. Bez toga (ZDR) API vraća 400, a lanac `writing` prelazi na `claude-sonnet-5-6`, koji taj uvjet nema.
- Politika privatnosti mora navesti to zadržavanje prije nego što pisanje u produkciji krene s ovim modelom.
- Modeli 5.5 ostaju u registru zbog starih zapisa i povratka preko env varijable; nijedan zadani lanac ih ne koristi.
- Odgovor prekinut sigurnosnim filtrom (`stop_reason: refusal`) završava greškom, nikad kao gotov tekst.

## Preduvjeti prije postavljanja OpenAI ili Gemini ključa

- Tekst rada tada ide i OpenAI-ju odnosno Googleu: politika privatnosti i popis podizvršitelja (GDPR) moraju ih navoditi prije nego što se ključ postavi u produkciji.
- `GEMINI_API_KEY` mora biti ključ plaćenog (billing) projekta. Besplatni tier Gemini API-ja smije koristiti ulaze i izlaze za poboljšanje Googleovih proizvoda.
- Bez Gemini ili OpenAI ključa `final_review` radi s drugim Claude modelom (`same-provider`); nezavisnost drugog providera počinje čim se postavi drugi ključ.
- `KATEDRA_AGENT_MODEL` ostaje obvezni release gate agent workera, ali više ne bira model; model bira router.

## Kako promijeniti model (env, bez deploya koda)

Server-side varijable (Netlify / secret store), nikad `NEXT_PUBLIC_*`:

```
KATEDRA_MODEL_WRITING=claude-sonnet-5-6
KATEDRA_MODEL_WRITING_FALLBACKS=claude-opus-5-6,gpt-6.2-sol
KATEDRA_MODEL_CHECKS=gemini-3.8-flash
KATEDRA_MODEL_CHECKS_FALLBACKS=claude-haiku-5-5
KATEDRA_MODEL_REVIEW=gpt-6.2-sol
KATEDRA_MODEL_REVIEW_FALLBACKS=gemini-4-carbon
```

`<ULOGA>` postavlja primarni model, `<ULOGA>_FALLBACKS` zamjenjuje cijelu listu fallbackova
(odvojeno zarezom). Bez `_FALLBACKS` ostaju zadani fallbackovi bez primarnog. Id mora postojati u
registru; novi model najprije ide u registar (s cijenom, izvorom i datumom), tek onda u env.

## Naplata (interne jedinice)

Paketi i postojeći balansi kalibrirani su na jedinicu naslijeđenog zadanog modela `claude-sonnet-5`:
jedinica = ulazni token, izlazni token = 5 jedinica (3 USD po 1M jedinica). Klijent nikad nije
birao model, pa je današnja naplata svakog zahtjeva točno `ulaz + 5 × izlaz`.

Od ove promjene:

```
naplata = max(1, ceil(min(ulaz + 5 × izlaz, stvarni_USD_trošak_modela / 0,000003)))
```

- Stvarni trošak računa se iz stvarne potrošnje (uključujući cache) i cijene modela koji je odgovorio, na dan zahtjeva (npr. gemini-3.8-flash: promotivna cijena do 2026-12-31, dvostruka od 2027-01-01 UTC).
- Student za isti posao nikad ne plaća više jedinica nego danas; jeftiniji modeli troše manje jedinica. Cijena Passa i značenje balansa se ne mijenjaju.
- Model izvan registra plaća današnju naplatu.
- Rezervacija i dopušteni izlaz računaju se za najskuplji model lanca (failover), bez cache popusta.

**Odluka vlasnika (otvoreno):** claude-opus-5-6 (4/20 USD) skuplji je od kalibracijske jedinice
(3/15). Za pisanje je naplata zato ograničena današnjom, pa Katedra plaća razliku: procjena ispod
pokazuje oko 3,99 USD stvarnog troška po 1M naplaćenih jedinica umjesto 3,00. Opcije: prihvatiti
manju maržu, prebaciti pisanje na claude-sonnet-5-6 (env, bez koda) ili promijeniti cijenu paketa
(student-visible, izvan ovog PR-a).

### Web pretraga modelom (`source_web_search`)

Alat `web_search_20250305` (Anthropic): 10 USD na 1000 pretraga plus tokeni (rezultati pretrage ulaze u kontekst i
model ih ponovno čita u svakom sljedećem koraku). Neuspjela pretraga se ne naplaćuje. Samo prvi Anthropic model
lanca `checks` (`claude-haiku-5-5`): kvaliteta probira i potvrda u registrima ne traže skuplji model, a Sonnet bi uz
istu pretpostavku konteksta dao rezervaciju iznad dnevnog stropa v2 (100.000 jedinica).

- Rezervacija (prije poziva providera): `max_uses` = 5 pretraga, tokeni za 6 koraka modela
  (`koraci × (uputa + izlaz) + 10.000 × (1 + 2 + ... + 5)` ulaznih tokena; `WEB_SEARCH_RESULT_TOKENS` je pretpostavka)
  po najskupljem modelu lanca, plus `ceil(5 × 0,01 / 0,000003)` = 16.667 jedinica naknade. Izlaz se ne smanjuje po
  walletu: zahtjev koji ne stane cijeli dobiva 402 prije poziva providera.
- Naplata: `chargeUnitsForUsage(model, stvarni tokeni) + ceil(pretrage × 0,01 / 0,000003)`, gdje su pretrage veće od
  `usage.server_tool_use.web_search_requests` i broja uspjelih blokova rezultata u toku. Nikad više od rezervacije:
  višak plaća Katedra i ruta bilježi `web_search_usage_over_reservation`. Ugovor naplate (Lekta RPC) se ne mijenja:
  naknada je dio `p_charged`, broj pretraga je u događaju `billing_settled` (`webSearchRequests`). Isti `billingRequestId`
  (server ga stvara po zahtjevu) i jedna finalizacija po zahtjevu kao za ostale zadatke: nema dvostruke naplate.
- Trošak po prolazu (`node scripts/cost-per-paper.mjs`, cijene 2026-12-12, PRETPOSTAVKA dok se ne izmjeri):
  očekivano 4 pretrage i oko 60.000 ulaznih tokena ukupno: tokeni oko $0.0067 + pretrage $0.0400 = oko $0.047
  (15.584 jedinica); najgore (rezervacija, 5 pretraga, oko 187.000 ulaznih tokena u višem tieru Haiku cijene) oko
  $0.15 (51.177 jedinica). Jedan prolaz po pokretanju koraka izvora; ponovni pokušaj plaća ponovno. Pokriće Passa
  ispod ne uključuje ovaj prolaz (oko 1,6 % proračuna seminarskog Passa po prolazu).

### Primjedbe mentora sa slike (`mentor_photo`)

Jedna slika po zahtjevu kroz `/api/chat`, uloga `checks`, ista rezervacija, kvote i naplata kao ostali zadaci. Poslužitelj
prima samo JPEG do 2.000.000 znakova base64 i 2.048 piksela po duljoj stranici te sam miče EXIF. Slika se rezervira po
dimenzijama (token na 28 × 28 piksela, puta 1,5), ne po duljini zapisa; naplata je stvarna potrošnja koju javi provider.
Procjena (nije izmjereno na živom pozivu): oko 5.500 ulaznih i do 1.500 izlaznih tokena, na `claude-haiku-5-5` oko $0.0013
po slici. Točnost čitanja hrvatskog rukopisa nije izmjerena.

## Trošak po radu

`node scripts/cost-per-paper.mjs --at=2026-12-12` (pretpostavke u `lib/server/ai/cost-estimate.ts`:
1,6 tokena po riječi; seminar 5.000 riječi i 4 poglavlja, završni 9.000 i 5, diplomski 12.500 i 6;
plan, nacrt po potpoglavlju od oko 600 riječi (autopilot piše poglavlje po potpoglavljima, svaki poziv
s punim kontekstom), provjera citata po poglavlju, sažetak, Summary, AI izjava, završna recenzija i
jedan krug revizije; bez cache popusta). Kad paper-spec stigne na master, brojeve uskladiti s njim.

### Granica ulaza 60.000 znakova (odluka vlasnika 2026-12-12)

Granica ulaza jednog poziva (`AI_COST_LIMITS.maxInputChars`) podignuta je s 20.000 na 60.000 znakova,
da model dobije cijelu metodu (puna doktrina kohezije s pragovima paketa) i više građe: do 60 odlomaka
punog teksta (pet po izvoru, 54.000 znakova), šest najboljih odlomaka zaštićenih do kraja rezanja,
kraj prethodnog poglavlja od 4.200 znakova i veći rezervirani minimum za outline i plan. Kontekst po
pozivu u procjeni je zato 15.000 tokena umjesto 5.000. Na istom diplomskom radu (budget.test.ts) nacrt
praznog poglavlja nosi 27 odlomaka i 40 izvadaka sažetaka umjesto 3 i 13.

Granica od 60.000 znakova broji sve što model dobije kao tekst: poruke zadatka (`TASK_INPUT_CAP`, granica
umanjena za najdulji system) i system. `/api/chat` isto broji u provjeri 413, u rezervaciji i u granici izlaza
po walletu. Rezervacija procjenjuje ulaz s 3 znaka po tokenu (`RESERVATION_CHARS_PER_TOKEN`; izmjereni hrvatski je
oko 3,0, engleski oko 4), pa uz izlaz do granice ne pada ispod naplate; naplata je i dalje stvarna potrošnja. Najveća
granica izlaza po opsegu (`MAX_SIZED_OUTPUT_TOKENS`) je zato 11.264 umjesto 16.384: autopilot rezervira po JSON
omotnici, a u najgorem slučaju (svaki znak poruka escapean) rezervacija mora stati pod strop od 100.000 jedinica.
Dulja poglavlja autopilot piše po potpoglavljima.

Procjena ispod je gornja (svaki nacrt potpoglavlja puni cijelu granicu); rad s malo izvora i bez
punog teksta troši manje. Usporedba "prije" koristi isti model troška (s nacrtom po potpoglavlju)
uz staru granicu, pa se razlikuje od tablice prije ove promjene, koja je brojala jedan nacrt po
poglavlju (seminarski 0,699 USD / 174.988 jedinica, završni 1,021 / 255.630, diplomski 1,308 / 327.430).

```
Procjena troška po radu (cijene na dan 2026-12-12, 1.6 tokena/riječ, kontekst do 15000 tokena po pozivu, nacrt po potpoglavlju od ~600 riječi, bez cache popusta)

Vrsta rada      Uloga         Model                 Ulaz tok.  Izlaz tok.       USD
Seminarski rad  writing       claude-opus-5-6          188100       18600    $1.124
(5.000 rij.)    checks        claude-haiku-5-5          42700        7100    $0.008
                final_review  gemini-4-carbon           10250        2000    $0.081
                UKUPNO                                                       $1.213
                jedinice: danas 379550, novo 303958; USD po 1M jedinica 3.99 (kalibracija 3.00)

Završni rad     writing       claude-opus-5-6          326900       31400    $1.936
(9.000 rij.)    checks        claude-haiku-5-5          54350        7900    $0.009
                final_review  gemini-4-carbon           16650        2000    $0.107
                UKUPNO                                                       $2.052
                jedinice: danas 604400, novo 513683; USD po 1M jedinica 3.99 (kalibracija 3.00)

Diplomski rad   writing       claude-opus-5-6          390098       42596    $2.412
(12.500 rij.)   checks        claude-haiku-5-5          65198        8700    $0.011
                final_review  gemini-4-carbon           17250        2000    $0.109
                UKUPNO                                                       $2.532
                jedinice: danas 739026, novo 633956; USD po 1M jedinica 3.99 (kalibracija 3.00)

Usporedba: cijeli rad na jednom modelu (USD)
Model                 Seminarski rad     Završni rad   Diplomski rad
claude-opus-5-6               $1.518          $2.418          $2.956
claude-sonnet-5-6             $0.759          $1.209          $1.478
claude-haiku-5-5              $0.038          $0.060          $0.074
gpt-6.2-astra                 $3.036          $4.835          $5.912
gpt-6.2-sol                   $0.759          $1.209          $1.478
gemini-4-carbon               $1.518          $2.418          $2.956
gemini-4-hydrogen             $0.569          $0.907          $1.109
gemini-3.8-flash              $0.285          $0.453          $0.554
```

Probir izvora modelom u koraku izvora autopilota (dva poziva uloge `checks` po radu, uključeni u redak `checks`
gore; `docs/product/IZVORI.md`, "Probir modelom u produkciji"):

```
Probir izvora modelom (po radu, isti za svaku vrstu rada; 40 kandidata, model claude-haiku-5-5)
source_concepts (pojmovi teme)           2650         300   $0.0004
source_screen (probir izvora)           12450        3600   $0.0030
UKUPNO probir                                               $0.0035 (ponovni pokušaj koraka izvora plaća probir ponovno)
```

```
Prije i poslije granice ulaza od 60.000 znakova (isti model troška, zadani modeli)
Vrsta rada         USD 20k   USD 60k   Jed. 20k   Jed. 60k
Seminarski rad      $0.809    $1.210     202588     302850
Završni rad         $1.297    $2.048     324630     512575
Diplomski rad       $1.639    $2.529     410230     632848

Konzervativno: 2.2 tokena/riječ za sav hrvatski tekst (kontekst do 20625 tokena po pozivu), zadani modeli
Vrsta rada             USD   Jedinice
Seminarski rad      $1.622     406062
Završni rad         $2.775     694380
Diplomski rad       $3.436     859746

Pokriće proračuna Passa uz granicu 20.000 znakova (prije): naplaćene jedinice, zadani modeli; 1.6 i 2.2 tokena/riječ
Vrsta rada         Proračun   Jed./rad   Radova   Jed./rad 2.2   Radova
Seminarski rad      1000000     202588      4.9         268203      3.7
Završni rad         1500000     324630      4.6         435970      3.4
Diplomski rad       2000000     410230      4.9         553655      3.6

Pokriće proračuna Passa uz granicu 60.000 znakova (sada): naplaćene jedinice, zadani modeli; 1.6 i 2.2 tokena/riječ
Vrsta rada         Proračun   Jed./rad   Radova   Jed./rad 2.2   Radova
Seminarski rad      1000000     302850      3.3         406062      2.5
Završni rad         1500000     512575      2.9         694380      2.2
Diplomski rad       2000000     632848      3.2         859746      2.3
```

Konzervativni stupac (2,2 tokena po riječi) od pregleda PR-a #127 skalira sav hrvatski tekst, ne samo izlaz:
kontekst do granice zadan je u znakovima, pa uz skuplju tokenizaciju i on raste (60.000 znakova je tada oko
20.600 tokena, oko 2,9 znaka po tokenu, blizu procjene rezervacije od 3 znaka po tokenu u `lib/ai/cost-policy.ts`).
Benchmark nacrta mjeri oko 2,1 tokena po riječi (`lib/server/writing-engine/output-cap.ts`), pa je konzervativni
stupac bliži stvarnom trošku od zadanih 1,6.

**Odluka vlasnika (otvoreno): proračun Passa.** Prijedlog iz Lekta 0219 (1,0M / 1,5M / 2,0M jedinica)
uz granicu od 60.000 znakova pokriva 2,9 do 3,3 rada uz 1,6 tokena po riječi i 2,2 do 2,5 uz konzervativnih
2,2, a ne oko četiri kao uz 20.000 (4,6 do 4,9 uz 1,6; 3,4 do 3,7 uz 2,2). Za oko četiri rada uz 2,2 tokena po
riječi proračun bi trebao biti oko 1,6M / 2,8M / 3,4M jedinica (najgori stvarni trošak oko 6,5 / 11,1 /
13,8 USD po Passu uz 4,00 USD po 1M jedinica). Mijenja se u bazi Lekte
(`update public.katedra_pass_budgets set budget_units = ... where work_type = ...`), ne u Katedri.

Od 2027-01-01 gemini-3.8-flash u usporedbi raste na 0.520 / 0.857 / 1.059 USD; zadane uloge ga
koriste samo kao fallback za `checks`.

## Tjedni pregled novih modela

Jednom tjedno (ili kad provider najavi model ili promjenu cijene):

1. Otvori izvorne stranice cijena: https://platform.claude.com/docs/en/about-claude/pricing , https://developers.openai.com/api/docs/pricing , https://aistudio.google.com/docs/pricing . Samo ova tri providera.
2. Za svaki model u registru provjeri ulaz, izlaz, cache, pragove duljine upita i najavljene promjene s datumom. Promjenu upiši kao novo razdoblje u `prices` (`effectiveFrom`), nikad prepisivanjem; osvježi `source.verifiedAt`.
3. Novi model kandidat: dodaj ga u registar, pokreni `node scripts/cost-per-paper.mjs` i usporedi s trenutnim zadanim modelom uloge. Kvaliteta se provjerava na zlatnim projektima prije zamjene zadanog modela.
4. Zamjena zadanog modela: najprije env nadjačavanje na stagingu, zatim promjena `ROLE_DEFAULT_CHAINS` u PR-u s novom tablicom troška u ovom dokumentu.
5. Ako promjena utječe na ono što student plaća (cijena Passa, značenje jedinice), to je odluka vlasnika, ne tjedni pregled.
