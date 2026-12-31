# Mjerenje kvalitete pisanja

Val 11 plana dorade pisanja (`docs/product/KAKO_NASTAJE_RAD.md`): svaka promjena prompta ili modela
mjeri se prije nego ode uživo. Informativno: ovo mjeri kako je rad napisan, ne formu dokumenta;
formu (margine, fontovi, polja, citatna mehanika) provjerava samo Lekta.

## Što postoji

| Dio | Putanja | Uloga |
|---|---|---|
| Rubrika | `lib/quality/rubric.ts` | Deterministička, bez modela: 11 dimenzija ocjene 0 do 1 i popis nalaza |
| Sudac | `lib/quality/judge.ts` | Sučelje za LLM suca (zamjenjiva funkcija); ocjena bez doslovnog citata iz rukopisa se odbija. Nije povezan ni s jednim davateljem |
| Slučajevi | `evals/cases/*.json` | Sintetičke teme (bez stvarnih studentskih radova i bez zaštićenog teksta) |
| Pokretač | `scripts/evals/run.mjs` | Invarijante prompta po slučaju; uz rukopise i rubrika; piše izvješće |
| Usporedba | `scripts/evals/compare.mjs` | Vrata: izlaz 1 ako kandidat padne ispod osnovice za više od praga |
| Izvješća | `evals/reports/` | Izlaz (JSON i markdown), ignorirano u gitu |

Dimenzije: `thesis`, `introElements`, `conclusionAnswers`, `markers`, `citationDensity`,
`sourceConsistency`, `sectionWords` (samo uz specifikaciju), `repetition`, `sentenceVariance`,
`paragraphLength`, `fillers`. Heuristike su namjerno grube i objašnjive; nalaz navodi što je brojano.

## Cijeli rad prije produkcije

`lib/quality/cijeli-rad.ts` napiše rad od plana do Worda istim modulima kao aplikacija, a samo je AI simuliran (bez
troška). Pada ako se plan ne može odobriti, poglavlje stane, citat ili popis literature izgubi izvor, opseg odskoči od
plana, a u Wordu nedostaje tekst ili fusnota ili ostane oznaka alata.

| Kada | Naredba | Što piše |
|---|---|---|
| Svaki PR (`check`) | `npx vitest run lib/quality/cijeli-rad` | Po jedan rad za svaku vrstu rada i citatni stil, ponovljeno pisanje, neuredni odgovori i negativne kontrole |
| Prije objave, tjedno i kad se promijeni paket pravila | `npm run check:radovi` (GitHub: "Svi radovi") | Svaki profil i svaka vrsta rada iz paketa |
| Pri promjeni modela ili upute | `node scripts/evals/pretplata.mjs --only=proba-seminarski --out=<mapa izvan gita>` | Cijeli rad pravim modelima (`evals/proba/`: seminarski, završni, diplomski; za FPZG sva tri) preko Claude pretplate, bez API ključa |

Prolaz dokazuje da se rad može dovršiti i predati, ne da je dobro napisan: kvalitetu teksta mjeri samo pravi model.

## Kako pokrenuti

```bash
# 1. Invarijante prompta (bez modela): specifikacija je u promptu, proračun pod granicom, determinizam
node scripts/evals/run.mjs --label=osnovica

# 2. Rubrika nad rukopisima: mapa s <id slučaja>.json u obliku QualityManuscript
node scripts/evals/run.mjs --manuscripts=evals/fixtures/demo --label=demo

# 3. Usporedba osnovice i kandidata
node scripts/evals/compare.mjs evals/reports/osnovica.json evals/reports/kandidat.json
```

Zastavice `run.mjs`: `--cases=` (zadano `evals/cases`), `--out=` (zadano `evals/reports`), `--only=id1,id2`,
`--label=`. Izlazni kodovi: 0 u redu, 1 neuspjela invarijanta, 2 neispravna uporaba, 3 nije implementirano.
`compare.mjs`: `--threshold=0.05` (pad prosjeka po dimenziji), `--overall=0.03`, `--per-case=0.15`
(pad jedne dimenzije u jednom slučaju); izlaz 1 pri regresiji. Regresija je i izgubljena dimenzija,
slučaj koji nedostaje i više neuspjelih invarijanti prompta od osnovice.

Rukopisi u `evals/fixtures/demo` su kratki sintetički primjeri za provjeru cjevovoda, ne mjerilo kvalitete.

## Kako dodati slučaj

1. Nova datoteka `evals/cases/<id>.json`: `id`, `title`, `faculty`, `unitId` (sloj fakulteta, ako postoji),
   `discipline`, `workType` (`s`, `z`, `d`), `topic`, `citationStyle`, `researchQuestion`, `sources` (izmišljeni),
   `expect` s `citationKey`, `requiredRoles`, `totalWords` `{min,max}` i `minSourcesAtLeast`.
2. Samo izmišljena tema i izvori. Nikad stvarni studentski rad ni tuđi zaštićeni tekst.
3. `node scripts/evals/run.mjs --only=<id>`; očekivane vrijednosti uzmi iz specifikacije koju stroj računa
   (`resolvePaperSpec`), ne iz glave. Ako se `expect` ne slaže sa specifikacijom, ili je slučaj kriv, ili je kriva specifikacija; riješi to prije spajanja.

## Kako se prihvaća novi model ili prompt

1. Osnovica: izvješće trenutnog modela i prompta na svim slučajevima (`--label=osnovica`).
2. Kandidat: isti slučajevi s novim modelom ili promptom (`--label=kandidat`), na najmanje N slučajeva
   (N = svi seed slučajevi, a najmanje 6 različitih struka i vrsta rada).
3. `compare.mjs osnovica.json kandidat.json` mora proći (izlaz 0). Pad iznad praga zaustavlja promjenu.
4. Vlasnik odobrava: pročita nalaze rubrike i, kad postoji, ocjene suca s citatima, pa odlučuje o puštanju uživo.
   Zeleno poredbeno vrata je nužan, ne dovoljan uvjet; ne zamjenjuje odobrenje vlasnika.
5. Kandidat koji postane osnovica zamjenjuje staru osnovicu tek nakon puštanja.

## Usporedba s obranjenim radovima

Cilj: mjeriti Katedru protiv radova koji su prošli obranu. Za svaku ćeliju matrice (profil Lekte iz `public/katedra-pack.json`, dakle
fakultet × program × vrsta rada, završni ili diplomski) uzima se 5 obranjenih radova, Katedra napiše parnjak istog opsega i teme, pa se
oba rada slijepo uspoređuju.

### Metoda

1. Slučaj `evals/obranjeni/<id>.json` nosi samo metapodatke: repozitorij (URL, handle ili URN), profil, program, vrsta, naslov, godina,
   tema i istraživačko pitanje vlastitim riječima (bez mentora), jezik, raspon riječi i blok izuzeća (naslov, autori, URN/handle, DOI).
   Tekst rada se nikad ne sprema u git. Originalni PDF (ili `.txt`) dostavlja se pri pokretanju iz mape izvan repozitorija
   (`--originals` ili `KATEDRA_OBRANJENI_DIR`, datoteka `<id>.pdf|txt|md|json`); mape izlaza i izvornika su u `.gitignore`.
   Predlošci `predlozak-*.json` imaju `template: true` i vrijednosti TODO; ne mjere se.
2. Zaštita od curenja: pri pisanju se u `discoverSources` prosljeđuje `exclude` (naslov po sličnosti, autor uz sličan naslov, DOI,
   handle/URN, host i putanja repozitorija). Drugi sloj: tvrda provjera da izvornik nije u popisu literature gotovog rada.
3. Tvrde provjere: broj i provjerenost izvora, lokator po izvoru, opseg, nalazi rubrike razine fail, greške linteru, curenje.
4. Slijepa parna sudska ocjena: sudac je od DRUGOG davatelja nego pisac (inače izlaz 2), dobiva samo "A" i "B", ocjenjuje po kriteriju
   rubrike s doslovnim citatima, dva puta sa zamijenjenim položajima. Slaganje daje ishod, neslaganje (pristranost položaja) je neriješeno.
   Izvješće: pobjede, neriješeno, porazi, uz izgubljene kriterije.
5. Sličnost: pokrivenost 5-gramima riječi i najdulji zajednički niz; iznad praga (8% ili 25 riječi) slučaj je označen i runner izlazi s 1.
6. Trošak i vrijeme po slučaju; `--max-usd` i procjena prije pokretanja (cijene iz `lib/server/ai/model-registry.ts`). Kad se limit
   dosegne, runner staje čisto ("zaustavljeno"), a ponovno pokretanje nastavlja: gotovi slučajevi i napisani rukopisi se ne plaćaju ponovno
   (`--force` ih ponavlja). `--dry` ispisuje samo procjenu.
7. Stanje ćelije: **spremno** samo ako je svih 5 parova izmjereno, tvrde provjere su prošle, sličnost je ispod praga i Katedra ima više
   pobjeda nego poraza po kriterijima; **nije spremno** kad bilo koji par padne (izvješće navodi izgubljene kriterije);
   **nema podataka** kad nema 5 obranjenih radova ili nisu svi izmjereni. Verificirani profili idu prvi (`--priority`, `--statuses`).
8. Slijepi paket za mentore (`--packet`): anonimni parovi `P01-A.md` / `P01-B.md` s nasumičnim rasporedom, list za ocjenjivanje
   (markdown i CSV); ključ je zasebno u `paket-kljuc/kljuc.json`.

Pokretanje (bez ključeva samo ispisuje "preskočeno: nema ključa"; živi prolaz traži `--client=<modul>` s `writer` i `judge` i ključeve oba davatelja):

```
node scripts/evals/obranjeni-odabir.mjs --out=evals/obranjeni-out/odabrano   # OAI-PMH, samo metapodaci
node scripts/evals/obranjeni.mjs --originals=<mapa> --manuscripts=<mapa> --max-usd=50 --packet
```

Odabir koristi OAI-PMH Dabra (`https://dabar.srce.hr/oai`, prema re3data.org; skupovi i prefiksi nisu u Srceovoj dokumentaciji, `oai_dc` je
obvezan protokolom). ZIR (NSK) nema potvrđen OAI-PMH, pa se njegov bazni URL ne pogađa (`--base`). Odabrani slučajevi imaju
`needsReview`: tema i pitanje su izvedeni iz naslova i prepisuju se ručno; raspon riječi je procjena. Skripta radi i nad snimljenim XML-om (`--fixtures`).

### Način bez API ključeva: `--provider=datoteke`

Modelske pozive tada rade Claude podagenti u sesiji, a runner je upravljač: za svaki korak modela zapisuje
`<out>/zahtjevi/<slučaj>/<korak>.json` (uloga, točan model koji bi router odabrao, system poruka iz `app/api/chat/route.js`,
user poruke sastavljene pravim kodom `lib/server/writing-engine`, granica izlaza, `answerPath`) i staje. Odgovor se upisuje kao
`<out>/odgovori/<slučaj>/<korak>.txt` (neobavezno `<korak>.usage.json` s `inputTokens` i `outputTokens`), pa ponovno pokretanje nastavlja.
Koraci: `plan`, `poglavlje-NN`, `provjera-citata-NN`, `sazetak`, `sud-1`, `sud-2`. Sve nakon poziva (parsiranje plana, provjere, linter,
rubrika, sličnost, parsiranje suca) je pravi kod. Idempotentno po koraku; ako se zahtjev promijeni (npr. odgovor prethodnog koraka
je zamijenjen), stari odgovor se odlaže u `.zastarjelo`. Izvori: otkrivanje s popisom izuzeća (treba mrežu) ili `<out>/izvori/<slučaj>.json`
(`--izvori=<mapa>`), koji također prolazi popis izuzeća.

- Uloge po routeru uz samo Anthropic (`--available=anthropic`, zadano): pisanje Opus, provjere Haiku, `final_review` (sudac) Sonnet.
  Sudac je tada istog davatelja kao pisac: izvješće ga označava upozorenjem i `judgeIndependence: same-provider`; ocjena mentora je mjerodavnija.
- Trošak je "procjena po cjeniku API-ja" (što bi koštalo na API-ju); bez `usage.json` tokeni se procjenjuju iz duljine teksta.
- System poruka je osnovna granica proizvoda; politika ustanove (ACADEMIC_POLICY_GUARD) ne primjenjuje se u mjerenju.
- Izvori iz registra označeni su `verified` kad imaju DOI ili poveznicu (postojanje u registru), ne kao student/Lekta potvrda.

### Što je dopušteno i ograničenja

- Radovi iz repozitorija koriste se isključivo za internu procjenu kvalitete. Ne koriste se za treniranje, ne objavljuju i ne prikazuju korisnicima.
- "Obranjen" znači najmanje prolaznu ocjenu: repozitoriji obično ne objavljuju ocjene, pa to nije dokaz izvrsnosti. Pobjeda nad prolaznim radom je nužan, ne dovoljan uvjet.
- Kontaminacija: model (pisac ili sudac) je mogao vidjeti izvornik u treningu. Zaštita od curenja sprječava samo citiranje izvornika, ne pamćenje; sličnost
  to hvata samo za doslovne nizove. Zato je slijepa ocjena mentora mjerodavnija od suca, a sudac je savjetodavan.
- Sudac ne provjerava formu dokumenta (to radi samo Lekta). Mjerenje je informativno i ne zamjenjuje odobrenje vlasnika.

## Što je za sada stub

- `run.mjs --live`: zaštićen (traži `KATEDRA_EVALS_LIVE=1` i `--client=<modul>`), ali živi prolaz
  (lanac plan, poglavlja, sažetak, sklapanje rukopisa) nije implementiran i izlazi s kodom 3. TODO je u skriptu.
- Sudac (`judge.ts`): samo sučelje i provjera izlaza; nijedan davatelj nije povezan. Rukopisi za rubriku se
  za sada donose izvana (`--manuscripts`).
