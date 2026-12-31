# Pronalaženje literature bez DOI-ja i URL-a

Za provjeru niza rukopisa upotrijebi Katedru i susjedni katedra-pkg. Primjer koristi javne bibliografske zapise i lokalne snimke dokumenata.

```bash
node scripts/evals/provjera-potpora.mjs --manuscripts rukopisi --documents dokumenti.json \
  --public-cache cache --discovery-dir rezultati --crossref registar.json --out provjera.json
```

Opcija `--public-cache` uključuje javne upite s bibliografskim poljima. Za izvanmrežni rad zamijeni je opcijom `--catalog katalog.json` s lokalnim izvozom iz katedra-lite. Postojeći registar je neobvezan. Izlazna mapa mora biti nova.

Za ponovljivu provjeru umjesto pretraživanja koristi `--discovery rezultati/discovery.json --crossref rezultati/registry.json`. Obje datoteke moraju potjecati od pouzdanog operatera. Katedra provjerava rukopis, ID, polja reference i podudaranje s metapodacima Crossrefa. Pritom koristi snimku odgovora kataloga. Izvorni rukopis ostaje neizmijenjen. U izlazu polje `results[].discovery` navodi odluke i prihvaćene DOI-je. Za neriješene zapise pregledaj kandidate u `discovery.json` i ograničenja dohvata u predmemoriji. Provjera sadržaja i dalje zahtijeva odgovarajući ulomak izvora.

## Otvoreni tekstovi i pretraživanje ulomaka

Za početak postavi `dokumenti.json` na `{}` ako nema lokalnih snimki. Samo odabrane opcije uključuju mrežu. Sljedeći primjer pretpostavlja javne bibliografije i dvije operaterove liste dopuštenih domena. Na svakoj listi navedi potpuna imena domaćina, po jedno u retku. Iznimke i zamjenski znakovi nisu podržani.

```bash
node scripts/evals/provjera-potpora.mjs --manuscripts rukopisi --documents dokumenti.json \
  --public-cache cache --discovery-dir rezultati --oa-dir otvoreno \
  --pdf-hosts pdf-domene.txt --article-hosts clanci-domene.txt --pdf-dir-out izravno \
  --merged-docs snimke.json --out provjera.json
```

- `--public-cache` pronalazi bibliografske kandidate. Za DOI iz dodatnog kataloga traži podatke u Crossrefu. Za jednoznačne zapise bez DOI-ja zasebno izvozi `catalog-links.json`. Kataloška adresa dobiva status `catalog_only` i ne potvrđuje izdanje.
- `--oa-dir` traži javne tekstove po DOI-ju i sprema rezultate u `oa-docs.json`. DOI prijedloga može se potražiti i prije završne odluke. U provjeru ulaze samo snimke čiji ključ odgovara poveznici u obrađenom popisu izvora.
- `--pdf-hosts` dopušta izravne PDF-ove. Dodatna opcija `--article-hosts` uključuje javne HTML članke na zasebno odobrenim domenama. Ne koristi se automatsko praćenje preusmjerenja. HTML snimka može biti nepotpuna. Provjeri je prije citiranja.
- Za lokalnu reprizu koristi `--discovery rezultati/discovery.json --crossref rezultati/registry.json --catalog-links rezultati/catalog-links.json` i zamijeni početni argument za dokumente s `--documents snimke.json`. Za odvojene datoteke možeš pridružiti `--oa-docs otvoreno/oa-docs.json --pdf-docs izravno/docs.json`. Ponavljanje ne treba mrežne opcije.
- Za jezične modele navedi putanje `--model`, `--second-model`, `--retriever` i `--profile`. Profil ne smije potjecati od radova koji se ocjenjuju. Oznaka `unlocated_search` označava trag za pregled bez izvornog lokatora. Takve ulomke Katedra odvaja od dokaza povezanih s lokatorom čak i kad oba modela procijene da ulomak podupire tvrdnju. Identitet dokumenta i točnost tumačenja provjeri zasebno.

Snime li se dokumenti, čuvaj ih lokalno zajedno s kontrolnim sažecima. Izostavi ih iz javnih izvještaja.

## Hrvatski izvori i provjera prije pisanja

Lokalni indeks metapodataka [Hrčka](https://hrcak.srce.hr/) učitava se iz
`data/sources/hrcak-index.json.gz` ili s putanje `KATEDRA_HRCAK_INDEX`.
Za osvježavanje koristi `scripts/sources/hrcak-harvest.mjs`. Provjeri
`partialSets` prije zaključka o obuhvatu. Pretraga prihvaća i oblik
„Prezime (godina). Naslov” na hrvatskom ili engleskom. Redoslijed pogodaka
ne potvrđuje identitet. Izvor metapodataka je Hrčak.

Za prvu provjeru nad prethodno prikupljenim bibliografskim podacima koristi
novi izlazni direktorij. U načinu pretrage servis NN prima naslove propisa.
Dabar koristi lokalne zapise MODS. Za puni tekst primjenjuju se provjere
dopuštenih poveznica i dostupnosti.

```bash
node scripts/evals/provjera-potpora.mjs --manuscripts rukopisi --documents dokumenti.json \
  --crossref registar.json --croatian-search hrvatski --mods mods \
  --hrcak-index data/sources/hrcak-index.json.gz --out prvi.json
```

Za ponavljanje bez mreže koristi snimke i rezultate iz katedra-pkg.
Datoteke moraju potjecati od pouzdanog operatera. Ne prihvaćaj ih iz rukopisa.

```bash
node scripts/evals/provjera-potpora.mjs --manuscripts rukopisi --documents dokumenti.json \
  --crossref registar.json --croatian hrvatski --repairs ispravci.json \
  --address-links adrese.json --book-links knjige.json --linked-out kopije --out provjera.json
node scripts/evals/provjera-pisanja.mjs kopije
```

- Za `--repairs` služi `reconcile_references.py`. Izvorni oblik ostaje u
  `actions`. Pri povezivanju navoda iz teksta ostaje izvorno prezime.
- `corroborate_catalogs.py` i `book_editions.py` daju adrese kataloga i izdanja.
  Uvijek odvoji adresu, potvrđeni identitet, dostupni dokument i potporu tvrdnji.
- `disputes` označuje nesklad već povezane objave NN. Provjeri donositelja, broj
  i godinu, osnovni akt te izmjene koje su vrijedile u promatranom razdoblju.
- `readiness` je dijagnostika već napisanog teksta. Računa izvore i ulomke s
  lokatorom zasebno. Ne izdaje dopuštenje za pisanje.
- `provjera-pisanja.mjs` provjerava po jedan stvarni zapis svakog rukopisa s
  nepotvrđenom oznakom pročitanog teksta. FPZG mora dopustiti planiranje i
  odbiti pisanje poglavlja prije poziva modela.

Za FPZG poslužitelj provjerava podrijetlo zapisa i ulomaka prije sastavljanja
poruke modelu. Potpis ovisi o poslužiteljskom ključu SUPABASE_SERVICE_ROLE_KEY.
Nakon promjene ključa ili za stare nepotpisane zapise ponovi pretragu i odabir
u Literaturi i ponovno dohvati tekst. Sažetak je ograničen na pregled izvora.
Za vlastitu analizu korisnik može priložiti vlastitu građu. Lokalni paket koristi
`source_preflight.py` i uspoređuje plan s izvještajem o identitetu, datotekom,
lokatorima i ponovnom ekstrakcijom. Ove provjere ne jamče ispravnost zaključka.

## Skenovi i knjižnični katalozi

Za knjižnične zapise koristi `--library-search mapa --library-targets ciljevi.json`
samo za javne bibliografske zapise. Pripremi popis prema primjeru u
`katedra-lite/references/nsk-library.md`. Za rad bez mreže koristi
`--library mapa/library.json`. Opcija `--resolutions prijedlozi.json` zasebno
primjenjuje potvrđene DOI-jeve i podatke o izdanjima iz `reference_resolution.py`.
Uspoređuje se izvorna bibliografija. U već upisane adrese ne dira se.

Za dopunu lokalnog indeksa Hrčka koristi `--extend` alata
`scripts/sources/hrcak-harvest.mjs`, s razmakom `--interval-ms=13000`.
Tijekom provjere lokalnih snimki uspoređuju se i potpisi s prve stranice
članka s podacima Hrčka. Odstupanje imena ili redoslijeda treba pregledati.

Za OCR je potreban Linux poslužitelj s Pythonom, Popplerom, Tesseractom i
lokalnim modelima hrv i eng. Pillow omogućuje dodatno čitanje tankih naslova.
Postavi KATEDRA_OCR=1 i TESSDATA_PREFIX na mapu modela. Poslužitelj za dohvat
punog teksta treba i KATEDRA_OCR_SCRIPT s apsolutnom putanjom do pouzdane
instalacije `katedra-lite/scripts/scan_ocr.py`. Bez tih postavki uobičajeno
čitanje tekstnog sloja i dalje radi. OCR se ne pokreće u pregledniku.
Poslužiteljski rok za dohvat ostaje na snazi. Za veće dokumente i prekratke
rokove koristi izvanmrežnu obradu u paketu.

Zadržavaju se fizička paginacija i postojeći tekst. Svaka OCR stranica prolazi
provjeru sažetka teksta i prag pouzdanosti. Pouzdanost je procjena Tesseracta.
Provjeri brojke i izravne citate na prikazu izvorne stranice. Dodatno zaglavlje
služi prepoznavanju dokumenta, nikad se ne dodaje u citirani odlomak.

### Dodatna provjera neriješenih navoda

Opcija `--resolutions datoteka.json` prihvaća niz prijedloga iz skripte `reference_resolution.py`. Uz nju se predaje odgovarajući registar kroz `--crossref`. Koristi samo snimke koje je pripremio pouzdani operater. Za svaki prijedlog provjeravaju se naziv rukopisa, oznaka izvora i izvorni podaci. Postojeće poveznice ostaju nepromijenjene.

- `catalog_only` povezuje konkretno izdanje iz Open Library. Kod više zapisa za isto izdanje svi usporedivi kandidati moraju dijeliti valjan ISBN, a jedan se mora jasno izdvojiti prema naslovu, nakladniku i izjavi o autorstvu.
- `repaired` zahtijeva neovisnu provjeru DOI-ja, godine i metapodataka u snimci Crossrefa. Za knjigu bez autora urednici se mogu navesti s izričitom oznakom `(ur.)` samo kada je popis urednika potpun, u istom poretku kao u registru i uz podatak o ISBN-u. To ne pretvara urednike u autore.

Ni jedna odluka ne potvrđuje sadržaj članka ili knjige. Za tvrdnje treba provjeriti relevantni odlomak i lokator.

Za poglavlja bez stranica u zapisu Crossrefa provjera može povezati podudarni naslov i potpis poglavlja s naslovom knjige, urednikom, godinom, ISBN-om i izdavačem iz zasebnog zapisa za matičnu knjigu. To ne potvrđuje raspon stranica naveden u rukopisu. Suprotstavljeni rasponi ostaju za pregled.

Ako je naslovu članka u Crossrefu dodana oznaka tablice, kraći se naslov prihvaća samo uz zaseban zapis MEDLINE u polju `body.medline` pouzdane snimke. Oba zapisa moraju se slagati u DOI-ju, ISSN-u, godini objave, svesku, broju i stranicama.
