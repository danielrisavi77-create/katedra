// Praćene izmjene u .docx-u prije čitanja teksta. mammoth čita w:ins i preskače w:del, ali ne poznaje w:moveTo, pa premješteni
// tekst uz praćene izmjene tiho nestane. Ovdje se premještanje svodi na ono što čitač zna: odredište je umetanje, polazište
// brisanje. Time vrijedi jedan pogled ("kao da su izmjene prihvaćene") na svim putovima uvoza. Datoteka studenta se ne mijenja.
// Čisti ESM jer ga koristi i worker za materijale (lib/materials/extraction-worker.mjs).
// JSZip se učitava tek pri čitanju .docx-a: modul dohvaća i motor za evale, čiji svežanj radi izvan node_modules.

const PARTS = /^word\/(?:document|footnotes|endnotes|comments)\.xml$/
const count = (xml, tag) => xml.match(new RegExp(`<w:${tag}[\\s/>]`, 'g'))?.length ?? 0
const rename = (xml, from, to) => xml.replace(new RegExp(`(</?w:)${from}(?=[\\s/>])`, 'g'), `$1${to}`)

/**
 * `data`: isti bajtovi kad premještanja nema (ili se arhiva ne može otvoriti), inače nova arhiva. `marks.checked` je lažno kad
 * se dokument nije mogao pregledati: tada se ne tvrdi da izmjena nema.
 */
export async function acceptTrackedMoves(data) {
  const marks = { insertions: 0, deletions: 0, moves: 0, checked: false }
  try {
    const { default: JSZip } = await import('jszip')
    const zip = await JSZip.loadAsync(data)
    let rewritten = false
    for (const part of zip.file(PARTS)) {
      let xml = await part.async('string')
      const moved = count(xml, 'moveTo') + count(xml, 'moveFrom')
      marks.insertions += count(xml, 'ins')
      marks.deletions += count(xml, 'del')
      // `[^<>]`: nezatvorena oznaka staje na idućoj, inače složen dokument drži nit u kvadratnom vremenu.
      // Broje se premješteni dijelovi teksta; prazna oznaka kraja odlomka nije zaseban premještaj.
      marks.moves += xml.match(/<w:moveTo(?:\s[^<>]*)?>/g)?.filter((tag) => !tag.endsWith('/>')).length ?? 0
      if (part.name === 'word/document.xml') marks.checked = true
      if (!moved) continue
      xml = rename(rename(xml, 'moveTo', 'ins'), 'moveFrom', 'del')
      zip.file(part.name, xml)
      rewritten = true
    }
    return { data: rewritten ? await zip.generateAsync({ type: 'uint8array' }) : data, marks }
  } catch {
    return { data, marks }
  }
}

/** Napomena studentu o praćenim izmjenama i pročitanom pogledu; null kad ih nema. */
export function trackedChangesNote(marks) {
  if (!marks.insertions && !marks.deletions && !marks.moves) return null
  return `Dokument ima praćene izmjene (umetanja: ${marks.insertions}, brisanja: ${marks.deletions}, premještanja: ${marks.moves}). Pročitan je tekst kao da su prihvaćene: umetnuto i premješteno je na novom mjestu, obrisanog nema. U tvojoj datoteci ništa nije prihvaćeno.`
}
