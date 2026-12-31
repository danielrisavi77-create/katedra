import { createHash } from 'node:crypto'
import type { ObranjeniSource } from './checks'
import type { DocumentSnapshot } from './document-identity'
import { mergeFullText } from './fulltext-snapshots'

const publicHosts = new Set(`aei.pitt.edu repositorio.cepal.org abcnews.go.com adst.org aktualno.hr apjjf.org apnews.com archives.defense.gouv.fr asean.org baripedia.org bjelovar.info civilna-zastita.gov.hr cupola.gettysburg.edu ec.europa.eu en.wikipedia.org eur-lex.europa.eu exportingabortion.com gradonacelnik.hr hkkoi.hr hkm.hr hlidacipes.org hr.wikipedia.org hrvatski-vojnik.hr htz.hr hub.jhu.edu in.ambafrance.org jacobin.com japan.kantei.go.jp jurnal.fh.unpad.ac.id kse.ua lokalni.vecernji.hr mfin.gov.hr millercenter.org mingor.gov.hr mint.gov.hr net.hr news.mongabay.com openknowledge.worldbank.org povijest.hr responsiblestatecraft.org riportal.net.hr rubryka.com slobodnadalmacija.hr supreme.justia.com sustainabledevelopment.un.org talas.rs travel.state.gov u24.gov.ua unsouthsouth.org uprava.gov.hr varazdinski.net.hr verfassungsblog.de vlada.gov.hr warwick.ac.uk wrap.warwick.ac.uk www.aa.com.tr www.aljazeera.com www.americasquarterly.org www.atlanticcouncil.org www.bbc.com www.bcn.cl www.biodiritto.org www.bjelovar.hr www.bmi.bund.de www.bndes.gov.br www.britannica.com www.brookings.edu www.cakovec.hr www.centcom.mil www.cesi.hr www.ceu.edu www.cfr.org www.china-briefing.com www.cia.gov www.consilium.europa.eu www.csis.org www.defense.gouv.fr www.dia.mil www.dw.com www.dzs.hr www.e-ir.info www.ecb.europa.eu www.econstor.eu www.eia.gov www.enciklopedija.hr www.energycharter.org www.epicentro.iss.it www.euractiv.com www.euronews.com www.europarl.europa.eu www.europeandatajournalism.eu www.fdd.org www.fes-croatia.org www.fhi.no www.fifa.com www.folkhalsomyndigheten.se www.freiheit.org www.fzoeu.hr www.giga-hamburg.de www.globalwitness.org www.gong.hr www.government.se www.guttmacher.org www.hrw.org www.hzjz.hr www.iaea.org www.ide.go.jp www.ijf.hr www.imf.org www.institutmontaigne.org www.interieur.gouv.fr www.irs.gov www.izbori.hr www.jamestown.org www.johnstonsarchive.net www.justice.gov www.leychile.cl www.marxists.org www.mofa.go.jp www.morh.hr www.msb.se www.nacional.hr www.nationalww2museum.org www.nato.int www.npr.org www.oecd.org www.ohchr.org www.ombudsman.hr www.opendemocracy.net www.piie.com www.racviac.org www.realinstitutoelcano.org www.robert-schuman.eu www.rts.rs www.sabor.hr www.slobodnaevropa.org www.soa.hr www.sv.uio.no www.theguardian.com www.theholocaustexplained.org www.tportal.hr www.ucl.ac.uk www.un.org www.universityworldnews.com www.unwto.org www.varazdinske-vijesti.hr www.verfassungsschutz.de www.vie-publique.fr www.vox.com www.weareukraine.info www.whitehouse.gov www.wilsoncenter.org www.worldbank.org zakon.rada.gov.ua znajznanje.pariter.hr`.trim().split(/\s+/))
const repositories = new Set(`academic.oup.com econ-papers.upf.edu eiop.or.at eprints.lse.ac.uk eprints.nottingham.ac.uk eprints.whiterose.ac.uk link.springer.com mau.diva-portal.org onlinelibrary.wiley.com openaccess.city.ac.uk openknowledge.worldbank.org pearl.plymouth.ac.uk pure.uva.nl repub.eur.nl serval.unil.ch www.annualreviews.org www.cambridge.org www.econ.ucla.edu www.econstor.eu www.ejog.org www.socsci.uci.edu www.wipo.int hrcak.srce.hr`.trim().split(/\s+/))

const normalize = (s: string) => s.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
function containsTitle(title: string, value: string) {
  const phrase = normalize(title)
  return phrase.length >= 13 && phrase.split(' ').length >= 3 && (' ' + normalize(value) + ' ').includes(' ' + phrase + ' ')
}

function archiveCover(url: string, title: string, page: string) {
  const cover = normalize(page.replace(/(?<=\p{L})-\s*\n\s*(?=\p{L})/gu, ''))
  if (/^https:\/\/aei\.pitt\.edu\/\d+\/\d+\/[\w.-]+\.pdf$/.test(url)) {
    return normalize(title).length >= 30 && containsTitle(title, cover)
  }
  if (!/^https:\/\/repositorio\.cepal\.org\/server\/api\/core\/bitstreams\/[\da-f-]{36}\/content$/.test(url)) return false
  const m = /^(.{30,}) \(CEPAL Review (\d+)\)$/i.exec(title)
  if (!m || !cover.startsWith('cepal review ' + m[2] + ' ')) return false
  const body = normalize(m[1])
  return containsTitle(body, cover) || containsTitle(body.replace(' ', 's '), cover)
}

/** A unique institutional PDF can supply a missing address, never an approval.
 * Require author, date and heading together on the first page. */
export function archiveAddress(source: ObranjeniSource, batch: DocumentSnapshot) {
  if (source.url || source.urlOrDoi || source.doi || !source.title || !source.year || !/^\d{4}$/.test(source.year)) return
  const parts = (source.authors || '').split(',')
  if (parts.length !== 2 || parts[0].length < 3 || !/^\p{L}+\.?$/u.test(parts[1].trim())) return
  const first = normalize(parts[1])
  const last = normalize(parts[0])
  const hits = Object.entries(batch).filter(([url, doc]) => {
    if (doc.kind !== 'PDF' || doc.url !== url) return false
    const page = doc.text.split('\f', 1)[0]
    if (!archiveCover(url, source.title, page)) return false
    const words = normalize(page).split(' ')
    const year = page.replace(/\b[12] \d \d \d\b/g, y => y.replaceAll(' ', ''))
    return year.match(/\b(?:19|20)\d{2}\b/g)?.includes(source.year) &&
      words.some((w, i) => w === last && i > 0 && (first.length === 1 ? words[i - 1].startsWith(first) : words[i - 1] === first))
  })
  if (hits.length !== 1) return
  const url = hits[0][0]
  const linked = { ...source, urlOrDoi: url, verified: false }
  if (validateOpenFullText({ [url]: hits[0][1] }, [linked])[url]) return linked
}

interface Proof {
  title: string
  via: 'public' | 'openaire-open' | 'hrcak'
  catalog: string
  binding: string
}

/** Offline trust boundary for open_fulltext.py. Check extraction and scope;
 * the independent identity and citation checks still run after this step.
 * A candidate absent from the active bibliography never becomes evidence. */
export function validateOpenFullText(batch: DocumentSnapshot, sources: ObranjeniSource[]): DocumentSnapshot {
  const result: DocumentSnapshot = {}
  for (const [key, record] of Object.entries(batch)) {
    const doi = /^https:\/\/doi\.org\/(10\.\d{4,9}\/[-a-z0-9._;()/:+]+)$/i.exec(key)?.[1]?.toLowerCase()
    const active = sources.filter(s => {
      const url = s.urlOrDoi || s.url
      return doi ? url?.toLowerCase() === key.toLowerCase() : url === key
    })
    if (!active.length) continue
    const doc = record as typeof record & { openEvidence?: Proof; evidenceUrl?: string; extraction?: string; pages?: string[] }
    const proof = doc.openEvidence
    const fail = () => { throw Error('Invalid public evidence binding') }
    if (!proof || !active.some(s => s.title === proof.title) || typeof proof.catalog !== 'string' ||
      typeof proof.title !== 'string' || typeof doc.title !== 'string' || doc.evidenceUrl !== doc.url ||
      !Array.isArray(doc.pages) || !doc.pages.every(p => typeof p === 'string') || doc.text.trim().length < 1200) {
      throw Error('Missing public evidence or mismatched title')
    }
    const url = new URL(doc.url)
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.search || url.hash ||
      /[\\\x00-\x20]|%(?:2f|5c|2e|0a|0d)|\/\.\.?\//i.test(doc.url)) fail()
    const expected = createHash('sha256').update(JSON.stringify([
      key, doc.url, proof.title, doc.sha256, doc.textSha256, proof.via, proof.catalog,
    ])).digest('hex')
    if (expected !== proof.binding) fail()
    if (doi) {
      if (!repositories.has(url.hostname) || doc.kind !== 'PDF' || !containsTitle(proof.title, proof.catalog)) fail()
      if (url.hostname === 'hrcak.srce.hr' ? proof.via !== 'hrcak' || !/^\/file\/[1-9]\d*$/.test(url.pathname)
        : proof.via !== 'openaire-open') fail()
      const printed = [...doc.text.slice(0, 3200).matchAll(/10\.\d{4,9}\/[-a-z0-9._;()/:+]+/gi)]
        .map(m => m[0].toLowerCase().replace(/[.,;]+$/, ''))
      if (printed.length && !printed.includes(doi)) fail()
    } else if (key !== doc.url || !publicHosts.has(url.hostname) || proof.via !== 'public' || proof.catalog) fail()
    if (doc.kind === 'PDF') {
      if (doc.pages.length < 2 || !(containsTitle(proof.title, doc.text.slice(0, 8000)) || archiveCover(doc.url, proof.title, doc.pages[0]))) fail()
    } else if (doc.kind !== 'HTML' || !containsTitle(proof.title, doc.title) ||
      (doc.text.length < 4000 && doc.extraction !== 'article') ||
      doc.text.split(/\r?\n/).filter(s => s.trim().length >= 135).length < 4 ||
      /paywall|purchase access|get access to the full|subscribe to read|sign in to continue|subscribers only|subscribe to access|download citation/i.test(doc.text)) fail()
    result[key] = doc
  }
  return mergeFullText({}, [result], sources)
}
