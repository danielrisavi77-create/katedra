# Zapisi Nacionalne i sveučilišne knjižnice u Zagrebu

Pretražuje se baza NSK `385BUKINET_ZANSK`. [NSK zasebno navodi skupni katalog](https://nsk.hr/katalog-i-izvori-za-pretrazivanje/) `385BUKINET_NETWORK:VU1_UNION`. Izostanak zapisa u bazi NSK ostavlja otvorenu mogućnost da ga druge knjižnice imaju.

Za neriješene javne reference prvo pokreni `katedra-lite/scripts/discover_nsk.py` prema uputama iz `katedra-lite/references/nsk-library.md`. Kao ulaz provjere koristi datoteku koju je izradio operater iz vlastite predmemorije. Polja iz rukopisa sama ne dokazuju podrijetlo zapisa.

```bash
node scripts/evals/provjera-potpora.mjs --manuscripts rukopisi --documents dokumenti.json \
  --library rezultati/library.json --out provjera.json
```

Modul `lib/quality/obranjeni/library-catalog.ts` povezuje referencu s pojedinačnim MARC zapisom u katalogu NSK. Poveznica otvara XML. U polju 001 mora biti isti broj zapisa kao u upitu. Postojeće poveznice i DOI-jevi ostaju nepromijenjeni.

Za automatski prijedlog moraju se podudarati rukopis, identifikator, izvorna polja, godina, naslov i redoslijed autora. Za inicijale ili potpis iz polja 245c koji skraćuje normirano prezime treba potvrda časopisa ili nakladnika. Sam glavni naslov bez podnaslova traži podudarnost mjesta objave ili podnaslov zapisan uz podatke o objavi. Prvo izdanje može ostati neoznačeno ako ga potvrđuju ostali podaci. Različite godine ili rasponi stranica, nepotpun odgovor i više odgovarajućih zapisa traže ručnu provjeru.

Odluka `catalog_only` dodaje poveznicu u radnu kopiju i ostavlja `verified: false`. Za provjeru tvrdnje treba pribaviti stvarni izvor i pronaći pripadajući ulomak. Uvoz pouzdane operatorske datoteke nije sučelje za proizvoljne korisničke prijedloge.

Za provjeru bez mreže pokreni `npx vitest run lib/quality/obranjeni/library-catalog.test.ts`.
