// Početak i kraj teksta za usporedbu određujemo samo iz zasebnih naslova.
// Kazalo s točkicama, broj stranice uz naslov i navodi u prozi nisu granice.
export function prepareOriginalPdf(text, c) {
  const pages = text.split('\f')
  if (!pages.at(-1)?.trim()) pages.pop()
  const cover = pages[0] ?? ''
  const urns = new Set(cover.toLowerCase().match(/urn:nbn:hr:\d+:\d+/g) ?? [])
  const expected = c.repository?.urn?.toLowerCase()
  if (expected && urns.size && (urns.size !== 1 || !urns.has(expected))) {
    return { error: 'URN na prvoj stranici PDF-a ne odgovara ovom radu.' }
  }
  if (!c.id.startsWith('dabar-')) return { text }
  if (!expected || !urns.has(expected)) return { error: 'Na naslovnici Dabra nedostaje očekivani URN. Provjeri izdanje.' }
  const lines = pages.map(p => p.trim().split(/\r?\n/).map(s => s.trim()).filter(Boolean))
  const start = lines.findIndex((p, i) => i > 0 && p.slice(0, 4).some(s => /^(?:\d+\.?\s*)?uvod\s*\.?$/iu.test(s)))
  if (start < 1) return { error: 'Nije prepoznat početak uvoda. Pregledaj PDF i izdvoji tijelo rada u TXT.' }
  const end = lines.findIndex((p, i) => i > start && p.slice(0, 3).some(s =>
    /^(?:\d+\.?\s*)?(?:životopis(?:\s+(?:autora|autorice|studenta|studentice))?|curriculum vitae|biografija|osobni podaci)\s*\.?$/iu.test(s)))
  const selected = pages.slice(start, end < 0 ? undefined : end)
  // Kod FSB-a ime i fakultet ponavljaju se na rubovima stranica, uključujući priloge.
  const extracted = selected.map(page => {
    const footer = /^[ \t]*Fakultet strojarstva i brodogradnje[ \t]+(?:\d+|[IVXLCDM]+)\s*$/iu
    const lines = page.trim().split(/\r?\n/)
    if (footer.test(lines.at(-1)) && /^.{2,100}\s+(?:diplomski|završni) rad\s*$/iu.test(lines[0])) {
      return lines.slice(1, -1).join('\n')
    }
    return page
  }).join('\n').trim()
  // Legacy fonts can consistently map Croatian ž and đ to ţ and Ď.
  // Require repeated Croatian words before changing extracted text, never the PDF.
  const legacy = c.language === 'hr' && (extracted.match(/(?:moţe|istraţiv|izmeĎu|takoĎer|graĎan|meĎu)/gu)?.length ?? 0) >= 5
  const body = legacy ? extracted.replaceAll('ţ', 'ž').replaceAll('Ď', 'đ') : extracted
  if (selected.length < 2 || body.split(/\s+/).length < 500) return { error: 'Premalo teksta za usporedbu cijelog rada. Provjeri ekstrakciju ili OCR.' }
  return { text: body, pdfRange: { first: start + 1, last: start + selected.length, total: pages.length } }
}

// Zasebna mjera za tijelo. Ne mijenja opću provjeru preklapanja ni materijal za suca.
export function compareBody(lib, draft, original) {
  if (!original.pdfRange) return
  const intro = draft.sections.findIndex(s => s.role === 'uvod' || /^(?:\d+\.?\s*)?uvod$/iu.test(s.title?.trim()))
  if (intro < 0) return
  const rest = draft.sections.slice(intro)
  const end = rest.findIndex(s => ['literatura', 'prilozi', 'sazetak', 'summary'].includes(s.role)
    || /^(?:\d+\.?\s*)?(?:literatura|popis literature|bibliografija|prilozi|references):?$/iu.test(s.title?.trim()))
  if (end < 1) return
  const source = original.sections.map(s => s.text).join('\n')
  const boundary = source.search(/^[ \t]*(?:\d+\.?\s*)?(?:literatura|popis literature|bibliografija|popis korištene literature|references):?[ \t]*$/imu)
  if (boundary < 1) return
  const a = rest.slice(0, end).map(s => s.text).join('\n')
  // Some faculties put both abstracts after the conclusion, before the references.
  // Retain the bibliography guard above so a truncated file cannot pass.
  const beforeReferences = source.slice(0, boundary)
  const summary = beforeReferences.search(/^[ \t]*(?:\d+\.?\s*)?(?:sažetak|saţetak|summary|abstract):?[ \t]*$/imu)
  const b = summary > 0 ? beforeReferences.slice(0, summary) : beforeReferences
  const draftWords = lib.words(a).length
  const originalWords = lib.words(b).length
  if (!draftWords || !originalWords) return
  const { coverage, longestRun } = lib.compareToOriginal(a, b)
  // Keep the text out of the report. Compare both bodies with the same segmentation.
  const profile = text => {
    const clean = text.replace(/^[ \t]*\d{1,3}[ \t]*$/gm, '').replace(/\s+/g, ' ')
    const { median, sd, cohesionPer1000 } = lib.measureAiStyle([clean])
    return { median, sd, cohesionPer1000 }
  }
  const rhythm = lib.measureAiStyle ? { rhythm: { draft: profile(a), original: profile(b) } } : {}
  return { draftWords, originalWords, coverage, longestRun, ...rhythm, draftRepeated: lib.repeatedShare(lib.words(a)), originalRepeated: lib.repeatedShare(lib.words(b)) }
}
