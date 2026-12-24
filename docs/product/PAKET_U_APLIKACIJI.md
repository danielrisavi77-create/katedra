# Paket katedra-pkg u aplikaciji

Izvor: `katedra-pkg` v2.4.6 (katedra-lite, rad-audit, rad-docx, fpzg-diplomski, replikacija-pspp). Stanje aplikacije: grana `feature/paket`, 22. 12. 2026. Matrica ustanova i vrsta rada je u `MATRICA_VRSTA_RADA.md`.

Stanje: **ima** (radi u proizvodu, ili je naznačeno da je interno), **djelomično** (dio pravila ili samo dio puta), **nema**, **ne pripada** (infrastruktura skilla ili posao Lekte, vidi CLAUDE.md). Dokaz je datoteka i redak. Stil i ritam rade se u grani `feature/ritam`, a boje, prikazi i fusnote u `feature/prikazi`; ovdje su samo upisani.

| Dio paketa | ima | djelomično | nema | ne pripada |
|---|---|---|---|---|
| katedra-lite: reference | 14 | 17 | 2 | 5 |
| katedra-lite: skripte | 29 | 14 | 7 | 5 |
| rad-audit | 15 | 4 | 1 | 3 |
| rad-docx | 0 | 3 | 1 | 4 |
| fpzg-diplomski | 3 | 2 | 1 | 2 |
| replikacija-pspp | 0 | 1 | 2 | 0 |
| Ukupno redaka | 61 | 41 | 14 | 19 |

Redak može obuhvatiti više srodnih datoteka.

## katedra-lite: reference

| Izvor | Što radi | Stanje | Dokaz | Napomena |
|---|---|---|---|---|
| audit.md | mod audita: adapter na rad-audit | djelomično | `lib/agents/autopilot-checks.ts:348` | provjere rade po poglavlju, a pregled rada spaja ih na razini cijelog rada |
| ciljane_izmjene.md | zahvat samo na označenom mjestu | ima | `lib/agents/autopilot-checks.ts:523` |  |
| claim_inference.md | ovisnost tvrdnji, opseg i uzročnost | djelomično | `lib/quality/review/conclusion-strength.ts:60` | jačina, poopćenje i neznačajan nalaz; graf ovisnosti traži ručne oznake pa ga nema |
| dijelovi.md, dijelovi.json | registar dijelova rada i tko ih provjerava | djelomično | `lib/server/writing-engine/paper-spec/resolve.ts:94` | dijelovi iz profila postoje; status svakog dijela (napravljeno) ne |
| docx_zamke.md | kvarovi .docx-a | ne pripada |  | provjera dokumenta je Lektina |
| engleski.md | Summary prema hrvatskom sažetku | ima | `lib/quality/summary/english.ts:86` | u sučelju od ovog PR-a (Pregled rada) |
| fusnote.md | disciplina fusnota | djelomično | `lib/quality/footnotes/check.ts:73` | fusnote za objašnjenje i dijalog rade se u grani feature/prikazi |
| glas_fpzg.md | glas i registar FPZG-a | djelomično | `lib/server/writing-engine/faculties/fpzg.ts:21` | feature/ritam |
| grill_me.md | stres-test plana pitanjima | ima | `lib/academic/plan-gate.ts:237` |  |
| intake.md | početni podaci o radu | ima | `app/pisi/components/onboarding-flow.tsx:54` |  |
| istrazivanje.md | strategija pretrage i plan čitanja | djelomično | `lib/server/sources/discover.ts:1229` | traženje i probir postoje; zapis pretrage za metodologiju ne |
| izracuni.md | izbor formule | ima | `lib/quality/numbers/calculations.ts:111` |  |
| jezik.md | jezik rada isključuje provjere koje ga ne podržavaju | djelomično | `lib/quality/lint-scope.ts:6` | vrijedi po dijelu (sažetak, Summary, literatura), ne za cijeli rad na stranom jeziku |
| mapa.md, razvoj.md, runtime.md, vjestine.md, quick_path.md | orijentacija i pokretanje skilla | ne pripada |  | infrastruktura skilla |
| metodologija.md | osam odjeljaka metodologije | ima | `lib/server/writing-engine/paper-spec/tables.ts:80` |  |
| numeric_semantics.md | značenje brojki iz ručnih oznaka | nema |  | traži ručno označene činjenice; najbliže je lib/empirical/ledger.ts |
| obrana.md | slajdovi, scenarij, pitanja, slabe točke, brojke | djelomično | `lib/defense/defense-pack.ts:88` | slabe točke i pitanja po vrsti rada od ovog PR-a; nema scenarija govora ni odgovora na 15 pitanja |
| pisanje.md | pravila pisanja i jedno potpoglavlje po ciklusu | ima | `lib/agents/autopilot-checks.ts:146` | feature/ritam dopunjuje |
| pisanje_dokazi.md | dokazi, izvor po tvrdnji, sigurno prepisivanje | ima | `lib/quality/verify-rewrite.ts:216` |  |
| pisanje_dokument.md | struktura dokumenta pri pisanju | djelomično | `lib/manuscript/docx-document.ts:22` | oblik provjerava Lekta |
| plan.md | plan i program rada | ima | `lib/academic/plan-gate.ts:2` |  |
| povratak.md | što je autor promijenio u Wordu | djelomično | `lib/manuscript/version-diff.ts:61` | verzije u aplikaciji; vraćeni .docx se uvozi, ali se ne uspoređuje automatski s izvezenim |
| predaja.md | popis provjera pred predaju | djelomično | `app/pisi/components/docx-export-dialog.tsx:25` | napomene pri izvozu; nema jedinstvenog popisa predaje s potpisima i brojem primjeraka |
| primjerci.md | obranjeni rad kao mjerilo oblika | djelomično | `lib/quality/obranjeni/index.ts:1` | samo interno mjerenje; student ne može priložiti uzorni rad |
| prioriteti.md | HARD, GATE, SIGNAL | ima | `lib/quality/style/types.ts:7` |  |
| privatnost.md | što se sprema | ima | `lib/manuscript/privacy.ts:3` |  |
| rad_audit_contract.md | ugovor skilla i motora | ne pripada |  | infrastruktura skilla |
| rasprava.md | četiri poteza po nalazu, kontratumačenje | djelomično | `lib/academic/writing-brief.ts:53` | rasprava bez izvora otkriva se od ovog PR-a; redoslijed poteza se ne provjerava |
| razina.md, razina.json | razina, čitatelj, doprinos, omjer | ima | `lib/academic/level-registry.ts:26` | specijalistički doprinos odvojen od doktorskog u ovom PR-u; čitatelja student ne bira |
| revizije.md | praćene izmjene | nema |  | uvoz ne čita ins i del kao prijedloge |
| rubrika.md, rubrika.json | gdje rad stoji prema kriterijima | djelomično | `lib/quality/rubric.ts:1031` | samo interno; sučelje ne daje ocjenu |
| stanje_schema.md | oblik stanja projekta | ima | `lib/manuscript/types.ts:77` | vlastita shema |
| stil_autora.md | autorove navike | djelomično | `lib/server/writing-engine/writing-doctrine.ts:10` | feature/ritam |
| stil_pipeline.md | pragovi stila | ima | `lib/quality/style/ai-style.ts:133` | feature/ritam dopunjuje |
| upute_u_profil.md | upute fakulteta u profil | ne pripada |  | profile verificira i vodi Lekta |
| zamke.md, zamke_indeks.md, zasto.md | katalog kvarova i razlozi | djelomično | `lib/quality/style/prose-traps.ts:1` | zamke proze su prenesene; katalog je dokumentacija skilla |
| fakulteti/&#42;.json | profili sedam ustanova i slojevi kolegija | djelomično | `lib/server/writing-engine/faculties/index.ts:7` | profili dolaze iz Lekte; od slojeva postoji samo FPZG |
| &#42;_schema.json, ucitavanje.json, vjestine.json, release_v1_audit.json | sheme i konfiguracija skilla | ne pripada |  | aplikacija ima TypeScript tipove i vlastite provjere ulaza |

## katedra-lite: skripte

| Izvor | Što radi | Stanje | Dokaz | Napomena |
|---|---|---|---|---|
| argument_methodology.py | politika argumenta po metodologiji | ima | `lib/quality/argument/methodology.ts:64` |  |
| artifact_state.py, context.py, engine.py, drift.py, ucitavanje.py, vjestine.py, router_contract.py, rad_audit_contract.py, state_migrations.py, review_policy.py, review_receipt.py, review_contracts.py, indeks_zamki.py, inference_context.py | stanje, ugovori i učitavanje skilla | ne pripada |  | infrastruktura skilla |
| build_docx.py | rad u .docx po profilu | ima | `lib/manuscript/docx-document.ts:22` |  |
| check_ai_style.py | kohezija, ritam, počeci, atribucija | ima | `lib/quality/style/ai-style.ts:133` | feature/ritam |
| check_argument.py | teza, krug, omjeri, doprinos | ima | `lib/quality/argument/check-argument.ts:523` | cijeli rad se u sučelju mjeri od ovog PR-a |
| check_paragraphs.py | odlomci u stvarnom prijelomu | djelomično | `lib/quality/judge-criteria.ts:89` | prijelom zna samo Word; feature/ritam mjeri duljine |
| check_placeholders.py | preostale radne oznake | ima | `lib/agents/autopilot-checks.ts:270` | i zbirno za cijeli rad u Pregledu rada |
| check_rules.py, fix_rules.py | pravila oblika i njihov popravak | ne pripada |  | Lekta |
| citation_dialects.py | čitanje citata po stilu | djelomično | `lib/quality/argument/citations.ts:7` | autor-godina; bez zareza ispred godine (Harvard) se ne prepoznaje |
| claim_inference.py | jačina i opseg tvrdnji | djelomično | `lib/quality/review/conclusion-strength.ts:31` | novo u ovom PR-u |
| claim_ledger.py, evidence_model.py | tvrdnja vezana uz dokaz | djelomično | `lib/evidence/verify.ts:7` | citat se provjerava, trajne evidencije tvrdnji nema |
| consistency_check.py | proturječja među poglavljima | ima | `lib/quality/review/number-conflicts.ts:41` | novo u sučelju; negacije ostaju u ledger-consistency.ts |
| diff_versions.py | razlika verzija | ima | `lib/manuscript/version-diff.ts:61` |  |
| dijelovi.py, provjeri_dijelove.py | pokrivenost i opseg po dijelu | djelomično | `lib/server/writing-engine/paper-spec/resolve.ts:524` | opseg po dijelu se planira; stanje gotovog rada po dijelu ne prikazuje |
| evidence_gate.py | dovoljno dokaza za poglavlje | ima | `lib/academic/evidence-coverage.ts:161` |  |
| evidence_ingest.py | odlomci iz PDF-a | ima | `lib/evidence/ingest.ts:8` |  |
| export_bibliography.py | BibTeX i RIS | nema |  | mali zahvat iz postojećeg popisa izvora |
| extract_comments.py | mentorovi komentari iz .docx-a | ima | `lib/manuscript/mentor-feedback.ts:129` | praćene izmjene ne čita |
| faculty_scale_gate.py, profile_registry.py, profile_resolver.py, profile_rules.py, provenance_report.py, upute_u_profil.py | izrada i spajanje profila | ne pripada |  | profile vodi Lekta; spajanje nacrta je u lib/academic/profile-hint.ts |
| gate.py | sve provjere faze jednom naredbom | djelomično | `lib/agents/gate-verifier.ts:24` | za autopilot; pregled cijelog rada od ovog PR-a na gumb |
| grill_me.py, plan_gate.py, plan_state.py | provjera i stanje plana | ima | `lib/academic/plan-gate.ts:237` |  |
| hr_text.py | rečenice i riječi hrvatskog teksta | ima | `lib/quality/style/text.ts:197` |  |
| jezik.py | jezik rada | djelomično | `lib/quality/lint-scope.ts:6` | vidi jezik.md |
| mentor_feedback_state.py, zamjerke.py | stanje mentorovih primjedbi | djelomično | `lib/manuscript/mentor-feedback.ts:205` | otvorene i riješene bez promjene idu u Pregled rada; nema stanja "djelomično" ni bilješke kako je riješeno |
| mjera.py | trošak lanca | ima | `scripts/cost-per-paper.mjs:5` | interno |
| nalazi_trag.py | koji se nalazi preskaču | nema |  | korisno za gašenje slabih signala |
| napredak.py | stanje rada i trend | djelomično | `lib/manuscript/next-step.ts:21` | sljedeći korak bez zbirnog pokazatelja |
| numeric_semantics.py | značenje brojki iz oznaka | nema |  | vidi numeric_semantics.md |
| originality_check.py, slicnost.py | preklapanje teksta s izvorima | nema |  | korisno: građa izvora već postoji u aplikaciji |
| perspective_map.py | suprotne perspektive prije plana | ima | `lib/server/writing-engine/autopilot-prompts.ts:81` |  |
| pretraga.py | zapis pretrage i plan čitanja | nema |  | važno za pregledne i doktorske radove |
| primjerci.py | mjere obranjenog rada | djelomično | `lib/quality/obranjeni/index.ts:1` | interno |
| provjeri_brojke_u_tekstu.py | brojke koje rad sam izvodi | ima | `lib/quality/numbers/text-claims.ts:131` |  |
| provjeri_engleski.py | Summary prema sažetku | ima | `lib/quality/summary/english.ts:86` | u sučelju od ovog PR-a |
| provjeri_fusnote.py | puni pa skraćeni oblik | ima | `lib/quality/footnotes/check.ts:73` |  |
| provjeri_hks_fzs.py | pravila jedne ustanove nad .docx-om | ne pripada |  | Lekta |
| provjeri_izracune.py | izbor formule | ima | `lib/quality/numbers/calculations.ts:111` |  |
| provjeri_jezik.py | pravopis i gramatika | ima | `lib/language/croatian.ts:32` |  |
| provjeri_literaturu.py | jedinica popisa po stilu | djelomično | `lib/manuscript/reference-list.ts:60` | popis se slaže iz podataka; mehaniku provjerava Lekta |
| provjeri_prikaze.py | rezolucija i omjer slike | nema |  | dio feature/prikazi, dio Lekte |
| provjeri_sazetak.py | sažetak prema radu | ima | `lib/quality/summary/summary.ts:205` | bilo samo interno, u sučelju od ovog PR-a |
| provjeri_vancouver.py | brojčani citati prema popisu | djelomično | `lib/manuscript/citation-check.ts:17` | provjera citata; numeraciju popisa provjerava Lekta |
| provjeri_zamke_proze.py | tihe zamke proze | ima | `lib/quality/style/prose-traps.ts:1` | feature/ritam |
| razina.py | upute razine | ima | `lib/academic/level-registry.ts:203` |  |
| reviewer_simulation.py | leće i pitanja recenzenta | ima | `lib/quality/review/index.ts:274` | novo u ovom PR-u; bez modela |
| revizije.py | prihvaćanje izmjena, redline, sadržaj | ne pripada |  | rad nad .docx-om; prijedlozi u aplikaciji imaju vlastito prihvaćanje |
| rubrika.py | kriteriji ocjenjivanja | djelomično | `lib/quality/rubric.ts:1031` | interno |
| rukopis.py | markdown kao izvor istine | ima | `lib/manuscript/model.ts:87` | rukopis je u uređivaču |
| sigurni_popravci_hr.py | tipografski popravci | ima | `lib/language/croatian.ts:57` | u tekstu, ne u .docx-u |
| source_semantics.py | postojanje i kvaliteta izvora odvojeno | ima | `lib/manuscript/source-verdict.ts:14` |  |
| stanje_init.py | početno stanje | ima | `lib/manuscript/model.ts:87` |  |
| tempo.py | kasni li rad prema roku | djelomično | `lib/project/deadline-reminders.ts:74` | podsjetnici po roku; ne uspoređuje napisano s preostalim danima |
| user_profile.py | navike autora između radova | nema |  | feature/ritam mjeri stil jednog priloženog teksta |
| verify_rewrite.py | prepisivanje ne gubi sadržaj | ima | `lib/quality/verify-rewrite.ts:216` | bez zastavice --epistemic-review (jačanje tvrdnje pri prepisivanju) |
| verify_sources.py | postoji li izvor | ima | `lib/server/sources/discover.ts:8` |  |

## rad-audit

| Izvor | Što radi | Stanje | Dokaz | Napomena |
|---|---|---|---|---|
| references/alati.md, samotest.md, solo_intake.md, PROMJENE.md, zamke.md | upute i dnevnik motora | ne pripada |  | infrastruktura skilla |
| references/lektura.md | lektorski prolaz | ima | `lib/language/croatian.ts:32` |  |
| references/pipeline.md | faze A do G | djelomično | `lib/quality/review/index.ts:75` | sadržajne faze postoje; oblik je Lektin |
| references/typography_hr.md | hrvatska tipografija | ima | `lib/language/rules.ts:4` |  |
| apply_safe_fixes.py | sigurni ispravci | ima | `lib/language/croatian.ts:57` |  |
| audit_all.py, generate_report.py | sve provjere i izvještaj | djelomično | `lib/quality/review/index.ts:274` | pregled u sučelju, bez izvoza izvještaja |
| brojke_iz_rasprave.py | brojka iz Rasprave postoji u Rezultatima | ima | `lib/quality/numbers/discussion-numbers.ts:72` | po poglavlju u autopilotu; u cijelom radu samo interno |
| check_citations.py, check_citations_authoryear.py | citati prema popisu | djelomično | `lib/manuscript/reference-list.ts:60` | necitirani i nepovezani izvori; citatna mehanika je Lektina |
| check_fields.py, provjeri_metapodatke.py | polja i metapodaci .docx-a | ne pripada |  | Lekta; izvoz upisuje samo naziv proizvoda (docx-document.ts, creator) |
| check_hipoteze.py | svaka hipoteza ima presudu | ima | `lib/quality/numbers/hypotheses.ts:47` | različite presude po poglavljima od ovog PR-a |
| check_overlap.py, parafraza.py | doslovno preklapanje i stupanj parafraze | nema |  | vidi originality_check.py |
| check_placeholders.py | radne oznake | ima | `lib/agents/autopilot-checks.ts:270` |  |
| check_reference_exists.py | postoji li jedinica | ima | `lib/server/sources/discover.ts:8` |  |
| check_repetition.py | ponavljanje i ritam | ima | `lib/quality/style/repetition.ts:41` | feature/ritam |
| check_statistika.py | statistički opis prema p | ima | `lib/quality/numbers/statistics.ts:83` |  |
| check_tablice.py | zbrojevi u tablici | ima | `lib/quality/numbers/tables.ts:69` |  |
| check_tvrdnja_izvor.py | brojka postoji u citiranom izvoru | ima | `lib/quality/claims/number-in-source.ts:121` |  |
| check_typography.py | tipografija | ima | `lib/language/rules.ts:4` |  |
| check_uputnice.py | pozivi na prikaze | ima | `lib/manuscript/displays.ts:70` |  |
| common.py, extract_text.py, katedra_adapter.py, osvjezi_contract.py, engine_contract.json, domains | zajednički kod i ugovor | ne pripada |  | infrastruktura |
| cross_check.py, mapa_izvora.py, inventar_tvrdnji.py | tvrdnje prema izvorima | ima | `lib/manuscript/citation-check.ts:14` |  |
| numbers_inventory.py | sukobi vrijednosti | ima | `lib/quality/numbers/inventory.ts:270` |  |
| propagacija.py | vrijednost ispravljena samo na jednom mjestu | djelomično | `lib/quality/numbers/propagation.ts:112` | preneseno, ali još nije u sučelju; tekst prema tablici provjerava lib/empirical/text-numbers.ts |

## rad-docx

| Izvor | Što radi | Stanje | Dokaz | Napomena |
|---|---|---|---|---|
| references (brojke, polja, postupak, prikazi, zamke, ciljane_izmjene, delivery_integrity, PROMJENE) i sheme | postupak izgradnje .docx-a | djelomično | `lib/manuscript/docx-document.ts:22` | izvoz slaže dokument; dokaz ispravnosti daje Lekta; prikazi u feature/prikazi |
| gradi.py, izmjeri.py, sadrzaj.py | prijelom do fiksne točke, mjerenje PDF-a | ne pripada |  | polja osvježava Word; mjerenje otiska nije posao preglednika |
| arhiva.py, shema.py, inventar_paketa.py, delivery_integrity.py, priprema_slanja.py | ispravnost .docx paketa | ne pripada |  | Lekta |
| ciljane_izmjene.py | izmjena postojećeg .docx-a | ne pripada |  | Lekta radi popravke oblika |
| prikazi.py, prikazi_word.py | nedjeljivi i uređivi prikazi | djelomično | `lib/manuscript/displays.ts:9` | feature/prikazi |
| provjeri_povratak.py | što je autor promijenio u Wordu | nema |  | vidi povratak.md |
| provjeri_predaju.py | završna provjera | djelomično | `app/pisi/components/docx-export-dialog.tsx:64` | sadržajne napomene; oblik Lekta |
| provjeri_reference.py | brojevi stranica prema otisku | ne pripada |  | Lekta |

## fpzg-diplomski

| Izvor | Što radi | Stanje | Dokaz | Napomena |
|---|---|---|---|---|
| references/grafikoni.md, stil_grafikona.py | boje i grafikoni u tisku | djelomično | `lib/manuscript/charts.ts:13` | feature/prikazi |
| references/kucni-stil.md, struktura.md | kućni stil i redoslijed dijelova | ima | `lib/server/writing-engine/faculties/fpzg.ts:12` |  |
| references/replikacija.md, provjera_predlozak.py | neovisna provjera brojki | nema |  | vidi replikacija-pspp |
| references/stranice-i-izvori.md | stranica citata i nedostupan izvor | ima | `lib/academic/markers.ts:8` |  |
| references/zakrpe-katedra.md | dnevnik kvarova | ne pripada |  | infrastruktura |
| build_docx.py, gradi.sh, graditelj.sh, sastavi.py | izgradnja .docx-a | djelomično | `lib/manuscript/docx-document.ts:22` | zajednički izvoz prema profilu |
| provjeri_prikaze.py | lome li se prikazi | ne pripada |  | Lekta |
| provjeri_stil.py | interpunkcijski tikovi | ima | `lib/quality/style/repetition.ts:41` | feature/ritam |

## replikacija-pspp

| Izvor | Što radi | Stanje | Dokaz | Napomena |
|---|---|---|---|---|
| references (konfiguracija, nacela, okruzenje), replikacija.schema.json | kako se brojke ponavljaju drugim programom | djelomično | `lib/server/writing-engine/paper-spec/research-kind.ts:8` | načelo da se ništa ne izmišlja vrijedi; okruženje je lokalno |
| pspp_replikacija.py | izračun u PSPP-u | nema |  | preglednik ne pokreće PSPP; moguć izvoz sintakse i podataka uz lib/empirical/stats |
| prilog_replikacija.py | prilog s usporedbom | nema |  | ovisi o prethodnom |

## Sljedećih deset po vrijednosti

1. Preklapanje teksta s građom izvora (`originality_check.py`, `check_overlap.py`): odlomci izvora već su u aplikaciji, pa se doslovno prepisivanje može otkriti prije predaje.
2. Usporedba vraćenog Worda s izvezenim (`provjeri_povratak.py`, `povratak.md`): što je student ili mentor promijenio i jesu li citati i brojke ostali.
3. Prepoznavanje citata bez zareza ispred godine, npr. "(Has i Knežević 2024, str. 12)", u zajedničkom parseru (`citation_dialects.py`): danas takvo poglavlje izgleda kao da nema citata.
4. Odgovori za obranu i tempirani govor (`obrana.md` §2 i §3): po pitanju tvrdnja, mjesto u radu, ograda; oko 110 riječi u minuti.
5. Mentorova primjedba sa stanjem "djelomično" i bilješkom kako je riješena (`zamjerke.py`), uz praćene izmjene iz Worda (`revizije.md`).
6. Pojačana tvrdnja pri prepisivanju (`verify_rewrite.py --epistemic-review`): prijedlog koji "povezano je" pretvori u "uzrokuje" traži pregled.
7. Zapis pretrage literature i plan čitanja (`pretraga.py`): baze, upiti, broj pogodaka i razlog isključivanja za metodologiju preglednih i doktorskih radova.
8. Brojke ispravljene samo na jednom mjestu (`propagacija.py`): modul postoji, treba ga spojiti s natpisima i tablicama u Pregledu rada.
9. Tempo prema roku (`tempo.py`): napisano prema planu i preostalim danima, umjesto samih podsjetnika.
10. Izvoz izvora u BibTeX i RIS (`export_bibliography.py`).
