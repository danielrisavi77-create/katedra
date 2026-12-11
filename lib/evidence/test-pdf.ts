// Pomocnik za testove: gradi minimalni PDF s tekstom i (opcionalno) PageLabels.
export interface FixturePage { paragraphs: string[][] }

export function buildPdf(pages: FixturePage[], opts: { labels?: string[]; title?: string } = {}): Uint8Array {
  const objs: string[] = []
  const n = pages.length
  // 1 catalog, 2 pages, 3 font, 4 info, then per page: page obj + content obj
  const labelsDict = opts.labels
    ? ` /PageLabels << /Nums [ ${opts.labels.map((l, i) => `${i} << /P (${l}) >>`).join(' ')} ] >>`
    : ''
  objs[1] = `<< /Type /Catalog /Pages 2 0 R${labelsDict} >>`
  objs[2] = `<< /Type /Pages /Kids [${pages.map((_, i) => `${5 + i * 2} 0 R`).join(' ')}] /Count ${n} >>`
  objs[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  objs[4] = `<< ${opts.title ? `/Title (${opts.title})` : ''} >>`
  pages.forEach((page, i) => {
    let y = 760
    let stream = 'BT /F1 11 Tf\n'
    let prev = 0
    page.paragraphs.forEach((lines, pi) => {
      if (pi > 0) y -= 26
      lines.forEach((line) => {
        stream += `1 0 0 1 72 ${y} Tm (${line.replace(/[()\\]/g, '')}) Tj\n`
        y -= 14
        prev = y
      })
    })
    void prev
    stream += 'ET'
    objs[5 + i * 2] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${6 + i * 2} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`
    objs[6 + i * 2] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`
  })
  let out = '%PDF-1.4\n'
  const offsets: number[] = []
  for (let i = 1; i < objs.length; i += 1) { offsets[i] = out.length; out += `${i} 0 obj\n${objs[i]}\nendobj\n` }
  const xref = out.length
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n`
  for (let i = 1; i < objs.length; i += 1) out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`
  out += `trailer\n<< /Size ${objs.length} /Root 1 0 R /Info 4 0 R >>\nstartxref\n${xref}\n%%EOF`
  return new TextEncoder().encode(out)
}
