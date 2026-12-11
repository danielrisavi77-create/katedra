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

## Što je za sada stub

- `run.mjs --live`: zaštićen (traži `KATEDRA_EVALS_LIVE=1` i `--client=<modul>`), ali živi prolaz
  (lanac plan, poglavlja, sažetak, sklapanje rukopisa) nije implementiran i izlazi s kodom 3. TODO je u skriptu.
- Sudac (`judge.ts`): samo sučelje i provjera izlaza; nijedan davatelj nije povezan. Rukopisi za rubriku se
  za sada donose izvana (`--manuscripts`).
