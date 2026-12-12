import { createHash } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import {
  addToManifest,
  canonicalUrl,
  createProvenanceRecord,
  EMPTY_MANIFEST,
  manifestToCsv,
  manifestToJson,
  provenanceIdMatches,
  provenanceProblems,
  sha256Hex,
  type ProvenanceInput,
  type ProvenanceRecord,
} from './provenance'
import { SOURCE_POLICY_ROWS } from './source-policy'

const enc = (s: string) => new TextEncoder().encode(s)
const nodeSha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const eurostat = SOURCE_POLICY_ROWS.find((row) => row.id === 'eurostat')!

function input(over: Partial<ProvenanceInput> = {}): ProvenanceInput {
  return {
    policy: eurostat,
    url: 'https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/nama_10_gdp?geo=HR&format=JSON',
    retrievedAt: '2026-12-12T10:00:00.000Z',
    httpStatus: 200,
    contentType: 'application/json; charset=utf-8',
    body: enc('{"value":{"0":1}}'),
    archive: { kind: 'local', ref: 'emp/eurostat/nama_10_gdp' },
    robots: 'allowed',
    ...over,
  }
}

describe('zapis podrijetla', () => {
  it('SHA-256 je hash sirovih bajtova (isto kao node:crypto)', async () => {
    const bytes = enc('Stenogram\r\nsjednice')
    expect(await sha256Hex(bytes)).toBe(nodeSha(bytes))
  })

  it('CR se ne normalizira: CRLF i LF daju različit hash, svaki jednak hashu svojih bajtova', async () => {
    const crlf = enc('a\r\nb\r\n')
    const lf = enc('a\nb\n')
    const a = await createProvenanceRecord(input({ body: crlf }))
    const b = await createProvenanceRecord(input({ body: lf }))
    expect(a.sha256).toBe(nodeSha(crlf))
    expect(b.sha256).toBe(nodeSha(lf))
    expect(a.sha256).not.toBe(b.sha256)
    expect(a.bytes).toBe(6)
  })

  it('isti bajtovi i isti URL daju isti itemId; drugi bajtovi ili drugi URL drugi itemId', async () => {
    const a = await createProvenanceRecord(input())
    const b = await createProvenanceRecord(input({ retrievedAt: '2026-12-13T08:00:00Z' }))
    expect(a.itemId).toBe(b.itemId)
    // Redoslijed parametara, fragment i završna točka hosta ne mijenjaju kanonski URL.
    const c = await createProvenanceRecord(input({ url: 'https://EC.europa.eu./eurostat/api/dissemination/statistics/1.0/data/nama_10_gdp?format=JSON&geo=HR#x' }))
    expect(c.itemId).toBe(a.itemId)
    const d = await createProvenanceRecord(input({ body: enc('{"value":{"0":2}}') }))
    expect(d.itemId).not.toBe(a.itemId)
    const e = await createProvenanceRecord(input({ url: 'https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/nama_10_gdp?geo=SI&format=JSON' }))
    expect(e.itemId).not.toBe(a.itemId)
    expect(await provenanceIdMatches(a)).toBe(true)
    expect(await provenanceIdMatches({ ...a, sha256: d.sha256 })).toBe(false)
  })

  it('licenca i datum provjere dolaze iz registra, a zapis je potpun', async () => {
    const r = await createProvenanceRecord(input())
    expect(r).toMatchObject({ sourcePolicyId: 'eurostat', licence: eurostat.licence, policyVerifiedAt: eurostat.verifiedAt, robots: 'allowed', httpStatus: 200 })
    expect(provenanceProblems(r)).toEqual([])
  })

  it('odbija nepotpun ili sumnjiv ulaz', async () => {
    await expect(createProvenanceRecord(input({ httpStatus: 404 }))).rejects.toThrow(/odgovor 200/)
    await expect(createProvenanceRecord(input({ retrievedAt: '2026-12-12 10:00' }))).rejects.toThrow(/UTC/)
    await expect(createProvenanceRecord(input({ contentType: '=HYPERLINK("x")' }))).rejects.toThrow(/media type/)
    await expect(createProvenanceRecord(input({ archive: { kind: 'wayback', ref: 'https://example.org/snap' } }))).rejects.toThrow(/web.archive.org/)
    await expect(createProvenanceRecord(input({ archive: { kind: 'local', ref: '-cmd' } }))).rejects.toThrow(/Lokalna referenca/)
    await expect(createProvenanceRecord(input({ robots: 'disallowed' as never }))).rejects.toThrow(/robots/)
    await expect(createProvenanceRecord(input({ url: 'https://u:p@ec.europa.eu/x' }))).rejects.toThrow(/korisničkim/)
    await expect(createProvenanceRecord(input({ policy: { ...eurostat, licence: '' } }))).rejects.toThrow(/licencom/)
    await expect(createProvenanceRecord(input({ url: 'https://index.hr/vijesti/1' }))).rejects.toThrow(/domeni retka/)
    // Negativna kontrola: postojeća Wayback snimka je prihvaćena.
    const ok = await createProvenanceRecord(input({ archive: { kind: 'wayback', ref: 'https://web.archive.org/web/20261212000000/https://vlada.gov.hr/' } }))
    expect(ok.archive?.kind).toBe('wayback')
  })

  it('samo odgovor 200 s nepraznim tijelom preko https-a postaje stavka (izazov zaštite od botova nije stavka)', async () => {
    // EUR-Lex iza CloudFronta vraća 202 s praznim tijelom i x-amzn-waf-action: challenge; to nije sadržaj izvora.
    await expect(createProvenanceRecord(input({ httpStatus: 202, body: new Uint8Array() }))).rejects.toThrow(/odgovor 200/)
    for (const httpStatus of [201, 202, 203, 204, 206]) {
      await expect(createProvenanceRecord(input({ httpStatus })), String(httpStatus)).rejects.toThrow(/odgovor 200/)
    }
    await expect(createProvenanceRecord(input({ body: new Uint8Array() }))).rejects.toThrow(/Prazan odgovor/)
    // Preusmjeravanje na http ne smije dobiti licencu https retka.
    await expect(createProvenanceRecord(input({ url: 'http://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/x' }))).rejects.toThrow(/https/)
    // Host koji nije točno naveden u retku (www. ispred API hosta) ne dobiva licencu retka.
    await expect(createProvenanceRecord(input({ url: 'https://www.ec.europa.eu/eurostat/api/dissemination/x' }))).rejects.toThrow(/domeni retka/)
    const r = await createProvenanceRecord(input())
    expect(provenanceProblems({ ...r, httpStatus: 202 })).toContain('httpStatus')
    expect(provenanceProblems({ ...r, bytes: 0 })).toContain('bytes')
    expect(provenanceProblems({ ...r, url: 'http://ec.europa.eu/x' })).toContain('url')
    // Negativna kontrola: isti ulaz s 200, tijelom i https-om je potpun.
    expect(provenanceProblems(r)).toEqual([])
  })

  it('provenanceProblems hvata ručno pokvaren zapis', async () => {
    const r = await createProvenanceRecord(input())
    expect(provenanceProblems({ ...r, licence: '' })).toContain('licence')
    expect(provenanceProblems({ ...r, sha256: 'abc' })).toContain('sha256')
    expect(provenanceProblems({ ...r, url: 'https://ec.europa.eu/x?b=1&a=2' })).toContain('url')
  })
})

describe('manifest', () => {
  async function two(): Promise<ProvenanceRecord[]> {
    return [await createProvenanceRecord(input()), await createProvenanceRecord(input({ body: enc('drugi') }))]
  }

  it('dvostruki prolaz je no-op', async () => {
    const records = await two()
    const once = addToManifest(EMPTY_MANIFEST, records)
    const twice = addToManifest(once, records)
    expect(twice).toEqual(once)
    expect(manifestToJson(twice)).toBe(manifestToJson(once))
    expect(manifestToCsv(twice)).toBe(manifestToCsv(once))
    expect(once.records).toHaveLength(2)
  })

  it('ponovno preuzimanje istih bajtova zadržava prvo vrijeme preuzimanja; redoslijed ulaza ne mijenja manifest', async () => {
    const [a, b] = await two()
    const later = { ...a, retrievedAt: '2026-12-20T00:00:00.000Z' }
    const m = addToManifest(addToManifest(EMPTY_MANIFEST, [a]), [later, b])
    expect(m.records.find((r) => r.itemId === a.itemId)?.retrievedAt).toBe(a.retrievedAt)
    expect(addToManifest(EMPTY_MANIFEST, [b, a])).toEqual(addToManifest(EMPTY_MANIFEST, [a, b]))
  })

  it('nepotpun zapis ruši dodavanje, ne ispušta se tiho', async () => {
    const [a] = await two()
    expect(() => addToManifest(EMPTY_MANIFEST, [{ ...a, licence: '' }])).toThrow(/licence/)
  })

  it('CSV ima zaglavlje, navodnike za zarez i redak po zapisu; JSON je valjan', async () => {
    const records = await two()
    const m = addToManifest(EMPTY_MANIFEST, records)
    const csv = manifestToCsv(m).trimEnd().split('\n')
    expect(csv[0]).toBe('itemId,sourcePolicyId,policyVerifiedAt,url,retrievedAt,httpStatus,contentType,sha256,bytes,archiveKind,archiveRef,licence,robots')
    expect(csv).toHaveLength(3)
    expect(csv[1]).toContain(',CC BY 4.0 (urednički sadržaj); podaci za komercijalnu i nekomercijalnu uporabu uz navođenje,')
    // Licenca sa zarezom ide u navodnike (RFC 4180).
    const vlada = SOURCE_POLICY_ROWS.find((row) => row.id === 'vlada')!
    const withComma = await createProvenanceRecord(input({ policy: vlada, url: 'https://vlada.gov.hr/vijesti/1', contentType: 'text/html' }))
    expect(manifestToCsv(addToManifest(EMPTY_MANIFEST, [withComma]))).toContain(',"Ponovna uporaba bez suglasnosti uz navođenje izvora, osim gdje je izrijekom drukčije",')
    const parsed = JSON.parse(manifestToJson(m))
    expect(parsed.records.map((r: ProvenanceRecord) => r.itemId)).toEqual(m.records.map((r) => r.itemId))
  })

  it('kanonski URL', () => {
    expect(canonicalUrl('https://Sabor.HR.:443/a?z=1&a=2#frag')).toBe('https://sabor.hr/a?a=2&z=1')
    expect(() => canonicalUrl('ftp://sabor.hr/')).toThrow()
  })
})
