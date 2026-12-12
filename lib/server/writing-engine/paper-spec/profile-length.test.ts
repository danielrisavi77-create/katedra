import { describe, expect, it } from 'vitest'

import { statedLength } from './profile-length'

describe('statedLength: opseg iz teksta profila', () => {
  it('riječi s točkom tisućica i crticom', () => {
    expect(statedLength(['5.000–6.000 riječi', '5 ECTS'])).toMatchObject({ unit: 'rijeci', min: 5000, max: 6000 })
  })

  it('kartice u riječi (1800 znakova, 300 riječi), definicija kartice nije opseg', () => {
    expect(statedLength(['Opseg je najmanje 25 kartica (1 kartica = 1800 znakova s prazninama); zadano u karticama.'])).toMatchObject({ unit: 'znakovi', min: 7500 })
    expect(statedLength(['Diplomski rad obuhvaća od 25 do 40 kartica teksta (integrirani od 50 do 70 kartica); jedna kartica je 1800 znakova s razmacima ili oko 300 riječi (preporuka).']))
      .toMatchObject({ unit: 'znakovi', min: 7500, max: 12000 })
  })

  it('znakovi u riječi: 6 znakova po riječi', () => {
    expect(statedLength(['Opseg: očekivano 20.000 do 27.000 znakova bez popisa literature; dopušteni minimum 18.000 i maksimum 30.000 znakova.']))
      .toMatchObject({ unit: 'znakovi', min: 3333, max: 4500 })
  })

  it('stranice (i kratica str.) pomnožene s 300', () => {
    expect(statedLength(['Font 12, prored 1,15 i opseg 20-30 str. formulirani kao Preporuke.'])).toMatchObject({ unit: 'stranice', min: 6000, max: 9000 })
    expect(statedLength(['Završni rad treba imati između 20 i 40 stranica, ne računajući priloge.'])).toMatchObject({ unit: 'stranice', min: 6000, max: 12000 })
    expect(statedLength(['Rad može imati najmanje 25, a najviše 50 stranica.'])).toMatchObject({ min: 7500, max: 15000 })
  })

  it('jedna granica i približna vrijednost', () => {
    expect(statedLength(["Opseg 'u pravilu minimalno 25 stranica' formuliran je kao preporuka."])).toEqual({ unit: 'stranice', min: 7500, quote: '25 stranica' })
    expect(statedLength(['Rad treba sadržavati oko 50 kartica teksta (1 kartica = 1800 znakova s razmacima).'])).toMatchObject({ approx: 15000 })
  })

  it('izraz izvan zagrada ima prednost, a u zagradama riječi pred karticama', () => {
    expect(statedLength(['Pismeni dio: 18.000 do 30.000 slovnih znakova (do 7.000 riječi, 10 do 17 kartica).'])).toMatchObject({ min: 3000, max: 5000 })
    expect(statedLength(['Završni rad nosi 5 ECTS bodova (20 do 25 kartica, odnosno 5000 do 6000 riječi).'])).toMatchObject({ unit: 'rijeci', min: 5000, max: 6000 })
  })

  it('sažetak, životopis, citati i ključne riječi nisu opseg rada', () => {
    expect(statedLength(['Sažetak na jednoj kartici i životopis do 1800 znakova nemaju odgovarajući checkId.'])).toBeNull()
    expect(statedLength(['Citiranje je autor-godina; citate dulje od 35 riječi navesti u zasebnom odlomku.'])).toBeNull()
    expect(statedLength(['Sažetak i Summary sadrže 150-300 riječi i 3-5 ključnih riječi.'])).toBeNull()
    expect(statedLength(['Dostaviti sažetak do 20 rečenica te 6–8 ključnih riječi.'])).toBeNull()
  })

  it('opseg koji se razlikuje po odsjeku ne daje broj', () => {
    expect(statedLength(['Vrijednosti se razlikuju: Slikarski 5-15 kartica (Čl. 32); Kiparski 10-20 kartica (Čl. 39); Novi mediji 18000-30000 znakova, do 7000 riječi.'])).toBeNull()
  })

  it('dva opsega za različite vrste rada izvan zagrada: ne bira se nijedan', () => {
    expect(statedLength(['Preporučeni opseg je 40 kartica za odsječni, 80 kartica za međuodsječni rad (1 kartica = 1 800 znakova s bjelinama); preporuka.'])).toBeNull()
    expect(statedLength(['Opseg je 40 kartica za odsječni rad.'])).toMatchObject({ approx: 12000 })
  })

  it('opseg druge varijante rada ne vrijedi za ovu', () => {
    expect(statedLength(['Završni rad nosi 5 ECTS bodova; audiovizualna varijanta odgovara približno 150 sati rada, a tekstualna varijanta ima 5.000–6.000 riječi (Odluka 2026./2027.).'])).toBeNull()
  })

  it('negativna kontrola: tekst bez opsega daje null', () => {
    expect(statedLength([])).toBeNull()
    expect(statedLength(['Times New Roman 12, prored 1,5, margine 2,5 cm.', 'Stranica mora biti A4 formata.'])).toBeNull()
  })
})
