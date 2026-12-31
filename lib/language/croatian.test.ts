import { describe, expect, it } from 'vitest'

import { applySafeFixes, fixCroatian, lintCroatian, lintReport, RULE_IDS, SAFE_RULE_IDS } from './index'
import type { LanguageFinding } from './types'

const NB = ' '
const ids = (text: string, opts = {}) => lintCroatian(text, opts).map((f) => f.ruleId)
const has = (text: string, rule: string, opts = {}) => ids(text, opts).includes(rule)
const fixed = (text: string, opts = {}) => fixCroatian(text, opts).text

describe('navodnici', () => {
  it('niski i engleski navodnici postaju ravni, sadržaj ostaje', () => {
    expect(fixed('On kaže „tekst“ svima.')).toBe('On kaže "tekst" svima.')
    expect(fixed('On kaže “tekst” svima.')).toBe('On kaže "tekst" svima.')
    expect(fixed('On kaže „tekst” i «drugi» te ″treći″.')).toBe('On kaže "tekst" i "drugi" te "treći".')
  })
  it('jednostruki tipografski navodnici postaju ravni jednostruki', () => {
    expect(fixed('Kaže "on je rekao ‚ne‘ jučer" te d’Estaing.')).toBe('Kaže "on je rekao \'ne\' jučer" te d\'Estaing.')
  })
  it('negativna kontrola: ravni navodnici ostaju kakvi jesu, bez nalaza', () => {
    for (const t of ['On kaže "dobar dan" svima.', 'Rekao je "dobar dan svima.', 'Kaže "on je rekao \'ne\' jučer" jasno.', 'Kaže "on je rekao "ne" jučer" jasno.']) {
      expect(lintCroatian(t).filter((f) => f.ruleId.startsWith('navodnici'))).toHaveLength(0)
      expect(fixed(t)).toBe(t)
    }
  })
  it('zaštićena područja ostaju netaknuta (citat, literatura, URL, kod, engleski sažetak)', () => {
    const t = [
      'Vidi (Horvat, 2019: „citat“ 12) i https://primjer.hr/a-12-15 te `„k“`.',
      '',
      'Summary',
      '',
      'The results of this study are “clear” and the effect is that of “growth” in the sample.',
      '',
      '## Literatura',
      '',
      'Horvat, A. (2019) „Naslov“. Zagreb.',
    ].join('\n')
    expect(fixed(t)).toBe(t)
    expect(lintCroatian(t).filter((f) => f.ruleId === 'navodnici-tipografski')).toHaveLength(0)
  })
  it('URL uz navodnike ostaje netaknut, graničnici postaju ravni', () => {
    expect(fixed('Vidi „https://primjer.hr/a-12-15“ i „riječ“.')).toBe('Vidi "https://primjer.hr/a-12-15" i "riječ".')
  })
  it('izvan zaštićenih područja se mijenja, unutar ne (isti tekst)', () => {
    expect(fixed('Autor tvrdi „rast“ (Horvat, 2019: „rast“) i „pad“.')).toBe('Autor tvrdi "rast" (Horvat, 2019: „rast“) i "pad".')
  })
  it('krivotvoren nalaz u zaštićenom području se odbija', () => {
    const t = 'Vidi (Horvat, 2019: „citat“ 12).'
    const i = t.indexOf('„')
    const forged: LanguageFinding = { ruleId: 'navodnici-tipografski', severity: 'upozorenje', level: 'SIGNAL', start: i, end: i + 1, quote: '„', message: 'x', fix: '"' }
    expect(applySafeFixes(t, [forged])).toBe(t)
  })
})

describe('poruke nalaza', () => {
  it('poruke ne sadrže tipografske navodnike', () => {
    const t = 'Obzirom na to da li je tačno, ukoliko  neznam, slijedeći rad je u 2019 godini; a to je „tekst“.'
    const f = lintCroatian(t)
    expect(f.length).toBeGreaterThan(4)
    for (const x of f) expect(x.message).not.toMatch(/[„“”‚‘’]/)
  })
})

describe('brojevi', () => {
  it('engleske tisućice i decimale postaju hrvatske', () => {
    expect(fixed('Iznos je 1,234.56 eura i 1,234,567 ljudi.')).toBe('Iznos je 1.234,56 eura i 1.234.567 ljudi.')
  })
  it('jedna grupa od tri znamenke je hrvatska decimala, ne tisućice', () => {
    expect(has('Vrijednost 1,234 je mala.', 'tisucice-engleske')).toBe(false)
  })
  it('decimalna točka se označava bez popravka', () => {
    const f = lintCroatian('Prosjek je 3.14 bodova.').find((x) => x.ruleId === 'decimalna-tocka')
    expect(f?.quote).toBe('3.14')
    expect(f?.fix).toBeNull()
  })
  it('brojevi poglavlja, tablica i datumi nisu decimale', () => {
    expect(has('Vidi poglavlje 2.3 za detalje.', 'decimalna-tocka')).toBe(false)
    expect(has('Tablica 2.1 prikazuje rezultate.', 'decimalna-tocka')).toBe(false)
    expect(has('## 2.3 Metode', 'decimalna-tocka')).toBe(false)
    expect(has('Dana 12.9.2026. je održano.', 'decimalna-tocka')).toBe(false)
  })
  it('raspon brojeva dobiva en crticu', () => {
    expect(fixed('Vidi str. 12-15 i 3 - 5.')).toBe('Vidi str. 12–15 i 3–5.')
  })
  it('silazni raspon, ISBN, telefon i klasa se ne popravljaju', () => {
    expect(fixed('Odnos 15-12 je čudan.')).toBe('Odnos 15-12 je čudan.')
    expect(fixed('Šifra 602-04/25-11/40 i 091-123.')).toBe('Šifra 602-04/25-11/40 i 091-123.')
    expect(fixed('Knjiga 978-953-123-4.')).toBe('Knjiga 978-953-123-4.')
  })
  it('raspon godina dobiva točke i en crticu', () => {
    expect(fixed('U razdoblju 2019-2023 rast je velik.')).toBe('U razdoblju 2019.–2023. rast je velik.')
    expect(fixed('Do 2019.-2023. godine.')).toBe('Do 2019.–2023. godine.')
    expect(fixed('Bilo je to 2019-2023.')).toBe('Bilo je to 2019.–2023.')
    expect(lintCroatian('U razdoblju 2019.–2023. rast je velik.')).toHaveLength(0)
  })
  it('rednička točka uz godinu i stoljeće', () => {
    expect(fixed('U 2019 godini i 2020 godine; u 21 stoljeću.')).toBe('U 2019. godini i 2020. godine; u 21. stoljeću.')
  })
  it('kardinalni brojevi uz „godina“ ostaju', () => {
    expect(fixed('Prije 2000 godina i 20 stoljeća.')).toBe('Prije 2000 godina i 20 stoljeća.')
  })
  it('datum dobiva razmake', () => {
    expect(fixed('Održano 12.9.2026. u Zagrebu.')).toBe('Održano 12. 9. 2026. u Zagrebu.')
    expect(has('Verzija 40.13.2026 je izašla.', 'datum-razmaci')).toBe(false)
  })
})

describe('crtice', () => {
  const THREE = 'Rad je gotov - i to dobar. Plan je dug - ali jasan. Kraj je blizu - čini se.'
  it('umetnuta crtica više nije sigurni popravak: tekst ostaje, nalaz je oznaka s brojem u radu', () => {
    expect(fixed(THREE)).toBe(THREE)
    expect(fixed('Rad je gotov — i to dobar. Plan je dug – ali jasan. Kraj je blizu -- čini se.')).toBe('Rad je gotov — i to dobar. Plan je dug – ali jasan. Kraj je blizu -- čini se.')
    const hits = lintCroatian(THREE).filter((f) => f.ruleId === 'crtica-umetnuta')
    expect(hits).toHaveLength(3)
    for (const h of hits) {
      expect(h.fix).toBeNull()
      expect(h.message).toContain('3 u radu, najviše 2')
    }
    expect(SAFE_RULE_IDS.has('crtica-umetnuta')).toBe(false)
  })
  it('negativna kontrola: najviše dvije umetnute crtice u radu su dopuštene, en crtica u rasponu nije umetak', () => {
    expect(lintCroatian('Rad je gotov - i to dobar. Plan je dug – ali jasan.').filter((f) => f.ruleId === 'crtica-umetnuta')).toHaveLength(0)
    expect(lintCroatian('Godine 2019–2024 i str. 12–15 i 0 – 12 bodova, a-b. Rad je gotov - i to dobar. Plan je dug – ali jasan. Kraj je blizu — čini se.').filter((f) => f.ruleId === 'crtica-umetnuta')).toHaveLength(3)
    expect(lintCroatian('Godine 2019–2024, NN 177/04–151/25, str. 627–650.').filter((f) => f.ruleId === 'crtica-umetnuta')).toHaveLength(0)
  })
  it('broji se nad cijelim radom: dvije u ovom poglavlju i dvije drugdje su četiri', () => {
    const text = 'Rad je gotov - i to dobar. Plan je dug – ali jasan.'
    expect(lintCroatian(text, { profile: { asideDashesElsewhere: 2 } }).filter((f) => f.ruleId === 'crtica-umetnuta')).toHaveLength(2)
    expect(lintCroatian(text, { profile: { asideDashesElsewhere: 0 } }).filter((f) => f.ruleId === 'crtica-umetnuta')).toHaveLength(0)
    expect(lintReport(THREE).asideDashes).toBe(3)
    expect(lintReport('Bez crtica 2019–2024.').asideDashes).toBe(0)
  })
  it('oznaka na početku rečenice i tablični redak ne broje se kao umetak', () => {
    expect(lintCroatian('H1 – povezanost postoji. H2 – razlika ne postoji. n – broj; % – postotak. Rad je gotov - i to dobar. Plan je dug – ali jasan. Kraj je blizu — čini se.').filter((f) => f.ruleId === 'crtica-umetnuta')).toHaveLength(3)
    expect(lintCroatian('| a - b | c - d |\n| e - f | g - h |\n| i - j | k - l |').filter((f) => f.ruleId === 'crtica-umetnuta')).toHaveLength(0)
  })
  it('složenice sa spojnicom i popisi se ne diraju', () => {
    expect(fixed('društveno-politički odnosi')).toBe('društveno-politički odnosi')
    expect(fixed('- prva stavka\n- druga stavka')).toBe('- prva stavka\n- druga stavka')
  })
  it('nerazmaknuta duga crtica se samo označava', () => {
    expect(lintCroatian('riječ—riječ').find((f) => f.ruleId === 'crtica-duga')?.fix).toBeNull()
  })
})

describe('razmaci i interpunkcija', () => {
  it('dvostruki razmak se skuplja, tri i više samo označava', () => {
    expect(fixed('Prva  rečenica.')).toBe('Prva rečenica.')
    const t = 'Potpis   ovdje.'
    expect(has(t, 'dvostruki-razmak')).toBe(true)
    expect(fixed(t)).toBe(t)
  })
  it('razmak ispred interpunkcije se uklanja', () => {
    expect(fixed('Dobro , rekao je ; da .')).toBe('Dobro, rekao je; da.')
  })
  it('omjer 1 : 2 ostaje', () => {
    expect(fixed('Omjer je 1 : 2 u korist.')).toBe('Omjer je 1 : 2 u korist.')
  })
  it('razmak iza zareza', () => {
    expect(fixed('Ali,onda je otišao.')).toBe('Ali, onda je otišao.')
    expect(fixed('Iznos 3,5 i x,y.')).toBe('Iznos 3,5 i x,y.')
  })
  it('trotočje', () => {
    expect(fixed('Pa onda... ništa.')).toBe('Pa onda… ništa.')
    expect(fixed('Pa onda.... ništa.')).toBe('Pa onda.... ništa.')
  })
})

describe('nerazdvojni razmak', () => {
  it('postotak i jedinice', () => {
    expect(fixed('Rast od 12% i 5 km te 20°C.')).toBe(`Rast od 12${NB}% i 5${NB}km te 20${NB}°C.`)
    expect(fixed('Rast od 12 % i 5 kg.')).toBe(`Rast od 12${NB}% i 5${NB}kg.`)
    expect(fixed('Cijena 3,5 mil. eura.')).toBe(`Cijena 3,5${NB}mil. eura.`)
  })
  it('riječ iza broja nije jedinica', () => {
    expect(fixed('Bilo je 5 sati i 2 m2 prostora.')).toBe('Bilo je 5 sati i 2 m2 prostora.')
    expect(fixed('Bilo je 5 studenata.')).toBe('Bilo je 5 studenata.')
  })
  it('profil „bez“ ne dira %', () => {
    expect(fixed('Rast od 12%.', { profile: { percentSpacing: 'bez' } })).toBe('Rast od 12%.')
  })
})

describe('pravopis', () => {
  it('sigurna lista se popravlja uz očuvanje velikog slova', () => {
    expect(fixed('Uvjek su sudelovali; Izmedju njih, predpostavka je svijestan čin.')).toBe('Uvijek su sudjelovali; Između njih, pretpostavka je svjestan čin.')
    expect(fixed('Nećemo, ali čemo doći i uopče nije bitno.')).toBe('Nećemo, ali ćemo doći i uopće nije bitno.')
    expect(fixed('Je primjetio i rješiti će.')).toBe('Je primijetio i riješiti će.')
  })
  it('ispravne riječi se ne diraju', () => {
    const t = 'Uvijek smo sudjelovali između njih; svjestan sam i primijetio sam.'
    expect(lintCroatian(t)).toHaveLength(0)
  })
  it('kratice dobivaju točku', () => {
    expect(fixed('Npr je tako, tj nije.')).toBe('Npr. je tako, tj. nije.')
    expect(fixed('Tj. je dobro, npr. ovo.')).toBe('Tj. je dobro, npr. ovo.')
  })
  it('nespojena negacija', () => {
    expect(fixed('Neznam i nemogu.')).toBe('Ne znam i ne mogu.')
    expect(has('To je nemoguće.', 'ne-spojeno')).toBe(false)
  })
  it('slijedeći se samo označava', () => {
    expect(lintCroatian('Slijedeći korak je jasan.').find((f) => f.ruleId === 'pravopis-provjeri')?.fix).toBeNull()
  })
  it('gramatika se samo označava', () => {
    expect(has('Pitam se da li je tako.', 'da-li')).toBe(true)
    expect(has('Obzirom na rezultate.', 'obzirom-na')).toBe(true)
    expect(has('S obzirom na rezultate.', 'obzirom-na')).toBe(false)
    expect(has('Treba da se napravi.', 'da-prezent')).toBe(true)
    expect(has('Koliko brašna treba da bi se dobila propisana količina kruha?', 'da-prezent')).toBe(false)
    expect(has('Radio je sa kolegama.', 'sa-umjesto-s')).toBe(true)
    expect(has('Radio je sa sestrom i sa mnom.', 'sa-umjesto-s')).toBe(false)
    expect(has('Radio je s sestrom.', 's-umjesto-sa')).toBe(true)
    expect(has('Radio je s kolegama.', 's-umjesto-sa')).toBe(false)
    expect(has('Rekao je. Je li tako? Je pokazao.', 'enklitika-na-pocetku')).toBe(true)
    expect(has('Rekao je. Je li tako?', 'enklitika-na-pocetku')).toBe(false)
    expect(has('Rast je 5 postotaka.', 'postotaka')).toBe(true)
    const all = lintCroatian('Pitam se da li je tako. Treba da se napravi.')
    for (const f of all) expect(f.fix).toBeNull()
  })
})

describe('leksik i stil (samo označavanje)', () => {
  it('srbizmi i kalkovi', () => {
    expect(has('Evropska unija je tačna.', 'srbizam')).toBe(true)
    expect(has('Rad se bazira na podacima po pitanju rasta.', 'kalk')).toBe(true)
    expect(has('Analiza je izvršena od strane autora.', 'administrativni-stil')).toBe(true)
  })
  it('dijalekt tolerant isključuje leksička pravila', () => {
    expect(has('Evropska unija je tačna.', 'srbizam', { dialect: 'tolerant' })).toBe(false)
    expect(has('Rad se bazira na podacima.', 'kalk', { dialect: 'tolerant' })).toBe(false)
  })
  it('AI tikovi su stil bez popravka', () => {
    const t = 'Važno je napomenuti da rast raste. U današnjem svijetu sve je brzo. Zaključno, može se reći da je tako.'
    const f = lintCroatian(t).filter((x) => x.ruleId === 'ai-fraza')
    expect(f).toHaveLength(3)
    for (const x of f) { expect(x.severity).toBe('stil'); expect(x.fix).toBeNull() }
    expect(fixed(t)).toBe(t)
  })
  it('ponovljeni počeci rečenica', () => {
    const t = 'Rast je velik. Rast je stabilan. Rast je očekivan. Pad je malen.'
    const f = lintCroatian(t).filter((x) => x.ruleId === 'ponovljeni-pocetci')
    expect(f).toHaveLength(1)
    expect(f[0].quote).toBe('Rast')
    expect(f[0].start).toBe(t.lastIndexOf('Rast'))
    expect(has('Rast je velik. Pad je malen. Rast je očekivan. Rast je stabilan.', 'ponovljeni-pocetci')).toBe(false)
  })
  it('kratica ne razbija rečenicu u brojanju početaka', () => {
    expect(has('Rast je velik, npr. Rast je mali, tj. Rast pada. Pad je veći.', 'ponovljeni-pocetci')).toBe(false)
  })
})

describe('zaštićena područja', () => {
  const PROTECTED = [
    'Prema (Horvat, 2019: 12-15) rast je 1,234.56 i  dvostruko.',
    'Prema Horvatu (2019: 12-15) tvrdnja 3.14 stoji.',
    'Prema (Horvat i Kos, 2019a; Novak, 2020) i "ravno".',
    'Dokazano je (12-15) i (67,68) te [3,4] i [1-3].',
    'Vidi https://primjer.hr/a-b/12-15?x=1,234.56 ovdje .',
    'Vidi doi:10.1000/abc-123.456 ili 10.1007/s11-2019-2023.',
    'Kod `a  -  b "x" 12-15` i dalje.',
    'ISBN 978-953-123-456-7 ostaje.',
    'Pisao je na info@primjer-fakultet.hr  danas.',
  ]
  for (const text of PROTECTED) {
    it(`bez nalaza i bez promjene: ${text.slice(0, 40)}`, () => {
      for (const f of lintCroatian(text)) {
        // svaki preostali nalaz mora biti izvan zaštićenih dijelova
        expect(['(Horvat, 2019: 12-15)', '(12-15)', '(67,68)', '[3,4]', '[1-3]', 'https://primjer.hr/a-b/12-15?x=1,234.56', '10.1000/abc-123.456', '10.1007/s11-2019-2023']).not.toContain(f.quote)
      }
      const out = fixCroatian(text).text
      for (const keep of ['(Horvat, 2019: 12-15)', '(2019: 12-15)', '(Horvat i Kos, 2019a; Novak, 2020)', '(12-15)', '(67,68)', '[3,4]', '[1-3]', 'https://primjer.hr/a-b/12-15?x=1,234.56', '10.1000/abc-123.456', '10.1007/s11-2019-2023', '`a  -  b "x" 12-15`', '978-953-123-456-7', 'info@primjer-fakultet.hr']) {
        if (text.includes(keep)) expect(out).toContain(keep)
      }
    })
  }

  it('sadržaj citiranog teksta u ravnim navodnicima se ne mijenja', () => {
    const t = 'Autor piše: "rast od 12% u 2019-2023 je  velik - i bazira se na 1,234.56" kao dokaz.'
    expect(fixed(t)).toBe(t)
    expect(lintCroatian(t)).toHaveLength(0)
  })
  it('niski navodnici štite sadržaj, graničnici postaju ravni', () => {
    const t = 'Autor: „rast od 12%  velik - da“ i vani 12%.'
    expect(fixed(t)).toBe(`Autor: "rast od 12%  velik - da" i vani 12${NB}%.`)
  })
  it('popis literature se ne dira', () => {
    const t = 'Rast je 12%.\n\n## Literatura\n\nHorvat, A. (2019)  Naslov - podnaslov. Zagreb, 2019-2020. "Citat" 12-15.'
    const out = fixed(t)
    expect(out.startsWith(`Rast je 12${NB}%.`)).toBe(true)
    expect(out.endsWith(t.slice(t.indexOf('## Literatura')))).toBe(true)
  })
  it('engleski sažetak se preskače', () => {
    const t = 'Rast je 12%.\n\n## Summary\n\nGrowth is 12% in 2019-2023 and  it is "high".\n\n## Zaključak\n\nPad je 5%.'
    const out = fixed(t)
    expect(out).toContain('Growth is 12% in 2019-2023 and  it is "high".')
    expect(out).toContain(`Pad je 5${NB}%.`)
  })
  it('engleski odlomak bez naslova se preskače', () => {
    const t = 'The results of the study are that the growth in the sector was 12% in the period.\n\nRast od 12%.'
    expect(lintCroatian(t).map((f) => f.start).every((s) => s > t.indexOf('\n\n'))).toBe(true)
  })
})

describe('sigurni popravci', () => {
  const CORPUS = [
    'On kaže "dobar dan" i  piše 12% u 2019-2023, str. 12-15 - sasvim ,tako ... Npr je 1,234.56 km i 5 kg.',
    'Rekao je “nešto” 12.9.2026. u 2020 godini, a to je 3 - 4 puta.',
    'Uvjek ,izmedju  nas "kaže" (Horvat, 2019) da neznam; tj 5% rast.',
    '"A" "B" "C" 2019.-2023. i 1,234,567 ljudi...',
    'Tekst - bez  svega , ali  s "navodnicima "unutra"" i 20°C.',
    'Prosjek 3.14 i 100€ te 12%-tni rast u 21 stoljeću.',
    '  - stavka\n\n  Tekst  ,  gotov .',
    'Pa  ,  .  ; ... ... "..."',
  ]
  it('drugi prolaz je no-op (idempotencija)', () => {
    for (const text of CORPUS) {
      const once = applySafeFixes(text, lintCroatian(text))
      const twice = applySafeFixes(once, lintCroatian(once))
      const stable = fixCroatian(text).text
      expect(fixCroatian(stable).text).toBe(stable)
      expect(fixCroatian(stable).rounds).toBe(0)
      expect(twice === once || fixCroatian(once).text === stable).toBe(true)
    }
  })
  it('idempotencija na generiranom korpusu (determinističko sjeme)', () => {
    const pieces = ['riječ', ' ', '  ', ' - ', ', ', ' ,', '.', ' .', '"', '“', '”', '„', '12%', '12 %', '5 km', '12-15', '2019-2023', '2019.-2023.', '1,234.56', '3.14', '...', '(Horvat, 2019)', 'https://a.hr/x-1', 'npr', '2019 godine', '12.9.2026.', '—', 'izmedju', '\n']
    let seed = 12345
    const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed }
    for (let i = 0; i < 300; i++) {
      let t = ''
      for (let k = 0; k < 14; k++) t += pieces[rnd() % pieces.length]
      const stable = fixCroatian(t).text
      expect(fixCroatian(stable).text).toBe(stable)
      const once = applySafeFixes(t, lintCroatian(t))
      expect(fixCroatian(once).text).toBe(stable)
      for (const f of lintCroatian(t)) expect(t.slice(f.start, f.end)).toBe(f.quote)
    }
  })
  it('određenost: isti ulaz daje iste nalaze', () => {
    for (const text of CORPUS) expect(lintCroatian(text)).toEqual(lintCroatian(text))
  })
  it('primjenjuju se samo pravila označena sigurnima', () => {
    const t = 'Pitam se da li je tako.'
    const forged: LanguageFinding = { ruleId: 'da-li', severity: 'greska', level: 'SIGNAL', start: 9, end: 14, quote: 'da li', message: 'x', fix: 'je li' }
    expect(applySafeFixes(t, [forged])).toBe(t)
    const fakeRule: LanguageFinding = { ruleId: 'nepoznato', severity: 'greska', level: 'SIGNAL', start: 0, end: 5, quote: 'Pitam', message: 'x', fix: 'X' }
    expect(applySafeFixes(t, [fakeRule])).toBe(t)
  })
  it('zastarjeli i krivotvoreni nalazi nemaju učinka', () => {
    const t = 'Rast od 12% je velik.'
    const [f] = lintCroatian(t).filter((x) => x.fix !== null)
    expect(applySafeFixes('Drugi tekst 12% ovdje.', [f])).toBe('Drugi tekst 12% ovdje.')
    const inCitation = 'Vidi (Horvat, 2019: 12-15) ovdje.'
    const bad: LanguageFinding = { ruleId: 'raspon-spojnica', severity: 'greska', level: 'SIGNAL', start: inCitation.indexOf('12-15'), end: inCitation.indexOf('12-15') + 5, quote: '12-15', message: 'x', fix: '12–15' }
    expect(applySafeFixes(inCitation, [bad])).toBe(inCitation)
  })
  it('navodnik: popravak koji nije ravni navodnik se odbija', () => {
    const t = 'Kaže „tekst“ jasno.'
    const f = lintCroatian(t).find((x) => x.ruleId === 'navodnici-tipografski')!
    expect(applySafeFixes(t, [{ ...f, fix: '„drugi sadržaj“' }])).toBe(t)
  })
  it('svaki sigurni nalaz ima popravak, svaki nesigurni nema', () => {
    for (const text of CORPUS) {
      for (const f of lintCroatian(text)) {
        if (!SAFE_RULE_IDS.has(f.ruleId)) expect(f.fix).toBeNull()
        expect(text.slice(f.start, f.end)).toBe(f.quote)
      }
    }
  })
  it('sva sigurna pravila su poznata i imenovana', () => {
    expect([...SAFE_RULE_IDS].every((id) => RULE_IDS.includes(id))).toBe(true)
  })
  it('profil može isključiti pravilo', () => {
    expect(has('Prva  rečenica.', 'dvostruki-razmak', { profile: { disabledRules: ['dvostruki-razmak'] } })).toBe(false)
  })
})

describe('lintReport', () => {
  it('zbraja po težini i pravilu', () => {
    const r = lintReport('On kaže „da“ i  piše 12%. Važno je napomenuti da je tako.')
    expect(r.total).toBe(Object.values(r.byRule).reduce((a, b) => a + b, 0))
    expect(r.total).toBe(r.bySeverity.greska + r.bySeverity.upozorenje + r.bySeverity.stil)
    expect(r.byRule['navodnici-tipografski']).toBe(2)
    expect(r.byRule['ai-fraza']).toBe(1)
    expect(r.safeFixable).toBeGreaterThanOrEqual(3)
    expect(r.words).toBeGreaterThan(8)
  })
  it('prazan tekst je čist', () => {
    expect(lintReport('')).toMatchObject({ total: 0, safeFixable: 0 })
    expect(lintCroatian('')).toEqual([])
  })
  it('čist tekst nema nalaza', () => {
    expect(lintCroatian(`Rast je u 2019. godini iznosio 12${NB}% (Horvat, 2019). Rezultati su jasni.`)).toHaveLength(0)
  })
})

describe('dopune iz provjeri_jezik.py i glas_fpzg.md (RP5)', () => {
  it('"Isti je" kao zamjenica na početku rečenice se označava, ali ne kao pridjev', () => {
    expect(has('Nalaz je jasan. Isti je potvrđen.', 'isti-kao-zamjenica')).toBe(true)
    expect(has('Isti autor tvrdi drugo.', 'isti-kao-zamjenica')).toBe(false)
  })
  it('redni broj uz razred i poglavlje traži točku, i samo se označava', () => {
    const f = lintCroatian('To stoji u 3 poglavlju.').find((x) => x.ruleId === 'redni-broj-bez-tocke')
    expect(f?.fix).toBeNull()
    expect(has('To stoji u 3. poglavlju.', 'redni-broj-bez-tocke')).toBe(false)
  })
  it('niječnica uz "radi" i "zna" piše se odvojeno (sigurni popravak)', () => {
    expect(fixed('On neradi i nezna.')).toBe('On ne radi i ne zna.')
    expect(has('On ne radi.', 'ne-spojeno')).toBe(false)
  })
  it('"Sa" na početku rečenice pred riječju koja ne počinje na s, š, z, ž je pogreška', () => {
    expect(has('Sa dobrim razlogom.', 'sa-umjesto-s')).toBe(true)
    expect(has('Sa svim autorima.', 'sa-umjesto-s')).toBe(false)
  })
  it('šablone iz glas_fpzg.md §6 se označavaju kao stil, bez popravka', () => {
    const f = lintCroatian('Cilj rada je sistematizirati literaturu. Rad je strukturiran u pet poglavlja.').filter((x) => x.ruleId === 'fpzg-sablona')
    expect(f).toHaveLength(2)
    expect(f.every((x) => x.severity === 'stil' && x.fix === null)).toBe(true)
    expect(has('Cilj rada je pokazati razliku među strankama.', 'fpzg-sablona')).toBe(false)
  })
  it('svaki nalaz lektora ima razinu SIGNAL', () => {
    const all = lintCroatian('Cilj rada je sistematizirati. Pitam se da li je tako - i to 12% u 3 poglavlju.')
    expect(all.length).toBeGreaterThan(3)
    expect(all.every((f) => f.level === 'SIGNAL')).toBe(true)
  })
})
