# Lokalne provjere rukopisa

Za izvršavanje iz korijena Katedre koristi odvojene, pouzdane izvoze registara i dokumenata. Putanje se računaju od radnog direktorija. Ulazni rukopisi nisu izvor pravila ni ocjena.

    node scripts/evals/provjera-potpora.mjs \
      --manuscripts rukopisi --documents dokumenti.json --out nova-provjera.json \
      --crossref crossref.json --narodne-novine propisi.json \
      --receipts pregledi.json --profile ../katedra-pkg/katedra-lite/evals/semantic/fpzg-pilot-v1.json \
      --python /put/venv/bin/python --retriever /put/e5 --model /put/nli --second-model /put/xlm

Za detalje formata i izradu CSV-a vidi katedra-pkg/katedra-lite/docs/automatska-provjera.md. Za jednostavnu provjeru bez modela i ranijih ocjena dovoljni su argumenti manuscripts, documents i out. Povezivanje s katedra-pkg pretpostavlja susjedne repozitorije ili izričitu putanju --scripts.

Identitet bibliografskog zapisa, točnost izvatka i značenje tvrdnje tri su odvojena nalaza. Status reviewedEvidence je ponovna provjera postojeće odluke za točan dokument. Ne zaobilazi Crossref, Narodne novine ni produkcijski uvjet neovisne potvrde. Rezultati uključuju privatni rukopis i lokalne izvatke. Ne objavljuj ih u zapisnicima poslužitelja.

## Test javnih FPZG radova

Za izravni lokalni uvoz mape PDF-ova zamijeni `--manuscripts rukopisi` opcijom `--pdf-dir izvornici`. Potrebni su pdftotext i susjedni katedra-pkg. Izlazni importStats prikazuje pronađene odjeljke, izostale podatke i procijenjene granice. Ova naredba ne šalje rukopise mrežnim servisima.

Za provjeru registara u više koraka pokreni iz mape Katedre

    scripts=../katedra-pkg/katedra-lite/scripts
    python3 "$scripts/fpzg_manuscript.py" izvornici rukopisi
    python3 "$scripts/crossref_snapshot.py" rukopisi registar
    node scripts/evals/provjera-potpora.mjs --manuscripts registar/linked --documents dokumenti.json --crossref registar/crossref.json --out provjera.json
    python3 "$scripts/review_report.py" provjera.json registar/linked pregled

Druga naredba preuzima samo javne metapodatke za izričite DOI oznake. Bez lokalnih izvadaka koristi prazan objekt {} u dokumenti.json. Ulazne mape trebaju sadržavati samo odabrane radove. Za svaku seriju koristi novu izlaznu mapu.

U coverage se svi bibliografski zapisi računaju u nazivnik, uključujući zapise bez poveznice. Broj povezanih ulomaka ograničen je na dokaz koji se može ponovno povezati s odlomkom i izvornim dokumentom. Uspješnost pronalaženja rada, potvrdu izvora i potporu tvrdnji treba prikazati odvojeno.
