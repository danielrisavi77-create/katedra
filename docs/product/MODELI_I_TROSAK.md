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
| `writing` | chapter_draft, expand, improve, plan, plan_revision, summary, summary_en, ai_statement | claude-opus-5-5 | claude-sonnet-5-5, gpt-6.2-sol |
| `checks` | citation_check, shorten, question, next, coach, mentor, review_section; naslijeđeni oblik bez zadatka | claude-haiku-5-5 | gemini-3.8-flash, claude-sonnet-5-5 |
| `final_review` | final_review (nezavisni recenzent) | gemini-4-carbon | gpt-6.2-sol, zatim drugi model providera pisca (npr. claude-sonnet-5-5) |

Agent worker koristi isti router: structure, planning i writing idu u `writing`; intake, sources,
citation i export u `checks`; review u `final_review`. Odobreni verifier gateway i dalje preuzima
citation i review kad je konfiguriran.

Pravila lanca:

- Nepoznat id modela ili provider bez ključa (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`) preskače se na sljedeći fallback. Vrijednost koja počinje s `REPLACE_` vrijedi kao nepostavljena.
- `final_review` daje prednost recenzentu drugog providera od prvog upotrebljivog modela za pisanje. Na kraj lanca ide DRUGI model istog providera (pisac `claude-opus-5-5` -> recenzent `claude-sonnet-5-5`; odluka vlasnika 2026-12-11), nikad sam model pisca. Zaglavlje `x-katedra-review-independence` javlja `cross-provider` ili `same-provider` za model koji je stvarno odgovorio; agent worker dodjeljuje agentu `review` isti lanac.
- Tok koji se zatvori bez završnog događaja providera (Anthropic `message_stop`, OpenAI `response.completed`/`response.incomplete`, Gemini `finishReason`) završava greškom, ne s `message_stop` prema klijentu; potrošnja viđena do tada se naplaćuje.
- Rezervacija, granica izlaza i naplata koriste cijenu istog trenutka (početak zahtjeva), pa promjena cijene u ponoć UTC usred toka ne podiže naplatu iznad rezervacije.
- `/api/chat` prelazi na sljedeći model samo prije prvog bajta prema klijentu (mrežna greška, ne-2xx, odgovor bez tijela). Kad tok krene, nema prebacivanja. Zaglavlje `x-katedra-model` javlja model koji je stvarno odgovorio.
- Agent worker ne prebacuje model unutar koraka (model je dio identiteta naplate koraka); bira prvi upotrebljivi model lanca.
- Agent worker naplaćuje cache dio ulaza po cache cijeni modela (`cachedInputTokens`, `cacheWriteInputTokens` u potrošnji koraka); nedosljedna razrada se odbacuje i ulaz plaća punu cijenu.
- Uz `KATEDRA_ANTHROPIC_VISION_ENABLED=true` intake sa skenovima ostaje na odobrenom Anthropic vision putu (`anthropic-vision`, prvi Anthropic model iz lanca checks pa writing) i kad je checks model drugog providera.
- Svi provideri se klijentu šalju u istom Anthropic-kompatibilnom SSE okviru (`content_block_delta` / `text_delta`, `message_stop`), pa klijent ne zna ni ne mora znati providera.
- OpenAI se zove sa `store: false`. Anthropic system prefiks nosi `cache_control` (cache se aktivira tek iznad minimalne duljine prefiksa); OpenAI i Gemini cacheiraju implicitno.

## Preduvjeti prije postavljanja OpenAI ili Gemini ključa

- Tekst rada tada ide i OpenAI-ju odnosno Googleu: politika privatnosti i popis podizvršitelja (GDPR) moraju ih navoditi prije nego što se ključ postavi u produkciji.
- `GEMINI_API_KEY` mora biti ključ plaćenog (billing) projekta. Besplatni tier Gemini API-ja smije koristiti ulaze i izlaze za poboljšanje Googleovih proizvoda.
- Bez Gemini ili OpenAI ključa `final_review` radi s drugim Claude modelom (`same-provider`); nezavisnost drugog providera počinje čim se postavi drugi ključ.
- `KATEDRA_AGENT_MODEL` ostaje obvezni release gate agent workera, ali više ne bira model; model bira router.

## Kako promijeniti model (env, bez deploya koda)

Server-side varijable (Netlify / secret store), nikad `NEXT_PUBLIC_*`:

```
KATEDRA_MODEL_WRITING=claude-sonnet-5-5
KATEDRA_MODEL_WRITING_FALLBACKS=claude-opus-5-5,gpt-6.2-sol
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

**Odluka vlasnika (otvoreno):** claude-opus-5-5 (4/20 USD) skuplji je od kalibracijske jedinice
(3/15). Za pisanje je naplata zato ograničena današnjom, pa Katedra plaća razliku: procjena ispod
pokazuje oko 3,99 USD stvarnog troška po 1M naplaćenih jedinica umjesto 3,00. Opcije: prihvatiti
manju maržu, prebaciti pisanje na claude-sonnet-5-5 (env, bez koda) ili promijeniti cijenu paketa
(student-visible, izvan ovog PR-a).

## Trošak po radu

`node scripts/cost-per-paper.mjs --at=2026-12-11` (pretpostavke u `lib/server/ai/cost-estimate.ts`:
1,6 tokena po riječi; seminar 5.000 riječi i 4 poglavlja, završni 9.000 i 5, diplomski 12.500 i 6;
plan, poglavlja, provjera citata po poglavlju, sažetak, Summary, AI izjava, završna recenzija i
jedan krug revizije; bez cache popusta). Kad paper-spec stigne na master, brojeve uskladiti s njim.

```
Vrsta rada      Uloga         Model                 Ulaz tok.  Izlaz tok.       USD
Seminarski rad  writing       claude-opus-5-5           63900       18600    $0.628
(5.000 rij.)    checks        claude-haiku-5-5          19600        3200    $0.004
                final_review  gemini-4-carbon            6900        2000    $0.068
                UKUPNO                                                       $0.699
                jedinice: danas 209400, novo 174988; USD po 1M jedinica 3.99 (kalibracija 3.00)

Završni rad     writing       claude-opus-5-5           80100       31400    $0.948
(9.000 rij.)    checks        claude-haiku-5-5          28900        4000    $0.005
                final_review  gemini-4-carbon            6900        2000    $0.068
                UKUPNO                                                       $1.021
                jedinice: danas 302900, novo 255630; USD po 1M jedinica 3.99 (kalibracija 3.00)

Diplomski rad   writing       claude-opus-5-5           95498       42596    $1.234
(12.500 rij.)   checks        claude-haiku-5-5          37398        4800    $0.006
                final_review  gemini-4-carbon            6900        2000    $0.068
                UKUPNO                                                       $1.308
                jedinice: danas 386776, novo 327430; USD po 1M jedinica 3.99 (kalibracija 3.00)

Usporedba: cijeli rad na jednom modelu (USD)
Model                 Seminarski rad     Završni rad   Diplomski rad
claude-opus-5-5               $0.838          $1.212          $1.547
claude-sonnet-5-5             $0.419          $0.606          $0.774
claude-haiku-5-5              $0.021          $0.030          $0.039
gpt-6.2-astra                 $1.675          $2.423          $3.094
gpt-6.2-sol                   $0.419          $0.606          $0.774
gemini-4-carbon               $0.838          $1.212          $1.547
gemini-4-hydrogen             $0.314          $0.454          $0.580
gemini-3.8-flash              $0.157          $0.227          $0.290
```

Od 2027-01-01 gemini-3.8-flash u usporedbi raste na 0.314 / 0.454 / 0.580 USD; zadane uloge ga
koriste samo kao fallback za `checks`.

## Tjedni pregled novih modela

Jednom tjedno (ili kad provider najavi model ili promjenu cijene):

1. Otvori izvorne stranice cijena: https://platform.claude.com/docs/en/about-claude/pricing , https://developers.openai.com/api/docs/pricing , https://aistudio.google.com/docs/pricing . Samo ova tri providera.
2. Za svaki model u registru provjeri ulaz, izlaz, cache, pragove duljine upita i najavljene promjene s datumom. Promjenu upiši kao novo razdoblje u `prices` (`effectiveFrom`), nikad prepisivanjem; osvježi `source.verifiedAt`.
3. Novi model kandidat: dodaj ga u registar, pokreni `node scripts/cost-per-paper.mjs` i usporedi s trenutnim zadanim modelom uloge. Kvaliteta se provjerava na zlatnim projektima prije zamjene zadanog modela.
4. Zamjena zadanog modela: najprije env nadjačavanje na stagingu, zatim promjena `ROLE_DEFAULT_CHAINS` u PR-u s novom tablicom troška u ovom dokumentu.
5. Ako promjena utječe na ono što student plaća (cijena Passa, značenje jedinice), to je odluka vlasnika, ne tjedni pregled.
