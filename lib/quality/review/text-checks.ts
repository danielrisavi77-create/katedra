// Fusnote, brojke i statistika nad tekstom koji student piše ili uveze. Provjere su iste kao za AI nacrt (lib/quality/footnotes,
// lib/quality/numbers), ali sužene: ovdje ulazi samo ono što se iz teksta može pokazati, a pravila koja se razlikuju po fakultetu ili
// vrijede samo za upute piscu ne ulaze. Nalaz je pitanje studentu, ne presuda; oblik fusnota i popisa provjerava Lekta.
import { legalCitationKey } from '../../academic/legal-source'
import type { SectionRole } from '../../academic/section-roles'
import { collectFootnotes, looksLikeCitation } from '../../manuscript/footnotes'
import { tableData } from '../../manuscript/tables'
import type { ManuscriptSourceV1 } from '../../manuscript/types'
import { checkFootnotes, foldSurname, footnoteSurname } from '../footnotes/check'
import { checkCalculationText, checkHypotheses, checkStatistics, checkTables, declaredAlpha, type DocElement } from '../numbers'
import { commonSentences } from '../numbers/common'
import { sentences } from '../style/text'
import { flat, placeOf, type ReviewPlace, type TextBlock } from './blocks'
import { clip } from './text'

export interface TextIssue { priority: 'visok' | 'srednji'; code: string; question: string; advice: string; places: ReviewPlace[] }
/** `null`: u radu nema onoga što provjera čita. */
export type TextResult = { issues: TextIssue[]; note?: string } | null

const MAX_PLACES = 5
const OUTSIDE: ReadonlySet<SectionRole> = new Set<SectionRole>(['literatura', 'prilozi'])
const hr = (value: number): string => String(value).replace('.', ',')

// ------------------------------------------------------------------ fusnote

/** Uputa ispred navoda ("Usp. Horvat, nav. dj.") nije dio imena. */
const LEAD = /^(?:(?:više\s+)?(?:o\s+tome\s+)?(?:vidi|vidjeti|usp\.|usporedi|v\.|cf\.|prema)\s*:?\s+)+/iu
/** "Horvat, Naslov, 1991. Navedeno prema: Kovač": na popisu stoji izvor koji je student čitao, iza "prema". */
const VIA = /(?<!\p{L})(?:navedeno|citirano|preuzeto|cit\.|nav\.)\s+(?:prema|iz|u)(?!\p{L})/iu
/** "Horvat, I., Naslov, str. 37., iz Kovač, M. (2006) ...": iza stranice stoji izvor koji je student čitao. */
const VIA_WORK = /\d\.?\s*,\s*(?:iz|u|prema)\s*:?\s+(\p{Lu}[\p{L}'’-]{2,})\s*,\s*\p{Lu}/u
/** Propisi, sudske odluke i riječi kojima počinje objašnjenje nemaju prezime koje bi se tražilo na popisu. */
const NOT_AN_AUTHOR = /^(?:primjerice|naime|dakle|također|međutim|isto|ovdje|ukupno|podaci|zakon|ustav|pravilnik|uredba|direktiva|odluka|presuda|rješenje|članak|strategija|konvencija|narodne|službeni)(?!\p{L})/iu
const nameTokens = (text: string): string[] => (text.match(/\p{L}[\p{L}'’-]{2,}/gu) ?? []).flatMap((word) => [word, ...word.split('-')])

/**
 * Tri provjere: uputnica na prethodnu bilješku prije koje bilješke nema, "nav. dj." za autora koji se dotad ne spominje i autor kojeg
 * nema na popisu. Lanac "ibid." i ponovljen puni oblik se NE prijavljuju: upute pravnih fakulteta u Zagrebu i Osijeku lanac dopuštaju, a
 * neki fakulteti puni oblik traže svaki put.
 */
export function footnoteIssues(blocks: readonly TextBlock[], sources: readonly ManuscriptSourceV1[]): TextResult {
  const notes = blocks.flatMap((block) => (OUTSIDE.has(block.role) ? [] : collectFootnotes(block.node).map((note) => {
    const before = flat(block.text.split(`^[${note}]`)[0]).slice(-60)
    return { block, note, clean: note.replace(LEAD, '').trim() || note, before }
  })))
  if (!notes.length) return null
  const listed = blocks.filter((block) => block.role === 'literatura').map((block) => block.text).join('\n')
  const authors = nameTokens(`${sources.map((source) => source.authors ?? '').join('\n')}\n${listed}`)
  const legalKeys = sources.flatMap((source) => legalCitationKey({ title: source.title, authors: source.authors, year: source.year, type: source.type, urlOrDoi: source.urlOrDoi, venue: source.venue }) ?? [])
  const report = checkFootnotes(notes.map((item) => item.clean), { prior: [], sourceSurnames: authors, legalKeys })
  const place = (item: (typeof notes)[number]) => placeOf(item.block, clip(item.note), item.before)
  const issues: TextIssue[] = []
  const orphans = new Map<string, TextIssue>()
  const used = new Set<number>()
  for (const finding of report.findings) {
    const head = finding.excerpt.replace(/…$/, '')
    const at = notes.findIndex((item, index) => !used.has(index) && item.clean.startsWith(head))
    if (at < 0) continue
    const item = notes[at]
    if (finding.id === 'fusnota-ibid-prva') {
      issues.push({ priority: 'visok', code: finding.id, question: 'Na koji izvor upućuje prva fusnota?', advice: 'Upućuje na prethodnu bilješku, a prije nje u radu nema nijedne. Provjeri nedostaje li fusnota ili ovdje treba navesti izvor.', places: [place(item)] })
    } else if (finding.id === 'fusnota-skraceno-prvo') {
      const name = foldSurname(footnoteSurname(item.clean) ?? '')
      if (!name || notes.slice(0, at).some((other) => foldSurname(other.note).includes(name))) continue
      issues.push({ priority: 'srednji', code: finding.id, question: 'Na koje djelo upućuje ova skraćena fusnota?', advice: 'Autor se u ranijim fusnotama ne spominje, pa čitatelj ne zna o kojem je djelu riječ. Provjeri je li izvor ranije naveden.', places: [place(item)] })
    } else if (finding.id === 'fusnota-siroce') {
      used.add(at)
      if (!authors.length || !looksLikeCitation(item.clean) || NOT_AN_AUTHOR.test(item.clean) || VIA.test(item.clean)) continue
      // Bez riječi "navedeno prema" preskače se samo kad je drugi autor doista na popisu.
      const via = VIA_WORK.exec(item.clean)?.[1]
      if (via && authors.some((author) => foldSurname(author) === foldSurname(via))) continue
      const name = footnoteSurname(item.clean) ?? ''
      const known = orphans.get(foldSurname(name))
      if (known) { if (known.places.length < MAX_PLACES) known.places.push(place(item)); continue }
      orphans.set(foldSurname(name), { priority: 'srednji', code: finding.id, question: `Je li ${name} na popisu literature?`, advice: 'To ime nije nađeno ni u popisu literature ni među izvorima uz rad. Provjeri ime ili dodaj izvor.', places: [place(item)] })
    }
  }
  return { issues: [...issues, ...orphans.values()], ...(authors.length ? {} : { note: 'Rad nema popis literature ni izvore, pa imena iz fusnota nisu uspoređena s popisom.' }) }
}

// ------------------------------------------------------------------ brojke i tablice u poglavlju

const YEAR = /^(?:1[89]|20)\d{2}\.?$/
const SHARE = /(?:^|[\s(])(?:%|postota[kc]|udio|udjel)/iu
const NOT_ADDITIVE = /stop[aeu]|promjen|rast|pad\b|prosje|sredin|medijan|ocjen|indeks|(?<!\p{L})(?:M|SD|p|t|F|r)(?!\p{L})|kumulativ|cumul/iu
const COUNT = /^(?:n|N|f|broj|frekvencij|ispitani|sudioni|odgovor)/iu
const SUBROW = /^\s*(?:od\s+(?:toga|čega|njih)|[-–•]|među(?:zbroj|zbir)|ukupno|svega|sveukupno|total)/iu
const MULTIPLE = /više\s+(?:odgovora|mogućih|izbora)|višestruk/iu
const decimals = (raw: string): number => /[.,](\d+)\s*%?\)?$/.exec(raw.trim())?.[1].length ?? 0

function tableIssues(block: TextBlock): TextIssue[] {
  const data = tableData(block.node)
  if (!data) return []
  const elements: DocElement[] = [{ kind: 'p', text: data.caption }, { kind: 'table', rows: data.rows }]
  const [header, ...body] = data.rows
  const last = body.length - 1
  const place = [placeOf(block, data.caption ? clip(data.caption) : 'Tablica bez natpisa', '')]
  // Podzbrojevi i retci "od toga" znače da se stupac ne zbraja redom.
  const nested = body.some((row, index) => SUBROW.test(row[0] ?? '') && index !== last)
  return checkTables(elements).nalazi.flatMap((finding): TextIssue[] => {
    const column = header.indexOf(finding.stupac)
    if (nested || column < 0 || NOT_ADDITIVE.test(finding.stupac)) return []
    const summed = body.filter((row) => !SUBROW.test(row[0] ?? '')).map((row) => row[column] ?? '').filter((value) => /\d/.test(value))
    // Zaokruživanje: svaki pribrojnik nosi najviše pola zadnje decimale.
    const slack = summed.length * 0.5 * 10 ** -Math.max(0, ...summed.map(decimals)) + 1e-9
    const code = `tablica:${finding.vrsta}`
    if (finding.vrsta === 'ukupno_ne_zbraja') {
      const total = finding.prijavljeno ?? 0
      const largest = Math.max(...summed.map((value) => Number(value.replace(/[^\d,.]/g, '').replace(/\.(?=\d{3})/g, '').replace(',', '.'))))
      if (Math.abs(total - finding.zbroj) <= slack || total <= largest) return []
      return [{ priority: 'visok', code, question: `Slaže li se redak „Ukupno” sa stupcem „${finding.stupac}”?`, advice: `U retku stoji ${hr(total)}, a ostali retci zajedno daju ${hr(finding.zbroj)}. Provjeri brojke u tablici.`, places: place }]
    }
    if (finding.vrsta === 'postoci_ne_daju_sto') {
      const series = body.some((row) => YEAR.test((row[0] ?? '').trim()))
      const off = Math.abs(finding.zbroj - 100)
      if (!SHARE.test(finding.stupac) || series || off <= slack || off > 5 || MULTIPLE.test(`${data.caption} ${data.source}`)) return []
      return [{ priority: 'srednji', code, question: `Daju li postoci u stupcu „${finding.stupac}” zajedno sto posto?`, advice: `Zbroj je ${hr(finding.zbroj)} %. Provjeri brojke; ako dio odgovora nije prikazan, napiši to uz tablicu.`, places: place }]
    }
    if (!COUNT.test(finding.stupac)) return []
    return [{ priority: 'srednji', code, question: `Koliki je broj ispitanika u tablici: ${finding.n_natpis} ili ${hr(finding.zbroj)}?`, advice: `Natpis navodi n = ${finding.n_natpis}, a stupac „${finding.stupac}” daje ${hr(finding.zbroj)}. Ako dio ispitanika nije odgovorio, napiši to uz tablicu.`, places: place }]
  })
}

const NUM = String.raw`(\d{1,3}(?:[.,]\d+)?)`
const PCT = String.raw`\s*(?:%|posto(?!\p{L}))`
const FROM_TO = new RegExp(String.raw`(?<!\p{L})sa?\s+${NUM}(?:${PCT})?\s+na\s+${NUM}${PCT}`, 'iu')
const CHANGE = new RegExp(String.raw`(?<!\p{L})za\s+${NUM}${PCT}`, 'iu')
const num = (raw: string): number => Number(raw.replace(',', '.'))

/** "Porast s 20 % na 25 %, odnosno za 5 %": promjena jednaka razlici dvaju udjela je u postotnim bodovima. */
function pointIssue(sentence: string): string | null {
  const pair = FROM_TO.exec(sentence)
  const change = CHANGE.exec(sentence)
  if (!pair || !change || !checkCalculationText(sentence).some((item) => item.pravilo === 'postotni_bod' && item.stanje === 'greska')) return null
  const [from, to, by] = [num(pair[1]), num(pair[2]), num(change[1])]
  const relative = from ? Math.abs(((to - from) / from) * 100) : Number.NaN
  if (Math.abs(Math.abs(to - from) - by) > 0.05 || Math.abs(relative - by) <= 0.5) return null
  return `Razlika između ${pair[1]} % i ${pair[2]} % je ${change[1]} postotnih bodova${Number.isFinite(relative) ? `, a relativna promjena oko ${hr(Math.round(relative))} %` : ''}. Provjeri što želiš reći.`
}

export function calculationIssues(blocks: readonly TextBlock[]): TextResult {
  const issues: TextIssue[] = []
  let read = false
  for (const block of blocks) {
    if (OUTSIDE.has(block.role)) continue
    if (tableData(block.node)) { read = true; issues.push(...tableIssues(block)); continue }
    if (!/%|posto/.test(block.text)) continue
    read = true
    for (const sentence of sentences(flat(block.text))) {
      const advice = pointIssue(sentence)
      if (advice) issues.push({ priority: 'srednji', code: 'brojke:postotni-bod', question: 'Je li promjena izražena u postocima ili u postotnim bodovima?', advice, places: [placeOf(block, clip(sentence), sentence)] })
    }
  }
  return read ? { issues } : null
}

// ------------------------------------------------------------------ statistika

const P_VALUE = /(?<!\p{L})p\s*(?:[=<>≤≥]|<=|>=)\s*0?[,.]\d/iu
/** Veliko P je i korak navoja, snaga ili tlak: p-vrijednost je uz riječ iz statistike ili kao prag ("P < 0,05"). */
const CAPITAL_P = /(?<!\p{L})P\s*(?:[=>≥]|>=)/gu
const STATISTICAL = /znača[jn]|signifikan|statisti|hipotez|korelac|povezanost|razlik|regresij|varijanc|t-test|χ/iu
const statisticalText = (text: string): string => (STATISTICAL.test(text) ? text : text.replace(CAPITAL_P, ' '))
/** "#H5" i "H2.html" u web-adresi nisu oznake hipoteza. */
const withoutUrls = (text: string): string => text.replace(/(?:https?:\/\/|www\.)\S+/giu, ' ')
/** Prag naveden riječima ili u legendi tablice, šire od uzoraka u checkStatistics: ovdje je propušten nalaz bolji od lažnog. */
const ALPHA_NAMED = /α|(?<!\p{L})alfa(?!\p{L})|(?:razin|prag|granic|nivo)\p{L}*\s+(?:\p{L}+\s+){0,2}(?:značajn|signifikant|rizik|pouzdanost)|\*\s*p\s*[<≤]/iu
const TEST_NAMED = /test|korelacij|regresij|anova|varijanc|pearson|spearman|kvadrat|χ|chi/iu
const BORDERLINE = /(?:granično|marginalno|na\s+granici)/iu
const EARLY: ReadonlySet<SectionRole> = new Set<SectionRole>(['uvod', 'cilj', 'teorija', 'pregled_literature'])
const CITED = /\([^()]*\b(?:19|20)\d{2}[a-z]?\b[^()]*\)|\[(?:@|\d)|\^\[/
/** Presuda o svim hipotezama zajedno ("Hipoteze koje su postavljene potvrđene su"), bez oznaka. */
const VERDICT = String.raw`(?:potvrđ|potvrd|prihvać|odbač|opovrg)\p{L}*`
const ALL_DECIDED = new RegExp(String.raw`(?<!\p{L})(?:hipoteze(?!\p{L})[^.;]{0,80}${VERDICT}|${VERDICT}(?:\s+\p{L}+){0,3}\s+hipoteze(?!\p{L}))`, 'iu')
const NOT_ALL = /(?<!\p{L})(?:H\s?\d|će|ako|ukoliko|bi|osim|jedn\p{L}*|neke|dio|većin\p{L}*)(?!\p{L})/iu
/** Uz nultu hipotezu "H1" je njezina alternativa, a ne redni broj hipoteze rada. */
const NULL_HYPOTHESIS = /(?<!\p{L})(?:H\s?0|nult\p{L}*\s+hipotez\p{L}*)(?![\p{L}\d])/iu
/** Zaključak kraći od ovoga još se piše, pa hipotezama nije mjesto presude. */
const MIN_CONCLUSION_WORDS = 40

export function statisticsIssues(blocks: readonly TextBlock[]): TextResult {
  const body = blocks.filter((block) => !OUTSIDE.has(block.role))
  const prose = body.filter((block) => !tableData(block.node)).map((block) => ({ block, text: flat(block.text) }))
  const all = body.map((block) => flat(block.text)).join('\n')
  const issues: TextIssue[] = []
  const alpha = declaredAlpha(prose.map((item) => item.text).join('\n'))
  let read = false
  let own: ReviewPlace | null = null
  for (const { block, text } of prose) {
    if (!P_VALUE.test(statisticalText(text))) continue
    read = true
    const all = commonSentences(text)
    own ??= EARLY.has(block.role) || CITED.test(block.text) ? null : placeOf(block, clip(all.find((item) => P_VALUE.test(item)) ?? text))
    for (const finding of checkStatistics({ body: text }, alpha).findings) {
      if (!finding.excerpt) continue
      const sentence = all.find((item) => item.startsWith(finding.excerpt ?? '')) ?? finding.excerpt
      const place = [placeOf(block, clip(sentence), sentence)]
      if (finding.id === 'statistika-proturjecje') {
        // Dvije p-vrijednosti i dvije presude u istoj rečenici: ne zna se koja kojoj pripada.
        const several = (sentence.match(/(?<!\p{L})p\s*[=<>≤≥]/giu) ?? []).length > 1 && (sentence.match(/znača[jn]/giu) ?? []).length > 1
        if (several || BORDERLINE.test(sentence)) continue
        issues.push({ priority: 'visok', code: finding.id, question: 'Slaže li se opis rezultata s p-vrijednošću?', advice: `${finding.message.replace(/"([^"]*)"/, '„$1”').replace(/\b0\.(\d)/g, '0,$1')}. Provjeri brojku, opis i prag značajnosti.`, places: place })
      } else if (finding.id === 'statistika-p-nula') {
        issues.push({ priority: 'srednji', code: finding.id, question: 'Je li p-vrijednost doista nula?', advice: 'Program ispisuje 0,000 kad je vrijednost vrlo mala. Uobičajeno se piše p < 0,001; provjeri ispis.', places: place })
      }
    }
  }
  if (own) {
    const place = own
    if (alpha === null && !ALPHA_NAMED.test(all)) issues.push({ priority: 'srednji', code: 'statistika:prag', question: 'Uz koji prag značajnosti čitaš rezultate?', advice: 'Rad navodi p-vrijednosti, a prag nije nađen. Ako ga nisi naveo, dodaj ga u metodu.', places: [place] })
    if (!TEST_NAMED.test(all)) issues.push({ priority: 'srednji', code: 'statistika:test', question: 'Kojim je testom dobivena p-vrijednost?', advice: 'Naziv statističkog testa nije nađen nigdje u radu. Provjeri je li naveden uz rezultat ili u metodi.', places: [place] })
  }
  const conclusion = prose.filter(({ block }) => block.role === 'zakljucak').map(({ text }) => text).join(' ')
  if (/hipotez/iu.test(all)) {
    const report = checkHypotheses({ body: prose.map((item) => withoutUrls(item.text)).join('\n') })
    if (report.status !== 3 && conclusion.split(/\s+/).length >= MIN_CONCLUSION_WORDS) {
      read = true
      const decided = prose.some(({ block, text }) => !EARLY.has(block.role) && commonSentences(text).some((sentence) => ALL_DECIDED.test(sentence) && !NOT_ALL.test(sentence)))
      const left = decided ? [] : report.bez_presude.filter((item) => item > 0)
      const open = left.length === 1 && left[0] === 1 && NULL_HYPOTHESIS.test(all) ? [] : left
      const places = open.flatMap((number) => {
        const hit = prose.find(({ text }) => new RegExp(`(?<!\\p{L})H\\s?${number}[a-z]?(?![\\p{L}\\d])`, 'u').test(withoutUrls(text)))
        return hit ? [placeOf(hit.block, clip(hit.text))] : []
      })
      if (open.length) issues.push({ priority: 'srednji', code: 'hipoteza-bez-presude', question: `Što rad zaključuje o ${open.length > 1 ? 'hipotezama' : 'hipotezi'} ${open.map((item) => `H${item}`).join(', ')}?`, advice: 'U radu nije nađena rečenica koja kaže je li potvrđena ili odbačena. Ako jest, provjeri je li uz nju ista oznaka.', places: places.slice(0, MAX_PLACES) })
    }
  }
  return read ? { issues } : null
}
