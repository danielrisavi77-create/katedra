# Provjera brojčanih tvrdnji u ulomku

Ručna provjera potrebna je kad se broj u tvrdnji ne može povezati s istim podatkom u dohvaćenom ulomku. Npr. „U 2022. udio je porastao za 12 %” ne slijedi iz „U 2022. udio je porastao na 12 %”. Prvi broj označava promjenu, a drugi dosegnutu razinu. Provjera traži sve izričite uvjete na istom opažanju. Godina jednog podatka i smjer drugog ne mogu zajedno zadovoljiti provjeru.

| Oznaka | Što provjeriti u izvorniku |
| --- | --- |
| `unit_context_not_found` | Postoji li ista vrijednost s istom jedinicom, redom veličine i navedenom osnovicom postotka? Jesu li posrijedi postoci ili postotni bodovi? |
| `comparison_direction_mismatch` | Navodi li izvor rast ili pad, manje ili više, strogu ili uključivu granicu? Ako smjer izostane, potrebno ga je provjeriti. |
| `year_context_not_found` | Odnosi li se baš ta vrijednost na godinu opažanja? Provjeri i naslov stupca tablice. |
| `baseline_context_not_found` | Je li početna vrijednost ili usporedna godina ista? Usporedi promjenu za određeni iznos s promjenom na novu razinu. |

Provjera prepoznaje odabrane hrvatske i engleske izraze, decimalnu točku i zarez te razmak između skupina od tri znamenke. Uspoređuje neposredni kontekst brojke, do 105 znakova prije i 85 poslije. Prepoznaje neke eksplicitne osnovice postotka, uključujući BDP, glasove, ispitanike i stanovništvo. Ne rekonstruira tablice, ne pretvara valute, ne računa vlastite izvedene postotke i ne zaključuje o nenavedenim jedinicama. Prijelom retka može razdvojiti povezane podatke. Prazan popis upozorenja nije potvrda potpore. Izostanak broja u odabranom ulomku ne dokazuje da ga nema u cijelom izvoru.

U Katedri `numericReasons(claim, excerpt)` iz `lib/quality/numbers/numeric-context.ts` vraća popis oznaka. Provjera radi nad tekstom iz ručnog pregleda i povezanim citatom u produkcijskoj provjeri odlomka. Pokreni `npx vitest run lib/quality/numbers/numeric-context.test.ts`. Za promjene uskladi primjere u `lib/quality/numbers/fixtures/numeric-context.json` s primjerima paketa.
