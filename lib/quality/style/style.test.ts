// Negativne kontrole po dimenziji (RP5): svaka provjera pali na losem ulazu i ne pali na ispravljenom ulazu.
// Pragovi su iz paketa katedra-pkg (stil_pipeline.md §1, glas_fpzg.md §7); ovdje se dokazuje samo ponasanje, ne brojke.

import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { checkStyle } from './index'

const ids = (text: string, opts: Parameters<typeof checkStyle>[1] = {}) => checkStyle(text, opts).findings.map((f) => f.id)
const repeat = (s: string, n: number) => Array.from({ length: n }, () => s).join(' ')

describe('check_ai_style: dimenzije', () => {
  it('kohezija: tekst bez veznih sredstava pali, tekst s veznicima ne pali', () => {
    const bare = repeat('Autor opisuje model.', 12)
    expect(ids(bare)).toContain('kohezija-niska')
    const linked = repeat('Autor opisuje model jer je koristan, pa ga mjeri, međutim ipak dok premda iako stoga.', 4)
    expect(ids(linked)).not.toContain('kohezija-niska')
  })
  it('ritam: staccato pali medijan i udio kratkih', () => {
    const r = ids(repeat('Rad je kratak.', 20))
    expect(r).toContain('medijan-prekratak')
    expect(r).toContain('udio-kratkih')
  })
  it('pocetci: isti pocetak iznad praga pali, varirani ne pali', () => {
    const same = 'Rezultat je jasan. Rezultat je mali. Rezultat je stabilan. Rezultat je nov. Rezultat je star.'
    expect(ids(same)).toContain('pocetak-ponovljen')
    const varied = 'Rezultat je jasan. Nalaz je mali. Odnos je stabilan. Uzorak je nov. Okvir je star.'
    expect(ids(varied)).not.toContain('pocetak-ponovljen')
  })
  it('atribucija: isti glagol iznad praga pali, varirani ne pali', () => {
    expect(ids(repeat('Horvat navodi nalaz.', 5))).toContain('glagol-atribucije')
    expect(ids('Horvat navodi nalaz. Marić tvrdi isto. Kovač ističe razliku. Novak pokazuje obrazac. Perić utvrđuje uzrok.')).not.toContain('glagol-atribucije')
  })
  it('fraze: tik iznad praga pali, jedna pojava ne pali', () => {
    expect(ids('Riječ je o modelu. Riječ je o uzorku.')).toContain('fraza-tik')
    expect(ids('Riječ je o modelu. Uzorak je malen.')).not.toContain('fraza-tik')
  })
  it('ograde (kvar 169): gusto odricanje pali, oprezan tekst ne pali', () => {
    const dense = 'Autori nalaze povezanost, a ne uzročnost. To ne dokazuje učinak. Nalaz nije dokaz uzroka.'
    expect(ids(dense)).toContain('ograde-gustoca')
    const calm = 'Autori nalaze povezanost između dvije mjere. Učinak se dodatno provjerava u metodologiji i zaključku rada, s opisanim ograničenjima uzorka koja su navedena na jednom mjestu.'
    expect(ids(calm)).not.toContain('ograde-gustoca')
  })
  it('svaki nalaz ai-style je SIGNAL', () => {
    for (const f of checkStyle(repeat('Rad je kratak.', 20)).findings) expect(f.level).toBe('SIGNAL')
  })
})

describe('provjeri_zamke_proze: zamke a do f', () => {
  it('a) zarez + veliko slovo', () => {
    expect(ids('Rezultati su jasni, Međutim nisu potpuni.')).toContain('zarez-veliko')
    expect(ids('Rezultati su jasni. Međutim nisu potpuni.')).not.toContain('zarez-veliko')
  })
  it('b) spojna crtica: tri umetka u radu pale, dva ne; en crtica u rasponu nikad', () => {
    expect(ids('Rad je gotov — i to dobar. Plan je dug – ali jasan. Kraj je blizu — čini se.')).toContain('spojna-crtica-rad')
    expect(ids('Rad je gotov – i to dobar. Plan je dug – ali jasan. Razdoblje 2019–2024 i str. 12–15.')).not.toContain('spojna-crtica-rad')
  })
  it('b) dvotocka: gusta pali, rijetka ne pali', () => {
    expect(ids('Prvo: a. Drugo: b. Treće: c. Četvrto: d. Peto: e.')).toContain('dvotocka-gustoca')
    expect(ids('Prvo se mjeri a. Drugo se mjeri b. Treće se mjeri c. Četvrto se mjeri d.')).not.toContain('dvotocka-gustoca')
  })
  it('c) kostur odlomka: tri uzastopna odlomka iste sheme pale, dva ne', () => {
    const three = 'Prvo, mjerimo uzorak.\n\nDrugo, mjerimo vrijeme.\n\nTreće, mjerimo mjesto.'
    expect(ids(three)).toContain('kostur-odlomka')
    const two = 'Prvo, mjerimo uzorak.\n\nDrugo, mjerimo vrijeme.\n\nUzorak je malen i zato se mjeri posebno.'
    expect(ids(two)).not.toContain('kostur-odlomka')
  })
  it('d) jedinice: udio i postotak zajedno pale, samo postotak ne pali', () => {
    expect(ids('Udio iznosi 12 %, odnosno 0,12.')).toContain('jedinice')
    expect(ids('Udio iznosi 12 % uzorka.')).not.toContain('jedinice')
  })
  it('e) jednokratna brojka uz citat je info, a ne nalaz koji blokira', () => {
    const f = checkStyle('Uzorak čini 1.250 ispitanika (Marić i Horvat, 2020: 33).').findings.filter((x) => x.id === 'brojka-jednokratna')
    expect(f).toHaveLength(1)
    expect(f[0].severity).toBe('info')
    expect(ids('Uzorak čini 1.250 ispitanika (Marić i Horvat, 2020: 33). Isto vrijedi za 1.250 ispitanika u tablici.')).not.toContain('brojka-jednokratna')
  })
  it('f) doseg uz citat: kvantifikator uz citat pali, bez citata ne pali', () => {
    expect(ids('Svi autori slažu se da je učinak slab (Perić, 2019: 21).')).toContain('doseg-uz-citat')
    expect(ids('Svi autori slažu se da je učinak slab.')).not.toContain('doseg-uz-citat')
    expect(ids('Prvi put je mjereno (Perić, 2019: 21).')).not.toContain('doseg-uz-citat')
  })
  it('zamke e i f rade i za brojčane citate, ključeve i fusnote; isti tekst bez citata ne daje nalaz', () => {
    const ids = (text: string, citationStyle: 'vancouver' | 'ieee' | 'legal-footnote') => { const r = checkStyle(text, { citationStyle }); expect(r.skipped).toEqual([]); return r.findings.map((f) => f.id) }
    for (const [cite, style] of [[' [1].', 'ieee'], [' (3).', 'vancouver'], [' [@kim2020-b7f8s].', 'ieee'], ['.^[Bilić, Radno pravo, 2021, str. 12.]', 'legal-footnote']] as const) {
      expect(ids(`Svi autori slažu se da učinak iznosi 47 posto${cite} Slijedi rasprava.`, style)).toEqual(expect.arrayContaining(['doseg-uz-citat', 'brojka-jednokratna']))
    }
    expect(ids('Svi autori slažu se da učinak iznosi 47 posto. Slijedi rasprava.', 'vancouver')).not.toEqual(expect.arrayContaining(['doseg-uz-citat']))
    // Učestalost i nabrojena cjelina nisu doseg tvrdnje.
    expect(ids('Položaj se mijenja svaka četiri sata u sve tri ustanove [1].', 'ieee')).not.toContain('doseg-uz-citat')
    // Citat u sljedećoj rečenici ne vrijedi za ovu.
    expect(ids('Svi autori slažu se. Učinak je slab [1].', 'ieee')).not.toContain('doseg-uz-citat')
  })
  it('fusnote, natpisi, jednadžbe i popis literature nisu proza', () => {
    const note = '^[Bărbulescu v. Romania, application no. 61496/08, Europski sud za ljudska prava, 2017: t. 121; vidi i ZR (2014): NN 93/14, 127/17, 98/19, 151/22 i 64/23 te OUZP (2016): čl. 88. i uvodna izjava 155.]'
    const prose = 'Poslodavac mora radnika unaprijed obavijestiti o nadzoru i njegovu opsegu, budući da bez toga nema zakonite osnove.'
    const list = Array.from({ length: 12 }, (_, i) => `${i + 1}. Horvat A. Naslov rada. Dostupno na: https://primjer.hr/${i}`).join('\n')
    const apparatus = 'Tablica: Obilježja uzorka\n| a | b |\nIzvor: vlastito istraživanje\n\nBPFO = (z/2) · f_r · (1 − γ) (4)'
    const r = checkStyle(`# 1. Analiza\n\n${Array.from({ length: 8 }, () => prose + note).join('\n\n')}\n\n${apparatus}\n\n# Literatura\n\n${list}`, { citationStyle: 'legal-footnote' })
    const ids = r.findings.map((f) => `${f.id}:${f.key ?? ''}`)
    expect(ids.filter((id) => /najdulja|dvotocka|dostupno|romania/.test(id))).toEqual([])
    expect(r.measures.aiStyle?.connectives.no).toBeUndefined()
    // Negativna kontrola: ista duljina u samoj prozi jest nalaz.
    expect(checkStyle(`${Array.from({ length: 60 }, () => 'riječ').join(' ')}.`).findings.map((f) => f.id)).toContain('najdulja-recenica')
  })
})

describe('ponavljanja i meta-napomene', () => {
  it('staccato iz check_repetition pali, duge rečenice ne pale', () => {
    expect(ids(repeat('Rad je kratak.', 20))).toContain('staccato-kratke')
    expect(ids(repeat('Rad opisuje model koji se primjenjuje na uzorak ispitanika tijekom cijelog razdoblja istraživanja.', 6))).not.toContain('staccato-kratke')
  })
  it('meta-napomena usred proze je HARD, fiksni marker nije', () => {
    const bad = checkStyle('Uzorak je malen. Napomena za studenta: dopuniti stranicu prije predaje. Zaključak slijedi.').findings
    expect(bad.filter((f) => f.id === 'meta-napomena').map((f) => f.level)).toEqual(['HARD'])
    const good = checkStyle('Uzorak je malen (Perić, 2019: [PROVJERI STR.]). Tvrdnja traži izvor [TREBA IZVOR]. Zaključak slijedi.').findings
    expect(good.some((f) => f.id === 'meta-napomena')).toBe(false)
  })
})

describe('poglavlje-02: done-kriterij RP5', () => {
  const text = fs.readFileSync(path.join(__dirname, 'fixtures', 'poglavlje-02.txt'), 'utf8')
  it('prijavljuje meta-napomenu u prozi (HARD)', () => {
    expect(checkStyle(text).findings.some((f) => f.id === 'meta-napomena' && f.level === 'HARD')).toBe(true)
  })
  it('mjeri gustocu ograda iz kvara 169 (16 pojava; bez naslova i natpisa u nazivniku 4,1 na 1.000 riječi, paritetna mjera paketa je 4,0)', () => {
    const m = checkStyle(text).measures.aiStyle!
    expect(m.hedges).toBe(16)
    expect(m.hedgesPer1000).toBe(4.1)
  })
})
