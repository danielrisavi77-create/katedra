# Provjera akademskih profila

## Sinkronizacija

Repozitoriji katedra, katedra-pkg i Lekta u primjerima su u istom direktoriju. Iz korijena weba pokreni pregled.

```sh
node scripts/sync-katedra-pack.mjs --json
```

Pregled ne mijenja datoteke. Uz lokalni Git izvor može se dati HTTPS putanja s punim SHA-om commita. Pregledaj izvor za promijenjene zahtjeve, osobito ako se pravilo uklanja. Odsutnost polja ne daje studentu dopuštenje. Katedra slijedi Lektinu objavljenu projekciju, a status partial, nacrti i ručne provjere ostaju vidljivi.

```sh
node scripts/sync-katedra-pack.mjs --write
node scripts/sync-katedra-pack.mjs --check
npx --no-install vitest run lib/server/writing-engine/matrica-vrsta-rada.test.ts -u
python3 ../katedra-pkg/service/check_web_contract.py .
npm run check:full
```

Uz zahtjev za promjenu priloži pregled razlika. Skripta odbija uklanjanje ID-jeva bez izričite opcije --allow-removal. Otisak je u lib/academic/pack-facts.ts. Test čita bajtove pa i promjena formatiranja zahtijeva ponovno generiranje. Pri ažuriranju ugovora koraka prvo objavi servis, zatim web. Stari odgovor bez verzije novi web odbija.

## Ogledni Word dokumenti

```sh
KATEDRA_REFERENCE_EXPORT=1 npx --no-install vitest run lib/quality/reference-template.test.ts
node scripts/evals/obranjeni.mjs --dry
```

U evals/obranjeni-out/reference svaki primjer dobiva reference.docx i pravila.json s izvorom, verzijom, redoslijedom, opsegom i formatom. Koriste se produkcijski moduli. Test prolazi kroz sve podržane kombinacije formata i zasebno sastavlja 12 primjeraka. Za puni simulirani prolaz od plana do Worda služi npm run check:radovi, podijeljen u 16 poslova po četiri procesa u svi-radovi.yml. Svaki posao ima 45 minuta. Za ponavljanje samo prvog posla pokreni npm run check:radovi -- 4 0/16.

Datoteke dabar-*.json sadrže javne metapodatke iz [Dabra](https://dabar.srce.hr/oai?verb=Identify), URN i popis izuzeća. Izvornik se ne smije koristiti kao izvor za pisanje usporednog rada. Teme, pitanja i zadani opseg služe simulaciji. Naziv profila označava pravila za današnju usporedbu. Za usporedbu s punim radom smjesti dopušteni izvornik izvan Gita pod istim ID-jem u KATEDRA_OBRANJENI_DIR. Bez izvornika i ocjene ne prijavljuj rezultat usporedbe. Za kvalitetu sadržaja provjeri vezu pitanja i zaključka, tvrdnje i izvore, metodu i ograničenja, a za empirijske radove i ponovljivost brojki. Konačni DOCX provjeriti u Lekti na istoj verziji datoteke.

## Granice pokrivenosti

U projekciji dc6ed2be ima 2.192 profila. Za pet podržanih vrsta rada postoji 2.191 veza profil–vrsta. Preostalih 3.252 kombinacije ustanove i vrste rade s općim pravilima. Ukupno je 5.443 kombinacije za provjeru formata. Broj ustanova ne označava broj verificiranih pravilnika.

Profil pmf-geologija-zavrsni ima prazan workTypes i u izvornom zapisu Lekta/data/profiles/verified-profiles.json. Naslov spominje Seminar III. Dok Lekta ne odredi vrstu, nemoj je zaključivati iz završetka ID-ja. Sinkronizacija čuva taj zapis, a matrica ga ne primjenjuje automatski.
