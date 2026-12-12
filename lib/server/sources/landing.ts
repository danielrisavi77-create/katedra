// Stranica repozitorija ili izdavaca (HTML) cesto samo upucuje na PDF: standardna meta oznaka
// `citation_pdf_url` (Highwire/Google Scholar) postoji upravo da je preuzimaju strojevi. Ovdje se samo cita
// ta oznaka; ne ulazi se u skripte, forme ni prijavu.

const META = /<meta\b[^>]*>/gi

function attr(tag: string, name: string): string | null {
  const m = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(tag)
  return m ? (m[1] ?? m[2] ?? '') : null
}

function decodeEntities(text: string): string {
  return text.replace(/&amp;/gi, '&').replace(/&#38;/g, '&').replace(/&#x26;/gi, '&')
}

/** Apsolutna adresa PDF-a iz `citation_pdf_url`, ili null. `base` je konacna adresa stranice (nakon preusmjeravanja). */
export function pdfUrlFromHtml(html: string, base: string): string | null {
  for (const tag of html.match(META) ?? []) {
    if (attr(tag, 'name')?.toLowerCase() !== 'citation_pdf_url') continue
    const content = attr(tag, 'content')?.trim()
    if (!content) continue
    try {
      const url = new URL(decodeEntities(content), base)
      if (url.protocol === 'https:' || url.protocol === 'http:') return url.toString()
    } catch { /* neispravna adresa: sljedeca oznaka */ }
  }
  return null
}
