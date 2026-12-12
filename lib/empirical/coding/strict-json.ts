// Strogi JSON iz odgovora modela (E5: "izlaz je strogi JSON"). Prihvaća se točno jedan JSON objekt: cijeli odgovor, ili
// jedan ograđeni blok ```json ... ``` bez ičega oko njega. Proza oko JSON-a, više blokova, nevaljan JSON i dvostruki ključ
// (JSON.parse bi tiho uzeo zadnji) se odbijaju; odbijen odgovor nikad se ne "popravlja" pogađanjem.

export type StrictJsonFailure = 'empty' | 'prose_around_json' | 'multiple_fences' | 'invalid_json' | 'duplicate_key' | 'not_object'

export type StrictJsonResult = { ok: true; value: Record<string, unknown> } | { ok: false; reason: StrictJsonFailure }

const FENCE = /^```(?:json|JSON)?[^\S\n]*\n([\s\S]*?)\n[^\S\n]*```$/

/** Ima li JSON tekst objekt s dvostrukim ključem (ključevi se uspoređuju nakon dekodiranja escape nizova). */
export function hasDuplicateKey(json: string): boolean {
  const stack: Array<{ keys: Set<string>; expectKey: boolean } | null> = []
  for (let i = 0; i < json.length; i++) {
    const ch = json[i]
    if (ch === '{') stack.push({ keys: new Set(), expectKey: true })
    else if (ch === '[') stack.push(null)
    else if (ch === '}' || ch === ']') stack.pop()
    else if (ch === ',') { const top = stack[stack.length - 1]; if (top) top.expectKey = true }
    else if (ch === ':') { const top = stack[stack.length - 1]; if (top) top.expectKey = false }
    else if (ch === '"') {
      let j = i + 1
      while (j < json.length && json[j] !== '"') j += json[j] === '\\' ? 2 : 1
      const top = stack[stack.length - 1]
      if (top && top.expectKey) {
        const key = JSON.parse(json.slice(i, j + 1)) as string
        if (top.keys.has(key)) return true
        top.keys.add(key)
      }
      i = j
    }
  }
  return false
}

export function parseStrictJson(text: unknown): StrictJsonResult {
  if (typeof text !== 'string') return { ok: false, reason: 'empty' }
  const trimmed = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n').trim()
  if (!trimmed) return { ok: false, reason: 'empty' }
  let body = trimmed
  if (trimmed.startsWith('```')) {
    const match = FENCE.exec(trimmed)
    if (!match) return { ok: false, reason: (trimmed.match(/```/g) ?? []).length > 2 ? 'multiple_fences' : 'prose_around_json' }
    if (match[1].includes('```')) return { ok: false, reason: 'multiple_fences' }
    body = match[1].trim()
  } else if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) {
    try { JSON.parse(trimmed); return { ok: false, reason: 'not_object' } } catch { /* nije JSON */ }
    return { ok: false, reason: trimmed.includes('```') || trimmed.includes('{') ? 'prose_around_json' : 'invalid_json' }
  }
  let value: unknown
  try { value = JSON.parse(body) } catch { return { ok: false, reason: 'invalid_json' } }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ok: false, reason: 'not_object' }
  if (hasDuplicateKey(body)) return { ok: false, reason: 'duplicate_key' }
  return { ok: true, value: value as Record<string, unknown> }
}

/** Točno ovi ključevi, nijedan više ni manje. */
export function hasExactKeys(record: Record<string, unknown>, keys: readonly string[]): boolean {
  const own = Object.keys(record)
  return own.length === keys.length && keys.every((key) => Object.prototype.hasOwnProperty.call(record, key))
}
