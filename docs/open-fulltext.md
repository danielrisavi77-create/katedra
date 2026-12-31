# Javno dostupni tekstovi za provjeru navoda

Za stvaranje snimki pokreni sljedeću naredbu iz direktorija `katedra-pkg/katedra-lite`. U Katedri koristi `node scripts/evals/provjera-potpora.mjs` sa standardnim parametrima i dodatkom `--open-docs /putanja/do/full/docs.json`.

```sh
python scripts/open_fulltext.py --manuscripts linked --skip baseline.json \
  --targets target.json --candidates resolved.json --hrcak-index hrcak-index.json.gz --out full
```

Obvezni su samo direktorij rukopisa i izlazni direktorij. Za rad bez mreže dodaj `--offline`. Zadrži `full/cache` uz rezultate ako želiš ponoviti provjeru sa sačuvanim odgovorima. `--skip` čita ranije provjerene dokumente po poveznici i izbjegava njihovu zamjenu.

`--targets` je JSON niz objekata s poljima `work` (ime datoteke zajedno s nastavkom) i `id` (oznaka izvora). Za nepovezane izvore iz tog popisa mrežna pretraga šalje normalizirane naslove OpenAIRE-u. `--candidates` po potrebi čita dodatne kandidate s poljima `work`, `id`, `title`, `url` i neobveznim DOI-jem. Može se zadati više puta. Ciljani prijedlog može ostati u rezultatima bez prihvaćanja u radu. `--hrcak-index` omogućuje još jednu provjeru članka preko DOI-ja u lokalnom indeksu Hrčka.

Za identifikatore DOI provjerava se oznaka otvorenosti pojedinačne kopije u OpenAIRE-u ili izravna poveznica na dokument s Hrčka. Za ostale izvore provjeravaju se isključivo javne HTTPS adrese s popisa dopuštenih domena. Program odbija preusmjeravanja, prekida pristup poslužitelju kod ograničenja pristupa i ne upotrebljava prijavu ni kolačiće. PDF se čita pomoću alata Poppler. HTML se provjerava prema naslovu, opsegu i znakovima ograničenja pristupa. Provjera opsega ne jamči cjelovitost članka ili odsutnost navigacijskog teksta.

- `full/docs.json` sadrži izdvojene dokumente, izvorne adrese, sažetke SHA-256 i vezu s naslovom. U Katedri koristi `--open-docs full/docs.json` za dodatnu provjeru aktivnog naslova, adrese, stranica i sažetaka. Format je kompatibilan i s `--pdf-docs`.
- `full/lookup.json` daje ishod po izvoru i pregled pokušaja.
- `full/target-candidates.json` čuva rezultate ciljane pretrage. Izvor se ne dodaje u rukopis automatski.

Sažetak otkriva izmjenu podataka unutar provjerenog lokalnog postupka. Nije digitalni potpis. Upotrebljavaj samo izlaz iz pouzdanog direktorija. Pronađeni tekst tek treba provjeriti prema bibliografskim podacima, izdanju i konkretnoj tvrdnji.

Za pretragu tijekom provjere koristi opciju --open-dir uz --open-targets i
--open-candidates. Za ponovljivu provjeru spremi docs.json i uvezi ga s
--open-docs. Pri uvozu javnog PDF-a iz AEI ili CEPAL-a prazna se poveznica
popunjava samo uz jedinstvenu naslovnicu s naslovom, osobnim autorom i
godinom. Izvorna bibliografija ostaje u zapisniku. Godinu, izdanje i
potporu svakom navodu treba provjeriti zasebno.

Provjera parafraza u lib/quality/paraphrase.ts uspoređuje tvrdnju i odabrani
ulomak. Promjena opsega, sigurnosti, smjera, uzročnosti ili negacije te
nesklad količine zahtijevaju dodatno čitanje čak i uz pozitivan odgovor
servisa. Lokalne ocjene po rečenicama u sentenceChecks odnose se na isti
ulomak. Nedovršena provjera nije odobrenje.
