// Word rada iz probe: isti graditelj i isti izgled iz profila kao izvoz u pregledniku (export-docx.ts sam traži
// prozor preglednika za preuzimanje, slike grafikona i spremište slika, pa se ovdje zove buildManuscriptDocument).
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { Packer } from 'docx'
import { cityFromInstitution, resolveDocumentFormat } from '../../academic/document-format'
import { loadDocumentFacts, resetProfileHintCache } from '../../academic/profile-hint-client'
import { buildManuscriptDocument } from '../../manuscript/docx-document'
import type { ManuscriptV1 } from '../../manuscript/types'

export async function paperDocx(manuscript: ManuscriptV1, packPath = path.join(process.cwd(), 'public/katedra-pack.json')): Promise<Buffer> {
  // Preglednik paket dohvaća fetchom; u Nodeu se za to jedno učitavanje čita iz datoteke.
  const original = globalThis.fetch
  resetProfileHintCache()
  globalThis.fetch = async () => new Response(await readFile(packPath, 'utf8'))
  let facts
  try { facts = await loadDocumentFacts(manuscript.meta.profileId, manuscript.meta.unitId) } finally { globalThis.fetch = original; resetProfileHintCache() }
  const { document } = buildManuscriptDocument(manuscript, resolveDocumentFormat(facts, manuscript.meta), {
    institution: facts.institution, unitName: facts.unitName || manuscript.meta.institution, program: manuscript.meta.program,
    city: cityFromInstitution(facts.institution), year: String(new Date().getFullYear()),
  })
  return Packer.toBuffer(document)
}
