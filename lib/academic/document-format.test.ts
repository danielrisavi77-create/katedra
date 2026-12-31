import { readFileSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { cityFromInstitution, citationLayout, partKeys, FORMAT_DEFAULTS, formatNotes, formatReport, resolveDocumentFormat, SOURCE_LABEL } from './document-format'

describe('resolveDocumentFormat: datum pristupa', () => {
  it('profil koji ga traži ili izričito ne traži nosi to pravilo, bez podatka ostaje zadano da', () => {
    expect(resolveDocumentFormat({ profileFound: true, accessDate: true }).accessDate).toEqual({ value: true, source: 'profil' })
    expect(resolveDocumentFormat({ profileFound: true, accessDate: false }).accessDate).toEqual({ value: false, source: 'profil' })
    expect(resolveDocumentFormat({ profileFound: true }).accessDate).toEqual({ value: true, source: 'zadano' })
  })
})

describe('resolveDocumentFormat', () => {
  it('uzima font, veličinu, prored i citatni stil iz profila, ostalo ostaje zadano', () => {
    const format = resolveDocumentFormat({ profileFound: true, status: 'verified', font: 'Arial', size: 11, spacing: 1.15, citation: 'vancouver', sections: ['sažetak', 'sadržaj', 'uvod'] })
    expect(format.font).toEqual({ value: 'Arial', source: 'profil' })
    expect(format.size).toEqual({ value: 11, source: 'profil' })
    expect(format.lineSpacing).toEqual({ value: 1.15, source: 'profil' })
    expect(format.citation).toEqual({ value: { key: 'vancouver', layout: 'brojcani' }, source: 'profil' })
    expect(format.tocPosition).toEqual({ value: { before: ['sazetak'], after: ['uvod'], beforeLabels: ['sažetak'] }, source: 'profil' })
    expect(format.marginsCm).toEqual({ value: FORMAT_DEFAULTS.marginsCm, source: 'zadano' })
    expect(format.bibliographyHangingCm.value).toBe(0)
  })

  it('margine, poravnanje i shema brojeva stranica iz Lektinih pravila kad ih profil nosi', () => {
    const format = resolveDocumentFormat({ profileFound: true, margins: { top: 2.5, right: 2.5, bottom: 2.5, left: 3.5 }, justify: true, pageNumbering: 'rimski-pa-arapski' })
    expect(format.marginsCm).toEqual({ value: { top: 2.5, right: 2.5, bottom: 2.5, left: 3.5 }, source: 'profil' })
    expect(format.justified).toEqual({ value: true, source: 'profil' })
    expect(format.pageNumbers).toEqual({ value: { position: 'dolje-desno', titlePageNumbered: false, scheme: 'rimski-pa-arapski' }, source: 'profil' })
    const report = formatReport(format)
    expect(report.find((line) => line.key === 'marginsCm')?.value).toBe('gore 2,5, desno 2,5, dolje 2,5, lijevo 3,5 cm')
    expect(report.find((line) => line.key === 'pageNumbers')?.value).toBe('dolje desno, rimski brojevi prije Uvoda, arapski od 1 u Uvodu')
    // Bez sheme u profilu: neprekinuto i zadano.
    expect(resolveDocumentFormat({ profileFound: true }).pageNumbers).toEqual({ value: { position: 'dolje-desno', titlePageNumbered: false, scheme: 'neprekinuto' }, source: 'zadano' })
  })

  it('naslovnica i fusnote iz profila: dodatni retci bez sveučilišta i sastavnice, predložak, mentor i veličina', () => {
    const format = resolveDocumentFormat({
      profileFound: true, institution: 'Sveučilište u Zagrebu', unitName: 'Pravni fakultet', footnoteSize: 10,
      titlePage: { lines: ['Sveučilište u Zagrebu', 'Pravni fakultet', 'Studijski centar socijalnog rada'], typography: 'social-work', mentorRequired: true },
    })
    expect(format.titlePage).toEqual({ value: { template: 'socijalni-rad', extraLines: ['Studijski centar socijalnog rada'], mentorRequired: true }, source: 'profil' })
    expect(format.footnoteSize).toEqual({ value: 10, source: 'profil' })
    const line = formatReport(format).find((item) => item.key === 'titlePage')?.value
    expect(line).toContain('uz redak: Studijski centar socijalnog rada')
    expect(line).toContain('mentor obvezan')
    // Bez podataka: opći predložak i 10 pt, oboje zadano.
    const empty = resolveDocumentFormat({ profileFound: true })
    expect(empty.titlePage).toEqual({ value: { template: 'opci-predlozak', extraLines: [], mentorRequired: false }, source: 'zadano' })
    expect(empty.footnoteSize).toEqual({ value: 10, source: 'zadano' })
  })

  it('bez profila je sve zadano i tako se prijavljuje studentu', () => {
    const format = resolveDocumentFormat({ profileFound: false })
    const report = formatReport(format)
    expect(report.every((line) => line.source === 'zadano')).toBe(true)
    expect(report.find((line) => line.key === 'font')?.value).toBe('Times New Roman')
    expect(SOURCE_LABEL.zadano).toBe('zadano, provjeri s mentorom')
    expect(formatNotes({ profileFound: false })[0]).toMatch(/nije odabran/)
    expect(formatNotes({ profileFound: false, packUnavailable: true })[0]).toMatch(/nije dostupan/)
  })

  it('negativna kontrola: vrijednost iz profila nije prijavljena kao zadana', () => {
    const report = formatReport(resolveDocumentFormat({ profileFound: true, font: 'Calibri' }))
    expect(report.find((line) => line.key === 'font')).toMatchObject({ value: 'Calibri', source: 'profil' })
    expect(report.find((line) => line.key === 'size')?.source).toBe('zadano')
  })

  it('citatni stil studenta vrijedi kad profil šuti, profil ima prednost', () => {
    expect(resolveDocumentFormat({ profileFound: false }, { citationStyle: 'APA 7' }).citation).toEqual({ value: { key: 'apa7', layout: 'autor-godina' }, source: 'student' })
    expect(resolveDocumentFormat({ profileFound: true, citation: 'harvard' }, { citationStyle: 'APA 7' }).citation.source).toBe('profil')
    expect(resolveDocumentFormat({ profileFound: false }, { citationStyle: 'nešto treće' }).citation.source).toBe('zadano')
  })

  it('sadržaj odmah iza naslovnice kad profil počinje sa sadržajem ili ga ne navodi', () => {
    expect(resolveDocumentFormat({ profileFound: true, sections: ['naslovnica', 'sadržaj', 'uvod'] }).tocPosition).toEqual({ value: { before: [], after: ['uvod'], beforeLabels: [] }, source: 'profil' })
    expect(resolveDocumentFormat({ profileFound: true, sections: ['uvod', 'zaključak'] }).tocPosition.source).toBe('zadano')
  })

  it('razvrstava oznake dijelova iz kataloga', () => {
    expect(partKeys('sažetak / abstract')).toEqual(['sazetak', 'summary'])
    expect(partKeys('abstract (sažetak na engleskom)')).toEqual(['summary'])
    expect(partKeys('Sažetak i ključne riječi')).toEqual(['sazetak', 'kljucne'])
    expect(partKeys('izjava o izvornosti')).toEqual(['izjava'])
    expect(partKeys('Popis literature')).toEqual(['literatura'])
    expect(partKeys('popis tablica')).toEqual(['popis'])
    expect(partKeys('Razrada teme')).toEqual(['tijelo'])
    expect(partKeys('naslovna stranica')).toEqual([])
    const report = formatReport(resolveDocumentFormat({ profileFound: true, sections: ['izjava o izvornosti', 'sadržaj', 'uvod'] }))
    expect(report.find((line) => line.key === 'tocPosition')?.value).toBe('iza dijelova: izjava o izvornosti')
  })

  it('svaki citatni ključ iz kataloga ima poznat raspored ili ga otvoreno ne zna', () => {
    const pack = JSON.parse(readFileSync(path.join(process.cwd(), 'public/katedra-pack.json'), 'utf8')) as { profiles: Array<{ citation?: string }> }
    const keys = new Set(pack.profiles.map((profile) => profile.citation).filter((key): key is string => typeof key === 'string' && Boolean(key)))
    const unknown = [...keys].filter((key) => citationLayout(key) === 'nepoznato')
    expect(unknown).toEqual(['custom'])
  })

  it('student vidi ograničenje i kada profil s vlastitim stilom ima potvrđeni status', () => {
    expect(formatNotes({ profileFound: true, status: 'verified', citation: 'custom' }).join(' ')).toContain('Provjera fakultetskog citatnog stila nije dostupna')
  })

  it('izvještaj ne sadrži ocjenu ni tvrdnju o ispravnosti', () => {
    const text = formatReport(resolveDocumentFormat({ profileFound: true, font: 'Arial' })).map((line) => `${line.label} ${line.value}`).join(' ')
    expect(text).not.toMatch(/ispravn|usklađen|bodov|score|\/100|%/i)
  })
})

describe('cityFromInstitution', () => {
  it('izvodi mjesto iz lokativa sveučilišta, nepoznato ostaje prazno', () => {
    expect(cityFromInstitution('Sveučilište u Zagrebu')).toBe('Zagreb')
    expect(cityFromInstitution('Sveučilište Josipa Jurja Strossmayera u Osijeku')).toBe('Osijek')
    expect(cityFromInstitution('Sveučilište u Slavonskom Brodu')).toBe('Slavonski Brod')
    expect(cityFromInstitution('Veleučilište Aspira')).toBeUndefined()
    expect(cityFromInstitution(undefined)).toBeUndefined()
  })
})
