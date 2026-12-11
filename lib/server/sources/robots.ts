// Minimalni robots.txt: grupa za "katedra" ako postoji, inace "*"; najdulje podudaranje pobjeduje, Allow pri izjednacenju.
export function robotsAllows(robotsTxt: string, path: string, agent = 'katedra'): boolean {
  interface Group { agents: string[]; rules: Array<{ allow: boolean; pattern: string }> }
  const groups: Group[] = []
  let current: Group | null = null
  let lastWasAgent = false
  for (const rawLine of robotsTxt.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*/, '').trim()
    const m = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(line)
    if (!m) continue
    const field = m[1].toLowerCase()
    const value = m[2].trim()
    if (field === 'user-agent') {
      if (!current || !lastWasAgent) { current = { agents: [], rules: [] }; groups.push(current) }
      current.agents.push(value.toLowerCase())
      lastWasAgent = true
    } else if ((field === 'allow' || field === 'disallow') && current) {
      lastWasAgent = false
      if (value) current.rules.push({ allow: field === 'allow', pattern: value })
    } else lastWasAgent = false
  }
  const specific = groups.filter((g) => g.agents.some((a) => a !== '*' && agent.toLowerCase().includes(a)))
  const chosen = specific.length ? specific : groups.filter((g) => g.agents.includes('*'))
  let best: { allow: boolean; len: number } | null = null
  for (const group of chosen) {
    for (const rule of group.rules) {
      if (!patternMatches(rule.pattern, path)) continue
      const len = rule.pattern.length
      if (!best || len > best.len || (len === best.len && rule.allow)) best = { allow: rule.allow, len }
    }
  }
  return best ? best.allow : true
}

function patternMatches(pattern: string, path: string): boolean {
  const anchored = pattern.endsWith('$')
  const body = anchored ? pattern.slice(0, -1) : pattern
  const re = new RegExp(`^${body.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}${anchored ? '$' : ''}`)
  return re.test(path)
}
