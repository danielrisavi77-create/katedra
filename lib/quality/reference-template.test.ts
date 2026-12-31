// Usporedba lokalnih oglednih predložaka. Ne preuzima izvorne tekstove ni modele.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { Packer } from 'docx'
import mammoth from 'mammoth'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'

import { resolveDocumentFormat } from '../academic/document-format'
import { loadDocumentFacts } from '../academic/profile-hint-client'
import { PACK_REVISION } from '../academic/pack-facts'
import type { PackProfile } from '../agents/pack-profile.server'
import { createManuscript, createSection, plainTextDocument } from '../manuscript/model'
import { buildManuscriptDocument } from '../manuscript/docx-document'
import { PACK_TEXT, packWorks } from './cijeli-rad-paket'
import { validateObranjeniCase } from './obranjeni/case'
import { caseSpec } from './obranjeni/spec'

const folder = 'evals/obranjeni'
const files = readdirSync(folder).filter(name => /^dabar-[a-z]+-\d+\.json$/.test(name)).sort()
const pack = JSON.parse(PACK_TEXT) as { profiles: PackProfile[] }
const profiles = new Map(pack.profiles.map(p => [p.id, p]))
beforeAll(() => vi.stubGlobal('fetch', async () => new Response(PACK_TEXT)))
afterAll(() => vi.unstubAllGlobals())

it('svaka podržana kombinacija ima format i zadržava profil pri izvozu', async () => {
  const works = packWorks()
  const missing: string[] = []
  for (const { profileId, unitId, workType } of works) {
    const facts = await loadDocumentFacts(profileId, unitId)
    const format = resolveDocumentFormat(facts, {unitId})
    if (!format.font.value || !(format.size.value > 0) || facts.packUnavailable ||
        (profileId && (!facts.profileFound || facts.hint?.id !== profileId))) {
      missing.push([unitId, workType, profileId].join('/'))
    }
  }
  expect(missing).toEqual([])
  expect(works.length).toBeGreaterThanOrEqual(profiles.size)
}, 60000)

it('čuva najmanje 12 referentnih slučajeva', () => expect(files.length).toBeGreaterThanOrEqual(12))
it.each(files)('izrađuje ogledni Word prema profilu za %s', async file => {
  const checked = validateObranjeniCase(JSON.parse(readFileSync(folder+'/'+file,'utf8')))
  if (!checked.value) throw Error(checked.errors.join(' '))
  const c = checked.value
  expect(c.id+'.json').toBe(file)
  const p = profiles.get(c.profileId)
  if (!p) throw Error(c.profileId)
  const spec = caseSpec(c,p)
  const facts = await loadDocumentFacts(p.id,p.unitId)
  const format = resolveDocumentFormat(facts,{ unitId:p.unitId })
  const manuscript = createManuscript({projectId:c.id, title:c.topic, workType:c.workType})
  manuscript.meta = {unitId:p.unitId, profileId:p.id}
  manuscript.sections = spec.sections.map(({title},order) => ({
    ...createSection({ title, order }), content:plainTextDocument('Ogledni predložak · '+title),
  }))
  manuscript.activeSectionId = manuscript.sections[0].id
  const {document} = buildManuscriptDocument(manuscript,format,{
    institution:facts.institution, unitName:facts.unitName, author:'Ime i prezime', mentor:'Ime i prezime',
    city:p.unitId === 'medri' ? 'Rijeka' : 'Zagreb', year:String(c.year),
  })
  const buffer = await Packer.toBuffer(document)
  const {value} = await mammoth.extractRawText({buffer})
  if (p.id === 'fpzg-politologija-diplomski') {
    expect(value.split(c.topic)).toHaveLength(3)
    expect(value.split('Mentor:')).toHaveLength(2)
    const roles = spec.sections.map(s => s.role)
    expect(roles.indexOf('kljucne_rijeci')).toBe(roles.indexOf('sazetak') + 1)
  }
  expect(value).toContain(c.topic)
  expect(value).toContain('Ime i prezime')
  expect(value).not.toMatch(/undefined|\[object Object\]|NaN/)
  expect(value).not.toContain(c.exclusion.authors[0])
  expect(value).toMatch(/uvod/i)
  expect(value).toMatch(/zaključ/i)
  if (process.env.KATEDRA_REFERENCE_EXPORT === '1') {
    const path = 'evals/obranjeni-out/reference/'+c.id
    mkdirSync(path,{recursive:true})
    writeFileSync(path+'/reference.docx',buffer)
    writeFileSync(path+'/pravila.json',JSON.stringify({revision:PACK_REVISION, profile:p, format, sections:spec.sections, provenance:spec.provenance},null,2))
  }
})
