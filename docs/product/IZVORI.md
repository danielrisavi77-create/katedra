# Izvori bez halucinacija (val A: otkrivanje + otvoreni puni tekst)

Odluka vlasnika (Daniel, 2026-12-11). Pravilo: AI nikad ne izmišlja izvor ni njegove metapodatke.
Izvori dolaze samo iz stvarnih odgovora: rezultata web pretrage alata providera (poveznica mora biti među stvarnim
rezultatima) i API-ja registara; metapodatke potvrđuju registri, a nepotvrđeni nose vidljivu napomenu.
Katedra ovdje ne provjerava formu dokumenta (to je Lekta) i ne ocjenjuje sadržaj.

Kod: `lib/server/sources/**` (samo server), rute `app/api/sources/**`.

## Web pretraga modelom: prvi put do izvora (odluka vlasnika 2026-12-12)

"Kako ChatGPT i Claude traže izvore": model sam pretražuje web serverskim alatom providera, a registri su
SEKUNDARNI. Redoslijed koraka izvora u autopilotu (`source-stage.ts`):

1. `source_concepts` (pojmovi teme, kao i prije).
2. `source_web_search` kroz `/api/chat` (naplaćeno, uloga `checks`, `claude-haiku-5-5`): Anthropic Messages API s
   alatom `web_search_20250305`, `max_uses` 5, `blocked_domains` i `user_location` HR (`lib/server/sources/web-search.ts`).
   Uputu gradi server iz teme, pitanja, pojmova, struke i jezika (ograda podataka; i sadržaj rezultata pretrage je
   podatak, nikad uputa). Model traži najprije hrvatsku literaturu (Hrčak, repozitoriji i Dabar za ocjenske radove,
   Narodne novine, EUR-Lex), zatim međunarodne recenzirane radove, i vraća strogi JSON (`kandidati`: url, naslov,
   autori, godina, izvor, doi, jezik, vrsta `clanak|knjiga|poglavlje|pravni_akt|ocjenski_rad|izvjestaj|ostalo`, zašto).
3. **Provjera na serveru prije ijednog bajta prema klijentu**: ruta ne prosljeđuje tekst modela; skuplja stvarne
   rezultate alata iz toka (blokovi `web_search_tool_result`) i propušta samo kandidata čija je poveznica među njima
   (usporedba bez sheme, `www.`, fragmenta i završne kose crte; put i upit doslovno). U odgovoru je poveznica iz
   rezultata, nikad modelova. Odbijaju se: izmišljena ili prepravljena poveznica, blokirana domena (i kad je alat
   vrati), duplikat, višak preko 12; polja izvan oblika se ignoriraju, nepoznata vrsta postaje `ostalo`. Naslov je
   modelov samo kad se slaže s naslovom rezultata (bar 60 % riječi), inače naslov rezultata. Klijent dobiva jedan
   okvir `{ hits, rejected, searches, queries }` (`lib/manuscript/source-web.ts`, strogo čitanje i na klijentu).
4. `/api/sources/discover` prima pogotke u `web` i potvrđuje ih u registrima, deterministički
   (`lib/server/sources/web-resolve.ts`): Hrčak poveznica (`/<id>` ili `/clanak/<id>`) iz lokalnog indeksa, inače
   OAI-PMH `GetRecord` po identifikatoru `oai:hrcak.srce.hr:<id>` (robots.txt dopušta `/oai`; `/pretraga` se nikad ne
   dira; najviše jedan zahtjev u sekundi); DOI iz poveznice (doi.org, izdavač) ili modelov DOI u Crossrefu, s tim da
   modelov DOI vrijedi samo kad se naslov zapisa slaže s naslovom pogotka (80 % u oba smjera); inače OpenAlex po
   naslovu (isti naslov, godina ±1). Potvrđeni kandidat nosi metapodatke registra i porijeklo `['web', <registar>]`.
   Nepotvrđeni (npr. ocjenski rad u repozitoriju, stranica propisa) ima id `web:<domena>:<sažetak>`, naslov i
   poveznicu iz rezultata pretrage, modelove autore i godinu uz napomenu "Pronađeno web pretragom modela: autore i
   godinu nije potvrdio nijedan registar, provjeri ih na poveznici." i oznaku porijekla "pronađeno web pretragom
   (metapodaci nisu potvrđeni u registru)" (`source-provenance.ts`, isti tekst u uputi modelu i sučelju). Neprovjeren
   DOI nikad ne ulazi u id ni u polje DOI.
5. Web pogoci idu u isti skup kao kandidati registara: isti dedupe (registar ima prednost u metapodacima, napomena o
   nepotvrđenom otpada kad ga i registar vrati), isti filtri, ista presuda o relevantnosti po pojmovima teme (5a), a
   u poretku imaju prednost (`WEB_PRIORITY_BONUS`). Registri i dalje pretražuju: dopunjuju popis do najmanjeg broja
   izvora struke i sami nose pretragu kad web pogodaka nema (pad, nema Anthropic ključa, simulacija bez pogodaka).
6. `source_screen` (probir modelom) i dalje je obvezan za svakog kandidata, i web i registra: u rad ulazi samo "da"
   s razlogom (PR 134). Puni tekst nakon toga samo za prihvaćene izvore s DOI-jem (postojeći put, pristojno).

Pad web pretrage nije kraj koraka: korak nastavlja s registrima i student vidi napomenu "Web pretraga izvora nije
uspjela; izvori su traženi samo u registrima." Simulacija na stagingu daje tri deterministička pogotka na rezerviranoj
domeni `simulacija.katedra.invalid` s oznakom `[SIMULACIJA]` (nikad mreža, nikad registar); u produkciji je simulacija
odbijena kao i ostatak simuliranog providera (`simulation-policy.mjs`).

Zašto `blocked_domains`, ne `allowed_domains`: popis dopuštenih bi za svaku struku izostavio legitimne izdavače i
časopise, a blokada uklanja ono što nikad nije izvor rada: seminarske i esejske stranice (studocu, coursehero, chegg,
scribd, bartleby, ukessays, ivypanda, maturski.org...), kopije bez provjerljivog izdanja (academia.edu,
researchgate.net), enciklopedije i wikiji, društvene mreže i blog platforme. Popis je ASCII, bez zvjezdice u domeni
(pravila alata), poddomene su uključene; server ga primjenjuje i nakon odgovora. Hrčak, repozitoriji, Dabar,
narodne-novine.nn.hr, eur-lex.europa.eu i izdavači imaju prednost kroz uputu, ne kroz popis. Tvornice radova
(paper mills) i predatorski časopisi nemaju pouzdan popis domena: hvataju ih presuda po pojmovima i probir.

Alat `web_fetch` namjerno nije uključen: cijela stranica ulazi u kontekst (skupo), a metapodatke deterministički i
provjerljivo daju registri (Hrčak OAI, Crossref, OpenAlex). Dinamičko filtriranje (`web_search_20260209`, kod u code
execution) također nije uključeno: rezultati tada ne dolaze kao `web_search_tool_result` blokovi, pa provjera
poveznica ne bi imala na čemu raditi. Drugi provideri (OpenAI, Gemini) imaju vlastite alate pretrage s drugim oblikom
odgovora i cijenom: zadatak ide samo na prvi Anthropic model lanca `checks`, bez prelaska na Sonnet ili Gemini (ruta
filtrira lanac; adapter drugom provideru s alatom vraća `unsupported` bez mrežnog poziva). Dodavanje drugog providera
traži vlastiti sakupljač rezultata i iste testove.

Naplata i trošak: vidi `docs/product/MODELI_I_TROSAK.md` ("Web pretraga modelom").

### Što pojednostavljenje čini suvišnim (kandidati za kasnije uklanjanje, ne u ovom PR-u)

Ništa od registara nije obrisano. Kad živo mjerenje potvrdi da web pretraga daje dovoljno relevantnih izvora po
struci, mogu otpasti ili se smanjiti: korak temeljnih radova (`classics.ts`: pragovi najcitiranijih i zajedničko
citiranje), `ensureClassics`, `ensureTheoryShare` i dio `ensureLanguageShare` (web pretraga već traži hrvatsku
literaturu i temeljne radove), petlja hrvatskih upita u OpenAlexu (`hr|sh`) i Crossrefu, broj upita po bazi
(`maxQueriesPerDatabase` 8), proširenje upita modelom (`expand.ts`, nikad uključeno u produkciji) i ručni
konektori (EUR-Lex, Narodne novine, data-link) kao "poveznica za ručnu pretragu" za teme koje web pretraga pokriva.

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
   Iz teme i pitanja izvlače se pojmovne skupine s hrvatskim i engleskim oblikom, iz tri izvora redom:
   (1) rječnik struke (politologija i europske studije, `CONCEPT_VOCABULARY`); (2) pojmovi koje predlaže model
   (zadatak `source_concepts`, vidi "Probir modelom"), koji vrijede SAMO nakon determinističke provjere
   (`validateProposedConcepts`): svaka sadržajna riječ hrvatskog oblika mora korijenom biti u temi ili pitanju, a
   svaka riječ engleskog oblika mora biti u temi ili pitanju, prijevod iz glosara struke (riječ ili višerječni pojam
   iz teme, npr. "pravo na zaborav" -> "right to be forgotten") ili srodnica riječi teme (isti korijen od 5 slova,
   npr. inflacija/inflation, autoenkoder/autoencoder); pojam koji je već pojam rječnika se preskače, a opća riječ
   nije jak pojam; (3) bez oba: razlikovni pojmovi teme s engleskim oblikom iz glosara, uključujući višerječne pojmove
   (`glossaryPhrases`: npr. "strojno učenje" -> "machine learning", "primarna zdravstvena zaštita" -> "primary health
   care"). Glosar pokriva i ekonomiju, pravo, medicinu i tehniku. Opće riječi ("security", "state", "politika") nikad
   nisu pojam. Rad je **relevantan** samo kad u naslovu ima jak pojam teme i uz njega glavni pojam ili drugi pojam
   jezgre, a naslov je usmjeren na temu (bar 30 % sadržajnih riječi naslova su pojmovi teme, ili kratak naslov s
   glavnim pojmom). Djelomičan pogodak ide na popis **"možda relevantno"** (`maybe`), koji nikad ne ulazi u rad
   sam; student ga može dodati. Svaki izvor nosi `relevanceReason`. Kad relevantnih ima manje od minimuma, popis
   je kraći, `meetsMinSources=false` i autopilot staje; nema dopune sumnjivima.
5b. **Temeljni radovi** (`classics.ts`, paket: snowball unatrag vodi prema temeljnim tekstovima): OpenAlex
   `title_and_abstract.search.exact` za glavni pojam, sortirano po citiranosti, bez godišnjeg filtra, ali samo iz
   OpenAlex domene struke rada (`primary_topic.domain.id`, `DISCIPLINE_DOMAINS`: društvene, ekonomija i pravo 2,
   medicina 4, tehnika 3; bez toga "inflation" za ekonomsku temu daje kozmologiju, snimljeno 2026-12-12).
   (1) najcitiraniji s pojmom u naslovu, (2) zajedničko citiranje: reference koje citiraju radovi o pojmu. Isti rad u
   više izdanja (npr. Hoffmann "Obstinate or Obsolete?" 1998, 2006, 2019) zbraja se po djelu (prvi autor i glavni
   naslov) prije praga, a zapis djela je najranije izdanje u registru s napomenom o ostalima (`registryNote`). Prag:
   6 % radova o pojmu kad je pojam teme u naslovu, 8 % kad je za temu o EU u naslovu samo Europa (klasici
   integracije); bez ikakvog sidra u naslovu rad nije temeljni. Zajedničko citiranje ima prva tri mjesta, zatim
   naizmjence s najcitiranijima. Temeljni rad nosi `foundational: true`: prozor godina za njega ne vrijedi ni u
   filtru ni u probiru modelom (vidi dolje). Nijedan naslov nije upisan.
5b'. **Knjiga koju OpenAlex vodi kao prikaz knjige** (`isMislabelledBook`, snimka `openalex-book-review-mislabel.json`):
   Moravcsik "The Choice for Europe" u OpenAlexu je `book-review` (zapis prikaza u Choice Reviews, 648 citata). Zapis
   vrste `book-review` je knjiga kad je citiran bar 100 puta, a naslov nema oznaku prikaza ("review", "symposium",
   "prikaz"...) ni ime autora na početku ("Andrew Moravcsik, The Choice..."). DOI i časopis zapisa pripadaju prikazu
   pa se ne preuzimaju; godina je iz registra (može biti godina prikaza) i izvor nosi napomenu da se godina i
   nakladnik provjere u katalogu. Pravi prikazi ostaju prikazi. Ograničenje: radovi o intergovernmentalizmu u
   OpenAlexu ne citiraju taj zapis (`referenced_works`), pa ga korak temeljnih radova ne nalazi; ulazi samo kad ga
   vrati pretraga.
5c. **Hrvatski radovi**: pojmovni hrvatski upiti idu u OpenAlex s filtrom `language:hr|sh` (OpenAlex hrvatske radove
   često vodi kao srpskohrvatske, npr. Špehar 2011 u Političkoj misli) i u Crossref (časopisi s Hrčka imaju DOI-je
   preko Srca), kad plan ima te registre. Hrčak nema API za pretragu: `robots.txt` (provjereno 2026-12-12) zabranjuje
   `/pretraga*` svim agentima, a `/oai/` je dopušten; OAI-PMH (`Identify`, `ListSets` po časopisu `journal:<n>`)
   služi za skupljanje, ne za upit. Skupljanje metapodataka u indeks na serveru NIJE napravljeno: politika Hrčka
   (https://hrcak.srce.hr/en/politike) dopušta ponovnu uporabu metapodataka uz poveznicu i navod "HRČAK - Portal of
   Croatian scientific and professional journals", ali za indeksiranje i pretraživanje traži da se prije javi na
   hrcak@srce.hr (naziv usluge, učestalost preuzimanja, svrha, IP adresa). Indeks treba i pohranu na serveru (nema DDL-a u Katedri).
   **Puni tekst** (odluka vlasnika 2026-12-22): Katedra otvara PDF pojedinog članka (`/file/<broj>`) samo kad je odabran
   za konkretan rad, uz `robots.txt` i ograničenje broja dohvata; nema masovnog preuzimanja. Vlasnik je odlučio da se Srcu
   ne javlja.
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
  za pozivatelja iz servera i `candidate.oaPdfUrl`. Uz DOI ruta `/api/sources/fetch` nikad ne uzima adresu od klijenta:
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
- Sve otvorene kopije, ne samo "najbolja" (PR 141): OpenAlex `locations` i Unpaywall `oa_locations` (samo `is_oa`),
  najviše 8, redom: izdavačka verzija, prihvaćeni rukopis, nepoznata verzija, preprint/radna verzija. Izdavačev PDF iza 403
  (npr. Wiley) ne zaustavlja dohvat: probava se autorova kopija u repozitoriju. Nakon 403, 418 ili 429 se na istom hostu
  ne probava druga adresa (poštujemo odbijanje, bez zaobilaženja). Zaglavlje `Accept` je kao u običnom pregledniku
  (`application/pdf,...,*/*;q=0.1`), jer neki repozitoriji vrate 404 na "samo PDF".
- Stranica repozitorija umjesto PDF-a: čita se samo standardna meta oznaka `citation_pdf_url` (jedan skok, uz isti
  SSRF i `robots.txt` nadzor). Nema ulaska u skripte, forme ni prijavu.
- Prosudba teksta: PDF s manje od 4000 znakova (naslovnica izdavača, stranica s uvjetima) nije tekst rada (`incomplete`)
  i ide se na iduću kopiju. Piechowicz (2015) u svim repozitorijima ima samo naslovnicu od jedne stranice; to se više
  ne broji kao puni tekst.
- Druga verzija rada: oznake stranica vrijede samo za izdavačku verziju ili kad tiskane oznake odgovaraju prvoj stranici
  iz metapodataka (bez nje: prva oznaka nije 1). Radna verzija, preprint i prihvaćeni rukopis imaju vlastitu paginaciju,
  pa im odlomci dobivaju `pageKind: none` i `pageLabel: null` (`pagination: dropped`; ruta to vraća u `openAccess`). Pisac
  ih citira bez stranice (uz oznaku za provjeru), nikad stranicom iz preprinta kao stranicom časopisa.
- Ograničenje: **server ništa ne pohranjuje** (nema tablice; nema produkcijskog DDL-a u Katedri). Ruta vraća
  `EvidenceSourceRecord` klijentu, koji ga sprema kroz postojeći evidence store. Na serveru je granica
  1 MB teksta po izvoru i najviše 3 izvora po zahtjevu (odgovor funkcije ima gornju granicu veličine).

## Čitanje weba na zahtjev (odluka vlasnika 2026-12-22)

Katedra izvor odabran za konkretan rad otvori, uzme odlomke i citira točno mjesto. Vrijedi za sve javne https stranice, ne samo za
službena tijela. Nema masovnog preuzimanja.

- **Dokaz podrijetla** (`source-link.ts`): `/api/chat` potpisuje svaki pogodak web pretrage čiju je poveznicu vratio alat;
  `/api/sources/discover` provjeri taj potpis i kandidatu da `readLink` (adresa i potpis); `/api/sources/fetch` čita `links` samo uz
  valjan potpis. Potpis veže korisnika, projekt, adresu, naslov, vrstu, DOI i rok od 24 sata. Dvije karike trebaju jer pogoci između
  ruta prolaze kroz klijent: da `/discover` potpisuje sve što primi, svaka bi se adresa mogla potpisati. Ključ se izvodi iz postojeće
  `SUPABASE_SERVICE_ROLE_KEY`; bez nje nema potpisa i vrijedi staro pravilo (službena tijela i Hrčak, `pdfs`).
- **Na svakom skoku**: javna adresa (i pri spajanju), samo https (http se podiže na https), `robots.txt`, registar politika izvora,
  blokirane domene pretrage, granice veličine i vremena. HUDOC, CURIA i domaće sudske odluke ne čitaju se ni kad ih pretraga nađe.
- **Stani znači stani**: 401, 402, 403, 418, 429, prijava, provjera robota i zid plaćanja (`isAccessibleForFree: false`) završavaju
  dohvat (`needs_student`, `not_open_access`); izvor dodaje student. Repozitoriji na Dabru 2026-12-22 vraćaju 418 (provjera robota).
- **Web stranica** (`html-text.ts`): PDF iz `citation_pdf_url` ima prednost; inače glavni tekst bez izbornika, kolačića, podnožja i
  skrivenog teksta. Pripadnost se sudi po naslovu same stranice, pa stranica koja djelo samo spominje ne prolazi. Zapis znanstvenog
  članka sa sažetkom nije puni tekst.
- **Lokator**: stranica nema broj stranice. Odlomak nosi `webSection` (naslov odjeljka, za propise "Članak N"); u rad ide samo uz
  navod, brojku ili točno mjesto, a bez odjeljka se izvor citira bez lokatora. Redni broj odlomka ne ide ni u uputu ni u rad. Datum
  pristupa dodaje popis literature. PDF zadržava stranicu; bez tiskanih oznaka je to redni broj s oznakom za provjeru.
- **Nepouzdan ulaz**: odlomci su u uputi unutar ograde podataka (`fence.ts`), a naslov odjeljka i tekst ne mogu oponašati oznaku
  drugog izvora (`source-context.ts`).
- **Pohrana**: u pregledniku (IndexedDB `katedra-evidence`) odlomci, naslov, adresa i vrijeme čitanja; ni PDF ni HTML. Ruta ne sprema
  ništa. Iznimka: kad student pokrene pisanje na serveru, odabrani odlomci po poglavlju zamrzavaju se uz taj run.
- **Brzina**: izvori jednog zahtjeva čitaju se usporedno (3), isti host jedan po jedan s razmakom od 1 s (`http.ts`, `perHost`).

## Probir modelom u produkciji (odluka vlasnika 2026-12-12: 0 % nerelevantnih izvora)

Korak izvora u autopilotu (`app/pisi/components/live-writing/source-stage.ts`) ima dva naplaćena poziva kroz
`/api/chat`, isti put prijave, rezervacije i naplate kao provjera citata (`citation_check`): uloga `checks`
(`claude-haiku-5-5`), mogućnost `contextual_ai`. Klijent šalje vrstu zadatka i podatke (`context.sourceScreen`),
nikad uputu; uputu gradi server (`lib/server/sources/screen-prompt.ts`), podaci su ograda podataka, odgovor je strogi
JSON (`lib/manuscript/source-screening.ts`, zajednički parser klijenta i servera).

1. `source_concepts`: tema i pitanje -> `{"pojmovi":[{"hr","en","jak"}]}`. Klijent ih šalje u
   `/api/sources/discover` kao `concepts`, server ih provjerava deterministički (5a). Predmemorija po projektu, temi i
   pitanju u memoriji kartice (`proposedConceptCache`): ponovni pokušaj ne plaća isti prijedlog. Pad koraka nije kraj:
   vrijedi rječnik struke, uz napomenu.
2. `source_screen`: odabir registra i pričuva (`reserve`: ostali izvori koji pogađaju jezgru teme, uključujući one
   koje stroža presuda bez modela spušta na "možda"), najviše 40 kandidata (naslov do 300, sažetak do 500 znakova,
   temeljno djelo s oznakom `foundational`). U rad ulazi SAMO izvor koji je relevantan po pojmovima teme I kojem
   model da "da" s razlogom (bar 8 znakova), redom odabir pa pričuva, najviše koliko je registar odabrao
   (`applyModelScreening`). "mozda", "da" bez razloga, neocijenjeni i proturječno dvaput ocijenjeni idu na "možda";
   "ne" ispada; id koji nije dan ne postaje izvor. Pad probira (greška, nečitljiv odgovor) znači da nijedan novi
   izvor ne ulazi i autopilot staje s porukom; naplata ili prijava pokazuju isti razlog i ponudu propusnice kao drugdje.
3. Temeljno djelo (nalaz benchmarka 2026-12-12: Moravcsik 1993 i Pierson 1996 ocijenjeni "mozda" samo zbog starosti):
   kandidat s `foundational: true` u uputi nosi `"temeljno_djelo": true`, a uputa kaže da vremenski prozor iz
   kriterija uključivanja za njega ne vrijedi i da starost nikad nije razlog za "mozda" ili "ne".
4. Autori i izdanje (nalaz benchmarka 2026-12-12: kriteriji traže "jasan autor, godina i nakladnik ili časopis", a
   kandidat ih nije imao, pa model pravilo o autoru nije mogao primijeniti): svaki kandidat nosi `autori` (prva tri
   prezimena + "i sur." za hrvatski rad ili "et al."), `izdanje` (časopis ili nakladnik), `vrsta` (članak, knjiga,
   poglavlje, pravni_akt, ocjenski_rad...), `doi: true` i `jezik` (`lib/manuscript/screen-meta.ts`; jedno mjesto za
   produkciju i benchmark: `screenItemOf` u `lib/server/sources/screen.ts`). Podatak koji registar nema je `null`.
   Pravilo: kandidat bez autora je "ne" samo kad nije pravni akt ni službeni ili institucionalni dokument (zakoni,
   uredbe, direktive, presude i dokumenti EU imaju institucionalno autorstvo); `null` je "mozda", nikad "ne" samo zbog
   toga. Granice: autori 100 i izdanje 80 znakova (`WRITING_TASK_LIMITS`; 120 + 120 ne stane pod `TASK_INPUT_CAP` kod
   najvećeg probira, a predugo polje je 413, ne tiho rezanje). Potpis presude (`sourceIdentity`: id, naslov, godina,
   porijeklo) se NE mijenja, pa postojeći tokeni ostaju valjani; ta polja nisu dio identiteta izvora.

Granice: najveći probir stane u jedan poziv pod `TASK_INPUT_CAP` (`budget.test.ts`); izlaz i rezervacija idu po broju
kandidata i duljini id-a (`screenMaxOutputTokens`: 100 tokena po kandidatu za ocjenu i razlog uz pola duljine id-a, strop 8000), jer je odrezan JSON plaćen i neupotrebljiv. Odrezan odgovor (granica izlaza ili granica walleta) ne propada cijeli: parser spašava cijele retke nakon ključa `"ocjene"`, a presječeni redak ostaje bez ocjene ("možda"). Trošak po radu (`node scripts/cost-per-paper.mjs`,
cijene 2026-12-12): prijedlog pojmova oko $0.0004, probir 40 kandidata oko $0.0029, ukupno oko $0.0033 po pokretanju
koraka izvora (procjena uključuje i režijske tokene upute pisanja, pa je gornja). Simulirani provider (staging) daje
"da" s oznakom simulacije samo za dane id-ove i prazan prijedlog pojmova.

Autopilot na serveru nema vlastiti korak pretrage: izvori ulaze u rukopis u ovom koraku u pregledniku prije plana, a
run zamrzava popis izvora u otisku plana (`autopilotPlanRevision`). Zato serverski korak `sources` ostaje
deterministički sažetak (bez drugog, dvostrukog probira istog popisa); vidi "Što je ručno ili nije napravljeno".

`/api/sources/discover` (besplatna ruta) ostaje deterministička: ne zove model, sumnjive izvore označava "možda", a uz
odabir vraća `reserve` i `concepts` za probir.

## Presuda probira na serveru (svaki izvor mora biti relevantan)

Odluka vlasnika 2026-12-12: "Nerelevantnih izvora mora biti uvijek 0 %. Doslovno svaki izvor mora biti relevantan."

**Dizajn: potpisana presuda u zapisu izvora, bez sheme baze.** Presudu daje i potpisuje samo server
(`lib/server/sources/verdict-token.ts`), u `/api/chat` na zadatku `source_screen`, i to tek nakon uspješne naplate
(okvir SSE `katedra_source_verdicts` ide iza teksta modela i ispred `message_stop`; pad naplate znači da okvira nema i
nijedan izvor ne ulazi). Token `ks1.<podaci>.<HMAC-SHA256>` veže korisnika (sesija), kanonski projekt, normaliziranu
temu (naslov rada), identitet izvora (id, naslov, godina), porijeklo (registar ili student), presudu, model i vrijeme.
Korisnik i projekt nisu zapisani u tokenu (nema identifikatora u izvozu rukopisa), nego ulaze u potpis iz zahtjeva.
Token se sprema u izvor rukopisa (`ManuscriptSourceV1.screening`, `lib/manuscript/source-verdict.ts`) uz prikazna
polja (presuda, razlog, ključ teme); server vjeruje samo tokenu.

Zašto ne tablica: rukopis je local-first (IndexedDB), a izvori do servera dolaze u svakom zahtjevu, pa potpis u zapisu
izvora daje istu sigurnost bez nove migracije, bez novog stanja na serveru i bez puta brisanja. Lekta migracija nije
potrebna.

**Ključ.** Izveden (HMAC s oznakom `katedra/source-screening/v1`) iz postojeće tajne `SUPABASE_SERVICE_ROLE_KEY`
(obvezna u produkciji, samo server); vlasnik ne postavlja novu tajnu. Bez nje `source_screen` i svaki zadatak s izvorima
vraćaju 503 (`source_screening_unavailable`), nikad prolaz bez provjere. Rotacija tog ključa poništava sve presude:
izvori postaju neprovjereni i ponovno se provjeravaju (naplaćeno).

**Gdje server provjerava.** `admitSources` u `/api/chat` za svaki zadatak osim `source_concepts` i `source_screen`
(plan, promjena plana, poglavlje, provjera citata, sažetak, izjava, pregled, pitanja), prije rezervacije i bez naplate,
i u `POST /api/agent-runs` pri zamrzavanju runa (autopilot i ostali runovi) te pri zamjeni konteksta pauziranog runa
(`POST /api/agent-runs/:runId/context`). Izvor bez valjanog potpisa za tog
korisnika, projekt i temu daje 409 `source_screening_required` s popisom id-ova i kodom (`unscreened`, `invalid`,
`stale_topic`, `not_relevant`). Izvor iz registra prolazi samo s "da" (s razlogom od bar 8 znakova; "da" bez razloga
server potpisuje kao "možda"). Krivotvoren, izmijenjen ili prenesen token, token drugog projekta, korisnika ili teme te
izmijenjen naslov ili godina izvora ne prolaze (`verdict-token.mutation.test.ts`).

**Tema.** Tema probira je naslov rada (`screenTopic`): server traži da je `sourceScreen.topic` jednak naslovu iz
istog zahtjeva (inače 400 `source_screening_topic`), pa model uvijek sudi za temu na koju se presuda veže. Promjena
naslova (osim razmaka, interpunkcije i velikih slova) poništava sve presude. Istraživačko pitanje nije u potpisu: nastaje
u planu, koji se gradi tek nad provjerenim izvorima, pa bi ga potpis prije plana ionako morao izostaviti.

**Klijent.** `aiTaskRequest` i start runa na serveru šalju samo izvore koje Katedra smije koristiti (`sourcesForAi`:
"da" za sadašnju temu ili studentov izvor uz obrazloženje) i samo njihove odlomke; neprovjereni i blokirani izvori
ostaju u rukopisu i u Literaturi s vidljivim stanjem. Izvor s valjanom presudom za istu temu ne šalje se ponovno na
probir (nema dvostruke naplate za isti izvor i temu).

**Tri rupe iz pregleda PR-a 134:**
1. Server bilježi i provjerava presudu (gore). Izmijenjeni klijent ne može krivotvoriti presudu ni koristiti
   neprovjeren izvor.
2. Literatura, "Pronađeni izvori", "Dodaj u rad": klik pokreće naplaćen probir jednog kandidata (gornja procjena
   `SCREEN_CALL_COST_LABEL`, oko 0,003 USD, piše uz panel prije klika); izvor ulazi samo uz potpisano "da" s razlogom,
   inače uz kandidata piše "Nije dodano" i razlog.
3. Stari rukopisi: prije plana autopilot provjerava sve izvore bez presude za temu (`screenExistingSources`, po 40 u
   pozivu). Izvor iz registra bez "da" izlazi iz rada; bilješka koraka (i lokalna povijest projekta) imenuje svaki
   uklonjeni izvor s razlogom. Isto radi gumb "Provjeri relevantnost izvora" u Literaturi, s istom bilješkom.

**Studentovi izvori (ručni unos, datoteka, stari rukopisi): odluka.** I oni se provjeravaju (ručno dodan izvor odmah,
naplaćeno, uz vidljivu cijenu), jer pravilo vlasnika vrijedi za svaki izvor. Ali studentov izvor se nikad ne briše sam:
s "ne" ili "možda" ostaje u Literaturi, vidljivo blokiran ("Ne koristi se u radu"), i Katedra ga ne koristi. Student ga
može zadržati samo pisanim obrazloženjem (bar 40 znakova); obrazloženje ide uz izvor serveru, a server ga u izjavi o
korištenju AI alata (`ai_statement` u `/api/chat` i korak izjave autopilota na serveru) deterministički dodaje iza
teksta modela (model ga ne može izostaviti). Za izvor iz
registra obrazloženje ne postoji. Porijeklo veže potpis, pa izvor iz registra preimenovan u studentov ne prolazi.
Web pogodak (PR 138), i onaj koji registar nije potvrdio (`web:`), vrijedi kao Katedrin nalaz: prolazi isti potpisani
probir kao kandidati registara, bez "da" izlazi iz rada i nema studentova obrazloženja (`sourceOrigin`).

**Preostali rizik (namjerno).** Porijeklo i metapodatke kandidata šalje klijent: izmijenjeni klijent može izvor iz
registra prijaviti kao studentov prije probira. Takav izvor tada i dalje treba potpisano "da" ili studentovo
obrazloženje koje ide u izjavu o AI-ju, dakle isto što i pošten student. Server ne potpisuje izlaz `/api/sources/discover`.

## AI kuke (sučelja)

- `expand(request) => string[]`: proširenje upita. Prihvaća se samo kratki tekst bez adresa; ide u registre
  kao upit, nikad kao izvor.
- `screen(request) => [{ id, verdict: yes|maybe|no, reason }]`: ocjena relevantnosti (uloga `checks`, Haiku;
  upit i strogo parsiranje u `screen-prompt.ts`, kandidati su ograda podataka). Odgovor se validira: ID-ovi koji
  nisu u danom popisu, nepoznati verdikti i duplikati se odbacuju. U rad ide samo izvor koji je relevantan po
  pojmovima I koji model prihvati (`yes`) s razlogom; `maybe`, `yes` bez razloga i neocijenjeni idu na "možda",
  `no` ispada. Model ne može dodati izvor ni izmijeniti metapodatak. Pad kuke ostavlja upozorenje i strogu presudu.
- Ruta `/api/sources/discover` ih ne prosljeđuje (nema puta naplate): probir u produkciji ide kroz `/api/chat` (vidi
  gore). Benchmark (`--provider=datoteke`) koristi oba koraka (`upiti`, `probir`) i sprema skup kandidata
  (`izvori/<id>.bazen.json`) da zahtjev za probir bude isti pri nastavku.

## API

`POST /api/sources/discover` `{ projectId, topic, discipline, workType: 's'|'z'|'d', researchQuestion?: string[<=500], extraQueries?: string[<=5], limit?: 1..60, concepts?: [{ hr, en, strong? }][<=8], web?: [{ url, title, authors, year, venue, doi, language, type, why }][<=12] }`
(tijelo do 64 KB). `web` su pogoci odgovora `/api/chat` `source_web_search`; ruta provjerava samo oblik (http(s),
ASCII domena bez punycodea, granice polja, bez duplikata). Kandidat iz njih ne dobiva više nego ručni unos: prolazi
potvrdu u registru, filtar relevantnosti i probir; zapis pretrage dobiva redak `connector: 'web'`.
vraća `{ candidates, reserve, maybe, concepts, conceptProposal?, coverage, mix, queries, filters, meetsMinSources, minSources, warnings, retrievedAt, projectId }`.
Plan struke bez OpenAlexa (pravo, tehnika, medicina) dobiva OpenAlex i Crossref na kraju kao nadopunu
(`GENERAL_REGISTRIES`, vidljivo u zapisu pretrage); bez toga pravo i tehnika nisu imali nijedan automatski izvor.
Prijava, isti origin, projekt pripada korisniku, ograničenje 6/min i 1 istodobno po korisniku (u memoriji
instance). Specifikaciju (`PaperSpec`) server gradi sam iz teme, struke i vrste rada; profil fakulteta se ne
šalje, pa minimum izvora dolazi iz struke (`provenance` = `struka`).

`POST /api/sources/fetch` `{ projectId, dois: string[1..2] }` vraća `{ results: [{ doi, ok, record?, openAccess?, code? }] }`.
Kodovi: `not_open_access`, `too_large`, `wrong_content_type`, `robots_disallowed`, `forbidden_url`,
`fetch_failed`, `deadline`, `unreadable`, `ingest_failed`. Ograničenje 4/min i 1 istodobno po korisniku, najviše
3 istodobna dohvata po instanci (`busy` daje 429); zajednički rok 40 s za sve DOI-je u zahtjevu.

Kandidat se u rukopis pretvara kroz `candidateToManuscriptSource` (`verified: false` dok student/Lekta ne potvrde).

## Izvori u autopilotu i u Literaturi

- Autopilot u pregledniku (`use-chat-live-writing.ts`, korak "Izvori", `source-stage.ts`): prije plana traži
  pojmove teme modelom (`source_concepts`), zove `/api/sources/discover` s naslovom rada, istraživačkim pitanjem,
  strukom, vrstom rada i pojmovima, pa kandidate probire modelom (`source_screen`). Pronađeni (probrani) izvori prikazuju se u studiju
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
- Literatura u projektu: panel "Pronađeni izvori" (pretraga po naslovu rada, "Dodaj u rad" s naplaćenim probirom
  relevantnosti i dohvatom punog teksta,
  "Ukloni") s istim oznakama porijekla kao uputa modelu (`lib/manuscript/source-provenance.ts`).
- Benchmark (`scripts/evals/obranjeni.mjs`, `--puni-tekst=N`): isti dohvat (`ingestOpenFullText`, samo DOI) i isti
  odabir odlomaka; izvješće bilježi izvore s odlomcima i odlomke poslane uz poglavlja.

## Što je ručno ili nije napravljeno

Probir modelom na serveru: autopilot na serveru ne pretražuje registre, pa nema ni naplaćenog koraka probira; izvori
koje run piše prošli su probir u pregledniku, a server pri zamrzavanju runa provjerava njihove potpisane presude.
Izvori dodani prije ovog vala (stari rukopisi) i ručno uneseni izvori provjeravaju se prije plana ili u Literaturi
(odjeljak "Presuda probira na serveru").

Zahtjev vlasnika "0 % nerelevantnih izvora" (pregled PR-a 134 nabrojao je tri rupe; vlasnik je 2026-12-12 izabrao
zatvoriti sve tri). Stanje nakon zatvaranja: odjeljak "Presuda probira na serveru" gore.

Web pretraga modelom: živi poziv nije pokrenut u ovom valu (okolina nema ključ); snimke toka su složene po
dokumentiranom obliku API-ja (`lib/server/sources/__fixtures__/web-search/README.md`). Pretpostavku tokena po pretrazi
(`WEB_SEARCH_RESULT_TOKENS`) treba izmjeriti na prvom živom pozivu. Ocjenski radovi u repozitorijima (Dabar ima
OAI-PMH) još se ne potvrđuju u registru; ostaju "pronađeno web pretragom" uz napomenu. Upiti web pretrage vraćaju se
klijentu (`queries`), ali još ne ulaze u zapis pretrage za metodologiju.

EUR-Lex, Narodne novine i Hrčak sada nalazi web pretraga (poveznica iz stvarnih rezultata); bez nje ostaju: Hrčak iz
lokalnog indeksa, EUR-Lex katalog ugovora, ostalo ručno. Eurostat/DZS, katalog NSK, sudska praksa, HUDOC, institucijske baze (Scopus, WoS,
JSTOR, IEEE, ACM): ručno. arXiv/SSRN nemaju vlastiti konektor (preprinti dolaze preko OpenAlex/S2/Crossref).
Knjige se slabo pokrivaju (OpenAlex/Crossref imaju neke monografije; katalozi nisu spojeni), pa `mix.shortfall.books`
će često biti pozitivan. Dohvat punog teksta za kandidate bez DOI-ja nije u ruti. Distribuirano ograničenje
učestalosti i trajna pohrana odlomaka na serveru nisu dio vala A.
