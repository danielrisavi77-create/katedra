// Parsiranje OAI-PMH odgovora Hrčka (oai_dc). Čiste funkcije bez mreže; koriste ih skripta za skupljanje i testovi.
// Izvor metapodataka: Hrčak (https://hrcak.srce.hr/), Srce. Svaki zapis zadržava svoj Hrčak URL.

/** @typedef {{ id: string, title: string, titleAlt: string | null, authors: string[], year: number | null, journalName: string | null, doi: string | null, url: string, keywords: string[], abstract: string | null, abstractAlt: string | null, language: string | null, type: string, volume: string | null, issue: string | null, datestamp: string }} HrcakRecord */

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

/** Dekodira XML entitete (i dvostruko escapirane HTML oznake iz sažetaka). */
export function decodeXml(text) {
  return text.replace(/&(?:#x([0-9a-f]+)|#(\d+)|([a-z]+));/gi, (m, hex, dec, name) => {
    if (hex) return String.fromCodePoint(parseInt(hex, 16))
    if (dec) return String.fromCodePoint(parseInt(dec, 10))
    return ENTITIES[name.toLowerCase()] ?? m
  })
}

/** Tekst bez HTML oznaka i suvišnih razmaka. */
export function cleanText(text) {
  // Hrčak u sažetke umeće nevidljive oznake smjera (U+200E/200F) i nulte razmake: bez njih tražilica ne pronalazi riječi.
  return decodeXml(decodeXml(text)).replace(/[\u200b-\u200f\u202a-\u202e\ufeff]/g, '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
}

/** Sve vrijednosti elementa dc:<name> s jezikom (xml:lang) ako postoji. */
export function dcValues(block, name) {
  const re = new RegExp(`<dc:${name}(?:\\s[^>]*?)?(?:/>|>([\\s\\S]*?)</dc:${name}>)`, 'g')
  const out = []
  for (let m = re.exec(block); m; m = re.exec(block)) {
    const lang = /xml:lang="([^"]*)"/.exec(m[0])?.[1] ?? null
    const value = cleanText(m[1] ?? '')
    if (value) out.push({ value, lang })
  }
  return out
}

/** Najkraći HTML-slobodan tekst do `max` znakova, rez na granici riječi. */
export function trimText(text, max) {
  if (text.length <= max) return text
  const cut = text.slice(0, max)
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), max * 0.6))}…`.replace(/\s+…$/, '…')
}

/** "info:eu-repo/semantics/article" -> "article"; prvi koji nije verzija objave. */
export function recordType(types) {
  const semantic = types.map((t) => /semantics\/(.+)$/.exec(t)?.[1]).filter(Boolean)
  return semantic.find((t) => !/version$/i.test(t)) ?? 'other'
}

/**
 * Jedan <record> u zapis indeksa; null za obrisan zapis ili zapis bez naslova ili Hrčak URL-a.
 * @returns {HrcakRecord | null}
 */
export function parseRecord(xml, { abstractChars = 700 } = {}) {
  if (/<header[^>]*status="deleted"/.test(xml)) return null
  const header = /<header[\s\S]*?<\/header>/.exec(xml)?.[0] ?? ''
  const oaiId = /<identifier>([^<]+)<\/identifier>/.exec(header)?.[1] ?? ''
  const datestamp = /<datestamp>([^<]+)<\/datestamp>/.exec(header)?.[1] ?? ''
  const meta = /<metadata>([\s\S]*?)<\/metadata>/.exec(xml)?.[1] ?? ''
  const titles = dcValues(meta, 'title')
  if (!titles.length) return null
  const idents = dcValues(meta, 'identifier').map((i) => i.value)
  const id = /(\d+)$/.exec(oaiId)?.[1] ?? ''
  const url = idents.find((v) => /^https?:\/\/hrcak\.srce\.hr\/\d+$/.test(v)) ?? (id ? `https://hrcak.srce.hr/${id}` : '')
  if (!url) return null
  const language = dcValues(meta, 'language')[0]?.value ?? null
  const primaryLang = titles[0].lang ?? language
  const alt = titles.find((t) => t.lang && t.lang !== primaryLang)
  const descs = dcValues(meta, 'description')
  const abs1 = descs.find((d) => !d.lang || d.lang === primaryLang) ?? descs[0]
  const abs2 = descs.find((d) => d !== abs1 && d.lang !== abs1?.lang)
  const sources = dcValues(meta, 'source').map((s) => s.value)
  const doiRaw = idents.find((v) => /10\.\d{4,9}\//.test(v)) ?? dcValues(meta, 'relation').map((r) => r.value).find((v) => /doi\/10\./.test(v))
  const doi = doiRaw ? /(10\.\d{4,9}\/[^\s"<>]+)/i.exec(doiRaw)?.[1].replace(/[.,;)\]]+$/, '').toLowerCase() ?? null : null
  const year = Number(/\b(1[5-9]\d{2}|20\d{2})\b/.exec(dcValues(meta, 'date')[0]?.value ?? '')?.[1]) || null
  const volume = sources.map((s) => /^Volume\s+(.+)$/i.exec(s)?.[1]).find(Boolean) ?? null
  const issue = sources.map((s) => /^Issue\s+(.+)$/i.exec(s)?.[1]).find(Boolean) ?? null
  const keywords = [...new Set(dcValues(meta, 'subject').map((s) => s.value))].slice(0, 12)
  return {
    id,
    title: titles[0].value,
    titleAlt: alt?.value ?? null,
    authors: dcValues(meta, 'creator').map((c) => c.value),
    year,
    journalName: sources.find((s) => !/^(ISSN|ISSN-L|Volume|Issue|CODEN|ISBN)\b/i.test(s)) ?? null,
    doi,
    url,
    keywords,
    abstract: abs1 && abs1.value.length > 40 ? trimText(abs1.value, abstractChars) : null,
    abstractAlt: abs2 && abs2.value.length > 40 ? trimText(abs2.value, Math.round(abstractChars / 2)) : null,
    language,
    type: recordType(dcValues(meta, 'type').map((t) => t.value)),
    volume,
    issue,
    datestamp,
  }
}

/**
 * Jedna stranica ListRecords odgovora.
 * @returns {{ records: HrcakRecord[], skipped: number, resumptionToken: string | null, error: { code: string, message: string } | null }}
 */
export function parseListRecords(xml, options) {
  const error = /<error\s+code="([^"]+)"[^>]*>([^<]*)<\/error>/.exec(xml)
  if (error) return { records: [], skipped: 0, resumptionToken: null, error: { code: error[1], message: decodeXml(error[2]).trim() } }
  const blocks = xml.match(/<record>[\s\S]*?<\/record>/g) ?? []
  const records = []
  let skipped = 0
  for (const b of blocks) {
    const r = parseRecord(b, options)
    if (r) records.push(r)
    else skipped += 1
  }
  const tok = /<resumptionToken[^>]*>([^<]*)<\/resumptionToken>/.exec(xml)?.[1]?.trim()
  return { records, skipped, resumptionToken: tok ? decodeXml(tok) : null, error: null }
}

/** Je li odgovor izazov (HTML, CAPTCHA, WAF) a ne OAI-PMH XML? */
export function looksLikeChallenge(body) {
  return !/<OAI-PMH[\s>]/.test(body)
}

/** Skupovi (časopisi) iz ListSets: { 'journal:176': 'Politička misao', ... }. */
export function parseSets(xml) {
  const out = {}
  for (const m of xml.matchAll(/<setSpec>(journal:\d+)<\/setSpec>\s*<setName>([^<]*)<\/setName>/g)) out[m[1]] = cleanText(m[2])
  return out
}
