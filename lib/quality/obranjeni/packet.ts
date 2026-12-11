// Slijepi paket za mentore: anonimni parovi A/B (nasumican raspored), kljuc odvojen, jednostavan list za ocjenjivanje.
export interface PacketInput { caseId: string; katedra: string; original: string }
export interface PacketPair { pairId: string; A: string; B: string }
export interface PacketKey { [pairId: string]: { caseId: string; A: 'katedra' | 'original'; B: 'katedra' | 'original' } }

function rng(seed: string): () => number {
  let h = 1779033703 ^ seed.length
  for (let i = 0; i < seed.length; i++) { h = Math.imul(h ^ seed.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19) }
  let a = h >>> 0
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
}

export const GRADING_CRITERIA = [
  'Jasnoća teze i istraživačkog pitanja',
  'Kvaliteta argumentacije i strukture',
  'Korištenje i navođenje izvora',
  'Jezik i stil',
  'Cjelokupni dojam: koji je rad bolji?',
] as const

export function buildBlindPacket(items: readonly PacketInput[], seed: string): { pairs: PacketPair[]; key: PacketKey; gradingSheet: string; gradingCsv: string } {
  const rand = rng(seed)
  const order = items.map((_, i) => i)
  for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [order[i], order[j]] = [order[j], order[i]] }
  const pairs: PacketPair[] = []
  const key: PacketKey = {}
  order.forEach((idx, n) => {
    const item = items[idx]
    const pairId = `P${String(n + 1).padStart(2, '0')}`
    const katedraIsA = rand() < 0.5
    pairs.push({ pairId, A: katedraIsA ? item.katedra : item.original, B: katedraIsA ? item.original : item.katedra })
    key[pairId] = { caseId: item.caseId, A: katedraIsA ? 'katedra' : 'original', B: katedraIsA ? 'original' : 'katedra' }
  })
  const rows = pairs.flatMap((p) => GRADING_CRITERIA.map((c) => ({ pair: p.pairId, criterion: c })))
  const gradingSheet = [
    '# List za ocjenjivanje (slijepo)',
    '',
    'Za svaki par pročitajte radove A i B. Ne znate tko je napisao koji. Za svaki kriterij upišite A, B ili jednako, uz kratku napomenu.',
    'Dodatno: bi li rad A i rad B prošli kao obranjen rad na vašem studiju (da / ne)?',
    '',
    ...pairs.flatMap((p) => [`## Par ${p.pairId}`, '', '| Kriterij | A, B ili jednako | Napomena |', '|---|---|---|', ...GRADING_CRITERIA.map((c) => `| ${c} | | |`), '', 'Rad A bi prošao: da / ne. Rad B bi prošao: da / ne.', '']),
  ].join('\n')
  const gradingCsv = ['par,kriterij,odabir,napomena', ...rows.map((r) => `${r.pair},"${r.criterion}",,`)].join('\n') + '\n'
  return { pairs, key, gradingSheet, gradingCsv }
}
