/** HR/EN warning signals only. Keep aligned with paraphrase_review.py. */
const negativePattern = /(?<![\p{L}\d])(?:ne(?! samo)|nije|nisu|nema\p{L}*|bez|not(?! only)|never|no(?= (?:evidence|effect|difference|change|increase|decrease|association))|without)(?![\p{L}\d])/iu

function anchors(text: string) {
  return (text.toLowerCase().match(/[a-zčćžšđ]{4,}/gu) ?? [])
    .filter(w => !['there', 'that', 'nije', 'nisu', 'nema', 'samo', 'nego', 'koji', 'koja', 'koje', 'kako', 'with'].includes(w))
    .map(w => /^(?:učin|effect)/u.test(w) ? 'effect' : /^(?:razlik|differen)/u.test(w) ? 'difference' : w.slice(0, 5))
}

function sameFocus(negative: string, other: string) {
  const vocabulary = new Set(anchors(other))
  const text = negative.replace(/\s+/gu, ' ')
  for (const match of text.matchAll(new RegExp(negativePattern, 'giu'))) {
    const left = text.slice(0, match.index).trim().split(' ').slice(-2)
    const right = text.slice(match.index + match[0].length).trim().split(' ').slice(0, 3)
    const focus = ['ne', 'bez', 'without', 'not'].includes(match[0].toLowerCase()) ? right.slice(0, 1) : [...left, ...right]
    if (anchors(focus.join(' ')).some(w => vocabulary.has(w))) return true
  }
  return false
}

function signals(value: string) {
  const text = value.replace(/\s+/gu, ' ')
  return {
    cause: /(?<![\p{L}\d])(?:uzrokuje|uzrokuju|izaziva\p{L}*|dovodi do|prouzro\p{L}*|causes?|caused|leads? to|results? in)(?![\p{L}\d])/iu.test(text),
    association: /(?<![\p{L}\d])(?:povezan\p{L}*|korel\p{L}*|associat\p{L}*|correlat\p{L}*)(?![\p{L}\d])/iu.test(text),
    limited: /(?<![\p{L}\d])(?:neki|neke|nekim|pojedin[iaeh]|dio|većina|some|most|subset)(?![\p{L}\d])/iu.test(text),
    universal: /(?<![\p{L}\d])(?:svi|svaki|svaka|svakom|uvijek|all|every|always)(?![\p{L}\d])/iu.test(text),
    qualified: /(?<![\p{L}\d])(?:mog\p{L}*|može|možda|vjerojatno|may|might|could|possibly|suggest\p{L}*)(?![\p{L}\d])/iu.test(text),
    certain: /(?<![\p{L}\d])(?:dokazuje|dokazuju|sigurno|nedvojbeno|nužno|proves?|certainly|definitely|must)(?![\p{L}\d])/iu.test(text),
    negative: negativePattern.test(text),
    up: /(?<![\p{L}\d])(?:raste|rastu|poras\p{L}*|poveć\p{L}*|rast|increas\p{L}*|rose|grew)(?![\p{L}\d])/iu.test(text),
    down: /(?<![\p{L}\d])(?:pada|padaju|smanj\p{L}*|opad\p{L}*|pao|pala|pad|decreas\p{L}*|fell|declin\p{L}*)(?![\p{L}\d])/iu.test(text),
  }
}

export function paraphraseReasons(claim: string, excerpt: string): string[] {
  if (!claim.trim() || !excerpt.trim()) return []
  const a = signals(claim)
  const b = signals(excerpt)
  const flags: string[] = []
  if (a.cause && b.association && !b.cause) flags.push('causal_overreach')
  if (a.universal && b.limited && !b.universal) flags.push('scope_expansion')
  if (a.certain && b.qualified && !a.qualified && !b.certain) flags.push('certainty_shift')
  if (a.negative !== b.negative && (a.negative ? sameFocus(claim, excerpt) : sameFocus(excerpt, claim))) flags.push('polarity_shift')
  if ((a.up && !a.down && b.down && !b.up) || (a.down && !a.up && b.up && !b.down)) flags.push('trend_reversal')
  return flags
}
