export const NUMERIC_REASONS = ["unit_context_not_found", "comparison_direction_mismatch", "year_context_not_found", "baseline_context_not_found"] as const
const UNITS = [
  ["pp", "postotn[a-z]* bod[a-z]*|percentage points?|p\\.?\\s*p\\.?"],
  ["pct", "%|posto|postot(?:ak|ka|aka)|per ?cent"],
  ["permille", "‰|promil[a-z]*|per mille"],
  ["eur", "€|eur(?:a|o|os)?"],
  ["usd", "\\$|usd|dolara?|dollars?"],
  ["hrk", "hrk|kun[aeu]"],
  ["kg", "kg|kilogram[a-z]*"],
  ["g", "g(?!\\.)|gram[a-z]*"],
  ["km", "km|kilomet[a-z]*"],
  ["m", "m|metara|metra|meters?"],
  ["people", "osob[aeu]|ljudi|people|persons?"],
  ["votes", "glas(?:a|ova)?|votes?"],
  ["seats", "mandat[a-z]*|seats?"],
  ["children", "djece|djevojčica i dječaka|djecom|children"],
  ["residents", "stanovnik[a-z]*|residents?|inhabitants?"],
  ["time_h", "sati|sata|hours?"],
  ["time_d", "dana|days?"],
  ["area", "km2|square kilome(?:tres|ters)"],
  ["respondents", "ispitanik[a-z]*|respondents?"]
]
const SCALES = [
  ["k", "tisu[ćc][aeu]|thousand"],
  ["M", "milijun[a-z]*|million[s]?"],
  ["B", "milijard[a-z]*|billion[s]?"]
]
const DIRECTIONS = [
  ["up", "rast|rasl[aoi]|poras[a-z]*|naras[a-z]*|poveć[a-z]*|porast[a-z]*|grew|rose|risen|increas[a-z]*|growth"],
  ["down", "pad(?:a|u|om|ala|ao|ali)?|pao|pal[aoi]|smanj[a-z]*|sniž[a-z]*|opao|opal[aoi]|declin[a-z]*|decreas[a-z]*|fell|dropped|fall"],
  ["ge", "najmanje|barem|at least|no less than"],
  ["le", "najviše|at most|no more than"],
  ["gt", "više od|već[aie] od|(?<!no )more than|above|over|greater than"],
  ["lt", "manje od|manj[aie] od|(?<!no )less than|below|under|fewer than"]
]
const NUM = "[+−-]?\\d+(?: \\d{3}(?!\\d))*(?:[.,]\\d+)?"
const BOUNDARY = "[;!?]|(?<!\\d)\\.(?=\\s)|\\s(?:dok|whereas|while|ali|but)\\s|\\n"
const BASE = "(?:^| )(?:s|sa|od|from)\\s+([+−-]?\\d+(?: \\d{3}(?!\\d))*(?:[.,]\\d+)?)\\s*([^\\d,;]{0,28}?)\\s*(?:na|do|to)\\s*$"
const YEAR = "(?<!\\d)(?:18|19|20)\\d\\d(?!\\d)"
const RELATIVE = "(?:u odnosu na|u usporedbi s[a]?|compared (?:to|with)|relative to|nego|than)\\s+((?<!\\d)(?:18|19|20)\\d\\d(?!\\d))"

const units = UNITS.map(([key, pattern]) => ({key, re: new RegExp('^(?:' + pattern + ')(?![a-zčćžšđ0-9])')}))
const scales = SCALES.map(([key, pattern]) => ({key, re: new RegExp('^(?:' + pattern + ')(?![a-zčćžšđ0-9])')}))
const directions = DIRECTIONS.map(([key, pattern]) => ({
  key, re: new RegExp('(?<![a-zčćžšđ])(?:' + pattern + ')(?![a-zčćžšđ0-9])','g'),
}))

function canonical(raw: string): string {
  // Three digits after a single separator can also denote a thousands group.
  if (/^[+−-]?[1-9]\d{0,2}[.,]\d{3}$/.test(raw)) return raw.replace(',', '.').replace('−', '-').replace(/^\+/, '')
  return raw.replaceAll(' ', '').replace(',', '.').replace('−', '-').replace(/^\+/, '')
    .replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '')
}

function unitOf(before: string, after: string) {
  let rest = after.trimStart()
  let scale = ''
  for (const {key,re} of scales) {
    const m = rest.match(re)
    if (m) {
      scale = key
      rest = rest.slice(m[0].length).trimStart()
      break
    }
  }
  for (const {key,re} of units) if (re.test(rest)) return scale + key
  const code = before.match(/\b(eur|usd|hrk)\s*$/)
  if (code) return scale + code[1]
  const prefix = before.trimEnd().slice(-1)
  return scale + (prefix === '€' ? 'eur' : prefix === '$' ? 'usd' : '')
}

function denominator(right: string): string {
  const tail = right.replace(/^\s*(?:%|posto|per ?cent)\s+(?:(?:od|of|the|all|total|ukupn[a-z]+|svih) )*/, '')
  if (tail === right) return ''
  if (/^(?:bdp|gdp)(?![a-zčćžšđ])/.test(tail)) return 'gdp'
  if (/^(?:glasova|votes)(?![a-zčćžšđ])/.test(tail)) return 'votes'
  if (/^(?:ispitanika|respondents)(?![a-zčćžšđ])/.test(tail)) return 'respondents'
  if (/^(?:stanovništva|population)(?![a-zčćžšđ])/.test(tail)) return 'population'
  return ''
}

function facts(text: string): string[][] {
  const clean = text.normalize('NFKC').toLowerCase()
    .replace(/\((?:[^()\n]{1,120},\s*)?(?:19|20)\d\d[a-z]?(?:\s*:\s*[^()]{1,35})?\)/g, '')
    .replace(/[^\S\n]+/g, ' ')
  const out: string[][] = []
  for (const clause of clean.split(new RegExp(BOUNDARY))) {
    for (const m of clause.matchAll(new RegExp(NUM,'g'))) {
      const left = clause.slice(Math.max(0, m.index - 105),m.index)
      const right = clause.slice(m.index + m[0].length, m.index + m[0].length + 85)
      let unit = unitOf(left,right)
      const start = left.match(new RegExp(BASE))
      const isYear = new RegExp('^'+YEAR+'$')
      if (!unit && start && !isYear.test(m[0]) && !isYear.test(start[1])) unit = 'count'
      if (!unit || (unit === 'g' && isYear.test(m[0]))) continue
      let baseline = start ? canonical(start[1]) + ':' + (unitOf('',start[2]) || unit) : ''
      const scope = left.split(/, |\s+(?:a|dok|while|whereas) /).at(-1) || ''
      let direction = ''
      let nearest = -1
      for (const {key,re} of directions) {
        for (const match of scope.matchAll(re)) {
          if (match.index > nearest) {
            nearest = match.index
            direction = key
          }
        }
      }
      if (!direction && /^\s*(?:%|posto)?\s*(?:više|već[aie]|viš[aie]|more|higher|greater)(?![a-z])/.test(right)) direction = 'up'
      if (!direction && /^\s*(?:%|posto)?\s*(?:manj[aie]|less|lower|smaller)(?![a-z])/.test(right)) direction = 'down'
      const reference = (scope + ' # ' + right.split(', ')[0]).match(new RegExp(RELATIVE))
      const years = left.replace(new RegExp(RELATIVE,'g'),'').match(new RegExp(YEAR,'g'))
      const suffix = right.match(new RegExp('^[^\\d,;]{0,35}?\\b(?:u|in|za|for) ('+YEAR+')'))
      const year = suffix?.[1] || years?.at(-1) || ''
      if (start && !direction) {
        const first = Number(canonical(start[1]))
        const last = Number(canonical(m[0]))
        direction = last > first ? 'up' : last < first ? 'down' : ''
      }
      if (/(?:^| )(?:s|sa|od|from) $/.test(left) && /^[^\d,;]{0,28}?\s+(?:na|do|to) [+-]?\d/.test(right)) {
        direction = ''
      }
      if (direction === 'up' || direction === 'down') {
        if (/(?:^| )(?:nije|nisu|ne|not|never) (?:[a-zčćžšđ]+ ){0,2}/.test(scope)) direction = 'not-' + direction
        if (!start) {
          if (/(?:^| )(?:na|to) $/.test(scope)) baseline = 'level'
          else if (/(?:^| )(?:za|by) $/.test(scope)) baseline = 'delta'
        }
      }
      out.push([canonical(m[0]), unit, direction, year, baseline + (reference ? '@' + reference[1] : ''),
        unit === 'pct' ? denominator(right) : ''])
    }
  }
  return out
}

/** One observation must carry all required qualifiers together. A match proves nothing by itself. */
export function numericReasons(claim: string, excerpt: string): string[] {
  if (!excerpt.trim()) return []
  const wanted = facts(claim)
  if (!wanted.length) return []
  const observations = facts(excerpt)
  const flags = new Set<string>()
  for (const fact of wanted) {
    let pool = observations.filter(o => o[0] === fact[0] && o[1] === fact[1] && (!fact[5] || fact[5] === o[5]))
    if (!pool.length) {
      flags.add(NUMERIC_REASONS[0])
      continue
    }
    for (const i of [2,3,4]) {
      if (!fact[i]) continue
      const match = pool.filter(o => o[i] === fact[i])
      if (match.length) pool = match
      else flags.add(NUMERIC_REASONS[i-1])
    }
  }
  return NUMERIC_REASONS.filter(reason => flags.has(reason))
}
