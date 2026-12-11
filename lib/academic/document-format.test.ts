import { readFileSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { cityFromInstitution, citationLayout, partKeys, FORMAT_DEFAULTS, formatNotes, formatReport, resolveDocumentFormat, SOURCE_LABEL } from './document-format'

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
    const keys = new Set(pack.profiles.map((profile) => profile.citation).filter((key): key is string => Boolean(key)))
    const unknown = [...keys].filter((key) => citationLayout(key) === 'nepoznato')
    expect(unknown).toEqual(['custom'])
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
