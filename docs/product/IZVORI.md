# Izvori bez halucinacija (val A: otkrivanje + otvoreni puni tekst)

Odluka vlasnika (Daniel, 2026-12-11). Pravilo: AI nikad ne izmišlja izvor ni njegove metapodatke.
Izvori dolaze samo iz stvarnih odgovora API-ja registara; metapodaci samo iz registara.
Katedra ovdje ne provjerava formu dokumenta (to je Lekta) i ne ocjenjuje sadržaj.

Kod: `lib/server/sources/**` (samo server), rute `app/api/sources/**`.

## Tok

1. **Plan** (`resolvePaperSpec(...).researchPlan`): poredane baze, sjemena upita hr/en, kriteriji.
2. **Pretraga** `discoverSources({ spec, topic, extraQueries?, limit })`: baze redom po planu, najviše 4 upita
   po bazi (hr/en naizmjence, pa dodatni). Ime baze iz plana preslikava se na konektore
   (`connectorsForDatabase`); baza bez konektora (npr. katalog NSK, Scopus) dobiva redak `skipped` i ručnu
   uputu. Ručno se ništa ne "pogađa".
3. **Normalizacija** u `SourceCandidate` (id = `doi:<doi>` ili `<provider>:<id>`; autori, godina, venue, tip,
   DOI, url, oaPdfUrl, sažetak, jezik, citedBy, provider[], peerReviewed, retrievedAt; neobavezno prva stranica
   članka iz Crossref `page` ili OpenAlex `biblio.first_page`, koja ide u izvor rada kao `firstPage` za FPZG
   pravilo stranice tvrdnje iz sažetka).
4. **Dedupe**: DOI, zatim normalizirani naslov + godina (razlika do 1); zapisi se spajaju (unija providera,
   najveća citiranost, duži sažetak). Preprint ostaje nerecenziran i nakon spajanja.
5. **Filtri iz kriterija plana**: prozor godina ("zadnjih N godina"), jezik hr/en (nepoznat jezik prolazi),
   obvezna godina i autor (osim propisa, izvješća, podataka). Temeljni rad s dokazom citiranja i osnivački
   ugovor EU nisu vezani prozorom godina (stari su po naravi).
5a. **Presuda o relevantnosti** (`concepts.ts`, odluka vlasnika 2026-12-12: 0 % nerelevantnih izvora u radu).
   Iz teme i pitanja izvlače se pojmovne skupine (rječnik struke s hrvatskim i engleskim oblicima; bez rječnika
   razlikovni pojmovi teme s engleskim oblikom iz glosara). Opće riječi ("security", "state", "politika") nikad
   nisu pojam. Rad je **relevantan** samo kad u naslovu ima jak pojam teme i uz njega glavni pojam ili drugi pojam
   jezgre, a naslov je usmjeren na temu (bar 30 % sadržajnih riječi naslova su pojmovi teme, ili kratak naslov s
   glavnim pojmom). Djelomičan pogodak ide na popis **"možda relevantno"** (`maybe`), koji nikad ne ulazi u rad
   sam; student ga može dodati. Svaki izvor nosi `relevanceReason`. Kad relevantnih ima manje od minimuma, popis
   je kraći, `meetsMinSources=false` i autopilot staje; nema dopune sumnjivima.
5b. **Temeljni radovi** (`classics.ts`, paket: snowball unatrag vodi prema temeljnim tekstovima): OpenAlex
   `title_and_abstract.search.exact` za glavni pojam, sortirano po citiranosti, bez godišnjeg filtra; (1)
   najcitiraniji s pojmom u naslovu, (2) zajedničko citiranje: reference koje citira bar 10 % (najmanje 3) tih
   radova, s pojmom teme ili teorije integracije u naslovu. Zajamčeno do max(3, šestina popisa) mjesta. Nijedan
   naslov nije upisan.
5c. **Hrvatski radovi**: Hrčak nema API za pretragu (provjereno 2026-12-12: `https://hrcak.srce.hr/oai/` odgovara
   na OAI-PMH `Identify`, ali OAI-PMH služi za skupljanje po skupovima i datumima, ne za upit; `robots.txt`
   zabranjuje `/pretraga*` svim agentima; `/api` vraća 404). Zato nema Hrčak konektora; pojmovni hrvatski upiti
   idu u OpenAlex s filtrom `language:hr` (OpenAlex indeksira hrvatske časopise i repozitorije).
5d. **Primarni izvori EU** (`primary.ts`): za prepoznato područje politike (npr. ZVSP) katalog osnivačkih
   ugovora po CELEX broju (UEU `12016M/TXT`, UFEU `12016E/TXT`) s člancima kao lokatorima. Bez mrežnog dohvata:
   EUR-Lex automatskom klijentu vraća WAF izazov (HTTP 202 bez tijela, provjereno 2026-12-12) koji Katedra ne
   rješava, a web servis i Cellar u registru politika izvora (`lib/empirical/source-policy.ts`) nisu dopušteni.
   Priopćenja Vijeća, Strateški kompas (ESVD) i ostali akti su samo ručne poveznice: uvjeti automatskog dohvata
   za consilium.europa.eu i eeas.europa.eu nisu provjereni, pa za njih nema retka u registru.
6. **Bodovanje** (deterministički, bez modela): 0.5 relevantnost (preklapanje tokena teme s naslovom 0.7 i
   sažetkom 0.3), 0.15 svježina, 0.15 citiranost (log), 0.1 recenzirano, 0.1 OA PDF. Prag relevantnosti 0.1
   (kandidat bez ikakve veze s temom otpada).
7. **Mješavina**: `sourceMix` iz specifikacije (najveći ostatak), minimum `minSources.total`. Što registri ne
   pokrivaju (knjige, propisi) ostaje manjak i vidi se u `mix.shortfall` i `warnings`; ne popunjava se
   izmišljenim izvorima.
8. **Zapis pretrage** (`coverage`): po bazi, konektoru i upitu: `hits`, `passedFilters`, `kept`, status
   (`ok|error|skipped|manual`), greška, ručna poveznica. Služi za odjeljak o metodologiji (doktrina: zapis
   pretrage). Greška registra nikad ne ruši pretragu, ali se vidi u upozorenjima.

Peer review: `peerReviewed` je true samo za tip članak/konferencija iz časopisa (OpenAlex `source.type=journal`,
Crossref `journal-article`, S2 JournalArticle, PubMed, DOAJ). Preprinti (OpenAlex/Crossref `posted-content`,
arXiv, Europe PMC PPR) su uvijek false. CORE je uvijek false (agregira repozitorije). To je procjena iz
registra, ne dokaz recenzije; student ju potvrđuje.

## Konektori

| Konektor | Što daje | Trošak | Ključ/e-pošta | Napomena |
|---|---|---|---|---|
| OpenAlex | pretraga radova, sažetak (inverzni indeks), OA url, citiranost | besplatno uz dnevni budžet | `OPENALEX_API_KEY` preporučen (zaglavlje `Authorization: Bearer`) | od veljače 2026. `mailto` se ignorira; bez ključa mali dnevni budžet po IP-u |
| Crossref | pretraga + provjera DOI-ja | besplatno | `KATEDRA_CONTACT_EMAIL` (polite pool) | OA url se ne uzima iz Crossrefa |
| Semantic Scholar | pretraga, sažetak, openAccessPdf | besplatno | `SEMANTIC_SCHOLAR_API_KEY` neobavezan | bez ključa strogo ograničenje; razmak 1.1 s |
| PubMed | esearch, esummary, efetch (sažetci) | besplatno | `NCBI_API_KEY` neobavezan, e-pošta preporučena | booleovi upiti prolaze neizmijenjeni |
| Europe PMC | pretraga, OA PDF za PMC | besplatno | ne | PMC PDF samo kad je `isOpenAccess=Y` |
| Unpaywall | OA lokacija po DOI-ju, licenca, verzija | besplatno | `KATEDRA_CONTACT_EMAIL` OBVEZAN (uvjet usluge) | bez e-pošte se ne zove |
| CORE | pretraga, downloadUrl | besplatno uz ključ | `CORE_API_KEY` OBVEZAN | bez ključa preskočen (redak `skipped`) |
| DOAJ | članci iz OA časopisa | besplatno | ne | fulltext poveznica je stranica, ne nužno PDF |
| Hrčak | RUČNO | n/a | n/a | OAI-PMH postoji (`/oai/`, provjereno 2026-12-12), ali bez pretrage po upitu; `/pretraga*` zabranjen u robots.txt; hrvatski radovi preko OpenAlexa (`language:hr`) |
| EUR-Lex | KATALOG + RUČNO | n/a | n/a | ugovori EU po CELEX broju za prepoznato područje (bez dohvata, WAF izazov); ostalo ručna poveznica + `eurlexCelexUrl` |
| Narodne novine | RUČNO | n/a | n/a | uvjeti korištenja za strojno preuzimanje nisu potvrđeni: bez scrapinga, samo početna poveznica |
| Eurostat, DZS, Eurobarometar | RUČNO (poveznica na podatke) | n/a | n/a | podaci se citiraju kao skup podataka s datumom preuzimanja |

Svi pozivi: samo server, timeout 12 s (vrijedi i za čitanje tijela), ograničenje veličine odgovora (JSON 2 MB),
razmak između poziva po konektoru zajednički za sve zahtjeve instance, User-Agent `Katedra/1.0 (... mailto:<KATEDRA_CONTACT_EMAIL>)`.

## Otvoreni puni tekst (`fetchOpenFullText`, `ingestOpenFullText`)

- Lokacije samo iz registara OA: Unpaywall (ako ima e-poštu), OpenAlex, Europe PMC, CORE (ako ima ključ), a
  za pozivatelja iz servera i `candidate.oaPdfUrl`. Ruta `/api/sources/fetch` prima SAMO DOI i
  `oaPdfUrl` klijenta ignorira (`trustCandidateUrl: false`), da ruta ne postane otvoreni proxy.
- Nema zaobilaženja plaćenih zidova, nema sjenovitih knjižnica, nema prijave na izdavače. Zatvoren pristup
  daje `not_open_access`.
- PDF najviše 20 MB (provjera zaglavlja `content-length` i brojanje toka), `content-type` mora biti PDF ili
  octet-stream, a sadržaj mora počinjati s `%PDF-`.
- Izvan API domena (Unpaywall, OpenAlex, Europe PMC, CORE) poštuje se `robots.txt` (grupa `katedra`, pa `*`);
  nedostupan robots.txt (osim 404/410) znači "ne dohvaćaj". Provjera vrijedi za svaki skok preusmjeravanja.
- Zaštita od SSRF-a: samo http(s) na standardnim vratima, bez privatnih/lokalnih adresa i IP literala v6,
  provjera se ponavlja nakon svakog preusmjeravanja (najviše 4). Uz to se adresa provjerava pri spajanju
  (`safe-fetch.ts`, `lookup` veze): ime koje se razrješava u privatnu, link-local, CGNAT, ULA ili IPv4-mapped
  adresu se odbija, a veza ide točno na provjerenu adresu (bez DNS rebindinga).
- Zapisuje se licenca, `oaStatus` (Unpaywall: gold/green/hybrid/bronze), verzija i način pronalaska.
  "Besplatno za čitanje" nije isto što i "slobodno za daljnju uporabu": licenca se prikazuje studentu.
- Ekstrakcija: pdfjs radi u izoliranoj niti (`lib/materials/extraction-worker.mjs`, vrsta `pdf-items`,
  12 s, ograničena memorija), jer unutar Next bundlea rute pada (DOMMatrix, "fake worker"). Odlomke slaže
  `recordFromPdfPages` iz `lib/evidence/ingest`, isti kod kao u pregledniku; odlomci imaju tiskane oznake
  stranica (`pageKind: printed`) ili fizičke brojeve. `sourceId` je stabilan po DOI-ju.
- Ograničenje: **server ništa ne pohranjuje** (nema tablice; nema produkcijskog DDL-a u Katedri). Ruta vraća
  `EvidenceSourceRecord` klijentu, koji ga sprema kroz postojeći evidence store. Na serveru je granica
  1 MB teksta po izvoru i najviše 2 DOI-ja po zahtjevu (odgovor funkcije ima gornju granicu veličine).

## AI kuke (sučelja, model dolazi kasnije)

- `expand(request) => string[]`: proširenje upita. Prihvaća se samo kratki tekst bez adresa; ide u registre
  kao upit, nikad kao izvor.
- `screen(request) => [{ id, verdict: yes|maybe|no, reason }]`: ocjena relevantnosti (uloga `checks`, Haiku;
  upit i strogo parsiranje u `screen-prompt.ts`, kandidati su ograda podataka). Odgovor se validira: ID-ovi koji
  nisu u danom popisu, nepoznati verdikti i duplikati se odbacuju. U rad ide samo izvor koji je relevantan po
  pojmovima I koji model prihvati (`yes`) s razlogom; `maybe`, `yes` bez razloga i neocijenjeni idu na "možda",
  `no` ispada. Model ne može dodati izvor ni izmijeniti metapodatak. Pad kuke ostavlja upozorenje i strogu presudu.
- Ruta ih još ne prosljeđuje (nema puta naplate, pa ni LLM poziva): u produkciji vrijedi stroga deterministička
  presuda. Benchmark (`--provider=datoteke`) koristi oba koraka (`upiti`, `probir`) i sprema skup kandidata
  (`izvori/<id>.bazen.json`) da zahtjev za probir bude isti pri nastavku.

## API

`POST /api/sources/discover` `{ projectId, topic, discipline, workType: 's'|'z'|'d', researchQuestion?: string[<=500], extraQueries?: string[<=5], limit?: 1..60 }`
vraća `{ candidates, coverage, mix, queries, filters, meetsMinSources, minSources, warnings, retrievedAt, projectId }`.
Prijava, isti origin, projekt pripada korisniku, ograničenje 6/min i 1 istodobno po korisniku (u memoriji
instance). Specifikaciju (`PaperSpec`) server gradi sam iz teme, struke i vrste rada; profil fakulteta se ne
šalje, pa minimum izvora dolazi iz struke (`provenance` = `struka`).

`POST /api/sources/fetch` `{ projectId, dois: string[1..2] }` vraća `{ results: [{ doi, ok, record?, openAccess?, code? }] }`.
Kodovi: `not_open_access`, `too_large`, `wrong_content_type`, `robots_disallowed`, `forbidden_url`,
`fetch_failed`, `deadline`, `unreadable`, `ingest_failed`. Ograničenje 4/min i 1 istodobno po korisniku, najviše
3 istodobna dohvata po instanci (`busy` daje 429); zajednički rok 40 s za sve DOI-je u zahtjevu.

Kandidat se u rukopis pretvara kroz `candidateToManuscriptSource` (`verified: false` dok student/Lekta ne potvrde).

## Izvori u autopilotu i u Literaturi

- Autopilot u pregledniku (`use-chat-live-writing.ts`, korak "Izvori", `source-stage.ts`): nakon plana zove
  `/api/sources/discover` s naslovom rada, istraživačkim pitanjem iz plana, strukom i vrstom rada. Upiti su
  deterministički (ruta nema put naplate, pa nema sirenja upita modelom). Pronađeni izvori prikazuju se u studiju
  ("Pronađeni izvori") i student ih u kratkom prozoru (8 s, gumb "Nastavi s ovim izvorima") može ukloniti; ostali
  ulaze na popis rada (porijeklo registar, sažetak, časopis, vrsta). Zatim se za najviše 6 izvora s DOI-jem zove
  `/api/sources/fetch` (po 2 DOI-ja), a odlomci se spremaju u lokalni evidence store pod id-om izvora iz rada.
- Prag: s 0 izvora, ili s manje od `minSources` koji vraća ruta, korak staje s porukom i nijedno poglavlje se ne
  piše (ponovni pokušaj nakon dodavanja izvora u Literaturi).
- Pisanje poglavlja šalje `context.evidence`: najbolji odlomci za dio (`sectionEvidence` u `lib/evidence/snapshot.ts`),
  samo izvora s popisa rada, najviše 3 po izvoru, unutar granica zahtjeva (40 odlomaka, 12 000 znakova), najbolji
  odlomak svakog izvora prvi. Popisi literature iz PDF-a nisu dokaz.
- Autopilot na serveru: korak izvora radi se u pregledniku prije predaje serveru, pa server dobiva rukopis s
  izvorima (metapodaci i sažeci). Odlomci punog teksta na serveru još nisu dostupni (nema pohrane na serveru).
- Literatura u projektu: panel "Pronađeni izvori" (pretraga po naslovu rada, "Dodaj u rad" s dohvatom punog teksta,
  "Ukloni") s istim oznakama porijekla kao uputa modelu (`lib/manuscript/source-provenance.ts`).
- Benchmark (`scripts/evals/obranjeni.mjs`, `--puni-tekst=N`): isti dohvat (`ingestOpenFullText`, samo DOI) i isti
  odabir odlomaka; izvješće bilježi izvore s odlomcima i odlomke poslane uz poglavlja.

## Što je ručno ili nije napravljeno

Hrčak, EUR-Lex, Narodne novine, Eurostat/DZS, katalog NSK, sudska praksa, HUDOC, institucijske baze (Scopus, WoS,
JSTOR, IEEE, ACM): ručno. arXiv/SSRN nemaju vlastiti konektor (preprinti dolaze preko OpenAlex/S2/Crossref).
Knjige se slabo pokrivaju (OpenAlex/Crossref imaju neke monografije; katalozi nisu spojeni), pa `mix.shortfall.books`
će često biti pozitivan. Dohvat punog teksta za kandidate bez DOI-ja nije u ruti. Distribuirano ograničenje
učestalosti i trajna pohrana odlomaka na serveru nisu dio vala A.
