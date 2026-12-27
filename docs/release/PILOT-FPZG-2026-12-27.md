# Provjera prije objave, 27. prosinca 2026.

Polazište je `7149cfb`. Za svaku tvrdnju u nastavku navedeno je što se može provjeriti lokalno. Staging i odobrenje vlasnika ostaju otvoreni.

## FPZG i završni rad iz politologije (#29)

U paketu je profil `fpzg-politologija-zavrsni` označen kao provjeren, s rasponom od 5000 do 6000 riječi. Potvrda profila odnosi se na oblikovanje. U objavljenom paketu `katedra-process-facts.json` nema zapisa o postupku predaje.

Dana 27. prosinca 2026. obje datoteke preuzete s fakulteta odgovarale su bajt po bajt primjercima u Lektinu direktoriju `data/sources/fpzg`.

- [Odluka Fakultetskog vijeća od 22. listopada 2026.](https://www.fpzg.unizg.hr/_download/repository/Odluka_rokovi%20prijave%20i%20obrane%20zavr%C5%A1nih%20radova%202026-27.pdf), str. 1, točke I–III. Pravilo vrijedi za prijediplomske studije Politologija i Novinarstvo u 2026./27. Student prijavljuje obranu na intranetu najmanje tri radna dana prije dogovorenog termina. Ured za studente i studije mora obraditi prijavu. Točka II potvrđuje raspon riječi za pisani rad.
- [Smjernice o generativnoj umjetnoj inteligenciji od 21. svibnja 2026.](https://www.fpzg.unizg.hr/_download/repository/Smjernice%20za%20uporabu%20generativne%20umjetne%20inteligencije%20u%20nastavi%20i%20izradi%20studentskih%20radova_21.5.2026%5B1%5D.pdf), čl. 8. st. 1 i 4. Pretraživanje literature zahtijeva provjeru relevantnosti i autentičnosti. Generiranje dijelova ili cijelog završnog rada smatra se neprimjerenim. Katedra to prikazuje u smjernicama. Prava paketa i prikaz fakultetskih smjernica ostaju odvojeni.

Test `lib/project/fpzg-pilot.test.ts` povezuje profil, datum, prikaz izvora, provjeru spremnosti i prava paketa. Provjera spremnosti koristi sintetičku temu i traži podatak o mentoru. Ne izračunava krajnji datum prijave obrane. Za upis službenog procesnog pravila treba potvrditi opseg, akademsku godinu i datum ljudske provjere. Vlasnik još nije potvrdio pilot.

## Paketi (#30)

| Paket | EUR | Dana | Obećanje i odgovarajuće pravo |
| --- | ---: | ---: | --- |
| Seminarski | 29,90 | 120 | Plan, izvori, pisanje po dijelovima i pregled. Prava basic_plan, source_suggestions, section_writing i mentor_review. |
| Završni | 79,90 | 240 | Metodologija, izvori, pisanje, mentorov pregled i obrana. Dodatna prava methodology i defense_simulator. |
| Diplomski | 129,90 | 365 | Istraživački plan, literatura, pisanje, više pregleda i obrana. Dodatna prava research_design i multiple_reviews. |

Test `app/pass-claims.test.jsx` renderira javnu ponudu i dijalog za kupnju, uspoređuje cijene s katalogom koji koristi checkout, provjerava trajanje ponude i prava u matrici. Pristup naplati ovisi i o popisu prodajnih paketa. Lokalni test ne potvrđuje izvršenje plaćenih postupaka na udaljenom poslužitelju.

## Granice provjere (#24 i #25)

- Autentificirani zahtjev s potvrdom za brisanje trenutno završava odgovorom 503 čak i kad je postavka uključena. Test rute pokriva i izostanak prijave, potvrde ili aktivacije. Za dokaz brisanja još treba provjeriti identitet, opoziv sesija, manifeste i objekte u zasebnom staging projektu.
- Za provjeru plaćanja slijediti [staging postupak](STAGING_MONEY_FLOW.md). Zahtjev bez potpisa i puni ciklus kupnje traže zasebno konfiguriran staging. Lokalne simulacije ne dokazuju naplatu.
