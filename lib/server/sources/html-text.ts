// Glavni tekst obične web stranice (HTML) za citiranje: odlomci s naslovom odjeljka u kojem stoje, bez izbornika, kolačića, podnožja
// i skrivenog teksta. Jedan linearan prolaz po oznakama, bez izvršavanja skripti i bez dohvata iz stranice.
// Stranica nema broj stranice: lokator je naslov odjeljka (EvidencePassage.webSection), nikad izmišljena stranica ni redni broj.
// Tekst je nepouzdan ulaz; u uputi modelu stoji samo unutar ograde podataka (writing-engine/fence.ts).
import { decodeText as decodeBasic } from './landing'

export interface PageBlock { /** Naslov odjeljka iznad odlomka; null kad ga stranica nema. */ section: string | null; text: string }

export interface PageText {
  /** Kako se stranica sama zove: `title`, og:title, citation_title i prvi h1 (za provjeru pripada li traženom djelu). */
  titles: string[]
  /** Potpis i datum objave iz podataka same stranice (meta oznake, JSON-LD); null kad ih nema. */
  author: string | null
  published: string | null
  blocks: PageBlock[]
  textChars: number
  /** Stranica se predstavlja kao zapis znanstvenog rada (meta oznake citation_*): kratak tekst je tada sažetak, ne rad. */
  scholarly: boolean
  /** Zašto se stranica ne smije koristiti: zid plaćanja, prijava ili provjera robota. Tada blocks ne služi ničemu. */
  refusal: 'paywall' | 'bot_check' | 'login' | null
}

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr'])
/** Sadržaj do zatvaranja nije HTML ili nije tekst za čitanje. */
const RAW = new Set(['script', 'style', 'noscript', 'template', 'textarea', 'iframe', 'title', 'svg', 'math', 'object', 'canvas', 'video', 'audio', 'select', 'button', 'xmp'])
const BLOCK = new Set(['address', 'article', 'aside', 'blockquote', 'body', 'center', 'dd', 'details', 'div', 'dl', 'dt', 'fieldset', 'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'li', 'main', 'nav', 'ol', 'p', 'pre', 'section', 'summary', 'table', 'tbody', 'tfoot', 'thead', 'tr', 'ul'])
const DROP_TAG = new Set(['nav', 'footer', 'aside', 'dialog', 'menu'])
const DROP_ROLE = /^(?:navigation|banner|contentinfo|complementary|search|dialog|alertdialog|menu|menubar)$/i
/** Riječ u nazivu klase ili id-u koja označava dio okvira stranice, a ne tekst. */
const DROP_CLASS = /(?:^|[-_])(?:nav|navbar|navigation|menu|submenu|breadcrumbs?|cookies?|consent|gdpr|footer|sidebar|shar(?:e|ing)|social|related|newsletter|popup|modal|overlay|banner|skip|toolbar|pagination|pager|comments?|advert|ads|promo|login|search|izbornik|kolacici|podnozje)(?:[-_]|$)|cookie|consent|breadcrumb/i
const HIDDEN_STYLE = /(?:display\s*:\s*none|visibility\s*:\s*hidden|font-size\s*:\s*0(?:px|em|rem|pt|%)?\s*(?:;|!|$)|opacity\s*:\s*0(?:\.0+)?\s*(?:;|!|$))/i
const TAG_ATTRS_MAX = 4_096
/** Dublje ugniježđene oznake se ne prate (zaštita od namjerno pokvarenog HTML-a). */
const DEPTH_MAX = 400
const SECTION_CHARS = 120
/** Kratki susjedni odlomci istog odjeljka (stavke popisa, retci tablice) spajaju se do ove duljine. */
const MERGE_CHARS = 500
const SHORT_CHARS = 120

const CHALLENGE_TITLE = /^(?:just a moment|attention required|access denied|pardon our interruption|robot check|are you a (?:human|robot)|verify(?:ing)? you are human|security check|ddos-guard)/i
const CHALLENGE_BODY = /cf-chl|_Incapsula_Resource|px-captcha|awsWafCookie|g-recaptcha|h-captcha|cf-turnstile|datadome/i
const PAYWALL = /["']isAccessibleForFree["']\s*:\s*["']?false|<meta\b[^>]{0,200}article:content_tier[^>]{0,200}(?:locked|metered)/i
const ARTICLE_LINE = /^(?:Članak|Article)\s+\d+(?:\.?\s?[a-z])?\.?$/i
const COOKIE_NOTICE = /\b(?:kolačić\p{L}*|cookies?)(?!\p{L})/iu
const COOKIE_ACTION = /prihvać|prihvat|postavk|pristan|suglas|accept|settings|consent|preferences|poboljša\p{L}* korisničk|improve your/iu

const ATTR: Readonly<Record<string, RegExp>> = Object.fromEntries(['class', 'id', 'role', 'style', 'name', 'property', 'content'].map((name) => [name, new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i')]))

function attr(tag: string, name: string): string {
  const m = ATTR[name].exec(tag)
  return m ? m[1] ?? m[2] ?? m[3] ?? '' : ''
}

/** Kraj oznake od `<`, uz navodnike u atributima; -1 kad se ne zatvara. */
function tagEnd(html: string, from: number): number {
  let quote = ''
  for (let i = from; i < html.length; i += 1) {
    const c = html[i]
    if (quote) { if (c === quote) quote = '' } else if (c === '>') return i
    else if ((c === '"' || c === "'") && html[i - 1] === '=') quote = c
  }
  return -1
}

/** Tekst odgovora u kodnoj stranici iz zaglavlja ili meta oznake (stare hrvatske stranice su windows-1250). */
export function decodeHtml(bytes: Uint8Array, contentType: string): string {
  const named = /charset\s*=\s*["']?([\w-]+)/i
  const label = named.exec(contentType)?.[1] ?? named.exec(new TextDecoder('latin1').decode(bytes.slice(0, 4096)))?.[1] ?? 'utf-8'
  try { return new TextDecoder(label).decode(bytes) } catch { return new TextDecoder().decode(bytes) }
}

/** Imenovani znakovi koje stare stranice rabe umjesto slova; brojčane i osnovne rješava landing.ts. */
const NAMED: Readonly<Record<string, string>> = {
  ndash: '–', mdash: '—', hellip: '…', lsquo: '‘', rsquo: '’', sbquo: '‚', ldquo: '“', rdquo: '”', bdquo: '„', laquo: '«', raquo: '»', bull: '•', middot: '·', deg: '°', sect: '§', euro: '€', copy: '©', reg: '®', times: '×', shy: '', zwnj: '', ensp: ' ', emsp: ' ', thinsp: ' ',
  scaron: 'š', Scaron: 'Š', zcaron: 'ž', Zcaron: 'Ž', ccaron: 'č', Ccaron: 'Č', cacute: 'ć', Cacute: 'Ć', dstrok: 'đ', Dstrok: 'Đ',
  agrave: 'à', aacute: 'á', acirc: 'â', atilde: 'ã', auml: 'ä', aring: 'å', aelig: 'æ', ccedil: 'ç', egrave: 'è', eacute: 'é', ecirc: 'ê', euml: 'ë', igrave: 'ì', iacute: 'í', icirc: 'î', iuml: 'ï', ntilde: 'ñ', ograve: 'ò', oacute: 'ó', ocirc: 'ô', otilde: 'õ', ouml: 'ö', oslash: 'ø', ugrave: 'ù', uacute: 'ú', ucirc: 'û', uuml: 'ü', yacute: 'ý', szlig: 'ß', oelig: 'œ',
  Agrave: 'À', Aacute: 'Á', Acirc: 'Â', Auml: 'Ä', Ccedil: 'Ç', Egrave: 'È', Eacute: 'É', Ecirc: 'Ê', Iacute: 'Í', Icirc: 'Î', Oacute: 'Ó', Ocirc: 'Ô', Ouml: 'Ö', Uacute: 'Ú', Uuml: 'Ü',
}
const decodeText = (text: string): string => decodeBasic(text.replace(/&([A-Za-z]{2,8});/g, (whole, name: string) => NAMED[name] ?? whole))

/** `framed`: unutar izbornika, podnožja i slično (oznaka ili uloga); `styled`: isto po nazivu klase, što glavni sadržaj poništava. */
interface Frame { name: string; framed: boolean; styled: boolean; hidden: boolean; main: boolean; link: boolean }
interface Raw { heading: number; text: string; linkChars: number; main: boolean; row: boolean }

function scan(html: string, useClasses: boolean): { blocks: Raw[]; titles: string[]; password: boolean } {
  const blocks: Raw[] = []
  const titles: string[] = []
  const stack: Frame[] = [{ name: '#root', framed: false, styled: false, hidden: false, main: false, link: false }]
  /** Koliko je okvira tog naziva otvoreno: zatvaranje bez para se preskače bez pretrage cijelog stoga. */
  const opened = new Map<string, number>()
  const cut = (length: number) => { while (stack.length > length) { const { name } = stack.pop()!; opened.set(name, opened.get(name)! - 1) } }
  let text = ''
  let started = false
  let linkChars = 0
  let inMain = false
  let heading = 0
  let row = false
  let password = false
  let title: string | null = null
  const top = () => stack[stack.length - 1]
  const flush = () => {
    // <br><br> dijeli odlomke; jedan <br> je samo novi redak.
    const parts = text.split(/\u0001(?:\s*\u0001)+/)
    for (const part of parts) {
      const clean = decodeText(part.replace(/\u0001/g, ' '))
      if (clean) blocks.push({ heading, text: clean, linkChars: Math.round((linkChars * part.length) / Math.max(1, text.length)), main: inMain, row })
    }
    text = ''
    started = false
    linkChars = 0
    row = false
  }
  const append = (raw: string) => {
    if (title !== null) title += raw
    const at = top()
    if (at.framed || at.styled || at.hidden) return
    // Odlomak pripada glavnom sadržaju ako mu pripada njegov prvi vidljivi znak.
    if (!started && /\S/.test(raw)) { started = true; inMain = at.main }
    text += raw
    if (at.link) linkChars += raw.length
  }
  const closeTitle = () => {
    const clean = decodeText(title ?? '')
    if (clean) titles.push(clean)
    title = null
  }
  let i = 0
  while (i < html.length) {
    const open = html.indexOf('<', i)
    if (open < 0) { append(html.slice(i)); break }
    if (open > i) append(html.slice(i, open))
    if (html.startsWith('<!--', open)) { const end = html.indexOf('-->', open + 4); if (end < 0) break; i = end + 3; continue }
    const next = html[open + 1] ?? ''
    if (!/[a-z/!?]/i.test(next)) { append('&lt;'); i = open + 1; continue }
    const end = tagEnd(html, open + 1)
    if (end < 0) break
    const tag = html.slice(open, Math.min(end, open + TAG_ATTRS_MAX))
    i = end + 1
    const name = /^<\/?([a-z][a-z0-9:-]*)/i.exec(tag)?.[1].toLowerCase()
    if (!name) continue
    if (tag[1] === '/') {
      if (/^h[1-6]$/.test(name)) { flush(); heading = 0; if (title !== null) closeTitle() } else if (BLOCK.has(name)) flush()
      if (opened.get(name)) cut(stack.findLastIndex((frame) => frame.name === name))
      continue
    }
    if (name === 'br') { append('\u0001'); continue }
    if (name === 'td' || name === 'th') append(' ')
    if (name === 'input' && /\stype\s*=\s*["']?password/i.test(tag)) password = true
    if (VOID.has(name)) { if (name === 'hr') flush(); continue }
    if (RAW.has(name)) {
      const close = new RegExp(`</${name}\\s*>`, 'gi')
      close.lastIndex = i
      const found = close.exec(html)
      if (name === 'title' && found && !titles.length) { const clean = decodeText(html.slice(i, found.index)); if (clean) titles.push(clean) }
      if (tag.endsWith('/') && (name === 'svg' || name === 'math')) continue
      if (!found) break
      i = close.lastIndex
      continue
    }
    if (BLOCK.has(name)) flush()
    if (name === 'tr') row = true
    // Nezatvoreni <p> zatvara svaki blok, a <li> sljedeći <li>.
    if (stack.length > 1 && ((top().name === 'p' && BLOCK.has(name)) || (name === 'li' && top().name === 'li'))) cut(stack.length - 1)
    if (/^h[1-6]$/.test(name)) { heading = Number(name[1]); if (name === 'h1' && title === null) title = '' }
    const at = top()
    // Oznaka bez razmaka nema atributa: većina oznaka preskače čitanje klasa i uloga.
    const bare = !/\s/.test(tag)
    const role = bare ? '' : attr(tag, 'role')
    const contentRoot = name === 'main' || name === 'article' || /^main$/i.test(role)
    const framed = DROP_TAG.has(name) || DROP_ROLE.test(role) || (name === 'header' && !at.main)
    const styled = !bare && useClasses && name !== 'html' && name !== 'body' && `${attr(tag, 'class')} ${attr(tag, 'id')}`.split(/\s+/).some((item) => DROP_CLASS.test(item))
    const hidden = !bare && (/\saria-hidden\s*=\s*["']?true/i.test(tag) || /\shidden(?:\s|=|\/|$)/i.test(tag.replace(/"[^"]*"|'[^']*'/g, '""')) || HIDDEN_STYLE.test(attr(tag, 'style')))
    if (stack.length >= DEPTH_MAX) continue
    opened.set(name, (opened.get(name) ?? 0) + 1)
    stack.push({ name, hidden: at.hidden || hidden, framed: at.framed || framed, styled: contentRoot ? false : at.styled || styled, main: at.main || contentRoot, link: at.link || name === 'a' })
  }
  flush()
  return { blocks, titles, password }
}

const size = (blocks: readonly Raw[]) => blocks.reduce((sum, block) => sum + (block.heading ? 0 : block.text.length), 0)

/** Naslov odjeljka kao lokator: jedan redak bez navodnika i uglatih zagrada (stoji u oznaci odlomka u uputi). */
export function sectionLabel(raw: string): string | null {
  const text = raw.replace(/[[\]"“”„«»<>]/g, ' ').replace(/\s+/g, ' ').trim()
  if (text.length < 3) return null
  if (text.length <= SECTION_CHARS) return text
  return `${text.slice(0, SECTION_CHARS).replace(/\s+\S*$/, '')}…`
}

function metaTitle(html: string, name: string): string | null {
  for (const tag of html.slice(0, 300_000).match(/<meta\b[^<>]{0,1500}>/gi) ?? []) {
    if ((attr(tag, 'name') || attr(tag, 'property')).toLowerCase() === name) return decodeText(attr(tag, 'content')) || null
  }
  return null
}

const BYLINE_CHARS = 120
/** Ime iz podataka stranice; adresa profila i korisnički račun sustava nisu potpis. */
const personName = (raw: string | null | undefined): string | null => {
  const name = raw?.replace(/\s+/g, ' ').trim()
  return name && name.length <= BYLINE_CHARS && !/^https?:|@|^(?:admin|administrator|editor|webmaster)$/i.test(name) ? name : null
}
const isoDay = (raw: string | null | undefined): string | null => /^\s*(\d{4}[-/]\d{2}[-/]\d{2})/.exec(raw ?? '')?.[1].replaceAll('/', '-') ?? null

/** Potpis i datum iz JSON-LD zapisa članka; ostali zapisi stranice (ustanova, izbornik) preskaču se. */
function linkedData(html: string): { author: string | null; published: string | null } {
  for (const [, body] of html.matchAll(/<script\b[^>]{0,200}application\/ld\+json[^>]{0,200}>([^<]{1,200000})<\/script/gi)) {
    let data: unknown
    try { data = JSON.parse(body) } catch { continue }
    const graph = (data as { '@graph'?: unknown } | null)?.['@graph']
    for (const item of [data, graph].flat() as ({ datePublished?: unknown; author?: unknown } | null)[]) {
      if (!item || typeof item !== 'object' || typeof item.datePublished !== 'string') continue
      const names = [item.author].flat().flatMap((entry) => {
        const name = typeof entry === 'string' ? entry : (entry as { name?: unknown } | null)?.name
        return typeof name === 'string' ? personName(decodeText(name)) ?? [] : []
      })
      return { author: names.length ? [...new Set(names)].slice(0, 5).join('; ') : null, published: isoDay(item.datePublished) }
    }
  }
  return { author: null, published: null }
}

export function pageText(html: string): PageText {
  let got = scan(html, true)
  // Neke stranice cijeli sadržaj drže u omotaču s klasom poput "with-sidebar": kad filtar po klasama odnese većinu teksta, ne vrijedi.
  const plain = scan(html, false)
  if (size(got.blocks) < size(plain.blocks) * 0.25) got = plain
  const titles = [...new Set([metaTitle(html, 'citation_title'), metaTitle(html, 'og:title'), ...got.titles].filter((item): item is string => Boolean(item)))].slice(0, 5)
  const mainOnly = got.blocks.filter((block) => block.main)
  const scope = size(mainOnly) >= Math.max(600, size(got.blocks) * 0.35) ? mainOnly : got.blocks

  // Naslov same stranice ponovljen kao međunaslov nije odjeljak.
  const isPageTitle = (label: string) => titles.some((title) => title.includes(label) || (title.length >= 12 && label.includes(title)))
  const blocks: PageBlock[] = []
  const seen = new Set<string>()
  let section: string | null = null
  let firstH1 = true
  for (const block of scope) {
    if (block.heading) {
      const label = sectionLabel(block.text)
      // Prvi h1 je naslov same stranice, a ne odjeljak.
      if (block.heading === 1 && firstH1) { firstH1 = false; section = null } else if (label) section = isPageTitle(label) ? null : label
      continue
    }
    const { text } = block
    // Propisi (Narodne novine) naslov članka pišu kao običan kratak odlomak; članak je lokator.
    if (ARTICLE_LINE.test(text)) { section = text.replace(/\.$/, ''); continue }
    if (block.linkChars > text.length * 0.6 && text.length < 400) continue
    if (text.length < 500 && COOKIE_NOTICE.test(text) && COOKIE_ACTION.test(text)) continue
    if (!block.row && text.length < 20 && !/[.!?:]$/.test(text)) continue
    if (text.length > 40) { if (seen.has(text)) continue; seen.add(text) }
    const last = blocks[blocks.length - 1]
    if (last && last.section === section && text.length < SHORT_CHARS && last.text.length + text.length < MERGE_CHARS) last.text += `\n${text}`
    else blocks.push({ section, text })
  }
  const textChars = blocks.reduce((sum, block) => sum + block.text.length, 0)
  const refusal = PAYWALL.test(html) ? 'paywall'
    : titles.some((item) => CHALLENGE_TITLE.test(item)) || (textChars < 1500 && CHALLENGE_BODY.test(html)) ? 'bot_check'
      : got.password && textChars < 1500 ? 'login' : null
  const scholarly = ['citation_title', 'citation_doi', 'citation_journal_title'].some((name) => metaTitle(html, name) !== null)
  const linked = linkedData(html)
  const author = linked.author ?? personName(metaTitle(html, 'citation_author')) ?? personName(metaTitle(html, 'author')) ?? personName(metaTitle(html, 'article:author'))
  const published = linked.published ?? isoDay(metaTitle(html, 'article:published_time')) ?? isoDay(metaTitle(html, 'citation_publication_date'))
  return { titles, author, published, blocks, textChars, scholarly, refusal }
}
