// Deterministicka procjena troska jednog rada po vrsti rada, ulozi i modelu. Koristi je
// scripts/cost-per-paper.mjs i docs/product/MODELI_I_TROSAK.md. Bez '@/' uvoza.
//
// Pretpostavke (namjerno eksplicitne, mijenjaju se ovdje):
// - hrvatski tekst ~1,6 tokena po rijeci (benchmark nacrta mjeri oko 2,1, lib/server/writing-engine/output-cap.ts:
//   konzervativna varijanta, conservativeAssumptions, računa 2,2 za sav tekst, i kontekst i izlaz);
// - opseg tijela rada po vrsti rada i broj poglavlja (PAPER_TYPES); kad paper-spec
//   (lib/server/writing-engine/paper-spec) stigne na master, uskladiti brojeve s njim;
// - ulaz jednog zadatka ograničen je granicom /api/chat (AI_COST_LIMITS.maxInputChars: 60.000 znakova ~ 15.000
//   tokena konteksta od odluke vlasnika 2026-12-12; prije 20.000 ~ 5.000) i nacrt je puni do granice;
// - nacrt ide po potpoglavlju (oko SUBCHAPTER_WORDS riječi), svaki poziv s punim kontekstom;
// - građa izvora uz tekst poglavlja (provjera citata, revizija) raste razmjerno granici (1.000 -> 3.000 tokena);
// - LEGACY_20K_ASSUMPTIONS su iste pretpostavke uz staru granicu, za usporedbu prije i poslije;
// - bez cache popusta (konzervativno); 1 krug revizije = jedan `improve` po poglavlju.
import { AI_COST_LIMITS, chargeUnitsForUsage, legacyChargeUnits } from '../../ai/cost-policy'
import { REPAIR_LIMITS } from '../../manuscript/source-repair/types'
import { costUsd, getModelSpec, listModels } from './model-registry'
import { ROLE_DEFAULT_CHAINS, type ModelRole } from './model-router'
import { estimateWebSearchCharge, webSearchCharge, webSearchFeeUnits, WEB_SEARCH_FEE_USD, WEB_SEARCH_MAX_OUTPUT_TOKENS, WEB_SEARCH_MAX_USES, webSearchReservationUsage } from '../sources/web-search'

export const TOKENS_PER_WORD = 1.6
/** Konzervativna pretpostavka ugovora Passa (docs/architecture/KATEDRA_BILLING_RPC_CONTRACT.md, v3). */
export const CONSERVATIVE_TOKENS_PER_WORD = 2.2
/**
 * Opseg jednog potpoglavlja: autopilot piše poglavlje po potpoglavljima (pisanje.md §1.2, draftParts u
 * lib/agents/autopilot-checks.ts), svako u zasebnom pozivu s punim kontekstom. 600 je primjer iz sheme plana.
 */
export const SUBCHAPTER_WORDS = 600

/** Pretpostavke jednog izračuna; mijenjaju se zajedno, da se stara i nova granica ulaza mogu usporediti. */
export interface CostAssumptions {
  /** Hrvatski tekst, tokena po riječi. */
  tokensPerWord: number
  /** System granica + doktrina/brief zadatka, po pozivu. */
  promptOverheadTokens: number
  /** Kontekst (plan, odlomci izvora, prethodno poglavlje) do granice ulaza /api/chat (~4 znaka po tokenu). */
  contextCapTokens: number
  /** Građa izvora uz tekst poglavlja u provjeri citata i reviziji. */
  sourceContextTokens: number
}

/** Pretpostavke uz granicu ulaza iz AI_COST_LIMITS (60.000 znakova od odluke vlasnika 2026-12-12). */
export const CURRENT_ASSUMPTIONS: Readonly<CostAssumptions> = {
  tokensPerWord: TOKENS_PER_WORD,
  // Puna doktrina kohezije (writing-doctrine.ts) dodaje oko 350 tokena briefa.
  promptOverheadTokens: 2_250,
  contextCapTokens: Math.ceil(AI_COST_LIMITS.maxInputChars / 4),
  // Razmjerno granici: 1.000 tokena uz 20.000 znakova.
  sourceContextTokens: Math.ceil(AI_COST_LIMITS.maxInputChars / 20),
}

/** Pretpostavke prije 2026-12-12 (granica 20.000 znakova, sažeta doktrina); samo za usporedbu prije i poslije. */
export const LEGACY_20K_ASSUMPTIONS: Readonly<CostAssumptions> = {
  tokensPerWord: TOKENS_PER_WORD,
  promptOverheadTokens: 1_900,
  contextCapTokens: 5_000,
  sourceContextTokens: 1_000,
}

/** Kontekst po pozivu uz trenutnu granicu (zadržano zbog skripte i dokumentacije). */
export const CONTEXT_CAP_TOKENS = CURRENT_ASSUMPTIONS.contextCapTokens

/**
 * Predloženi proračuni Passa u internim jedinicama (Lekta 0219, public.katedra_pass_budgets; vlasnik ih mijenja u bazi).
 * Ovdje samo za provjeru koliko radova jedan Pass pokriva; izvor istine je baza.
 */
export const PASS_BUDGET_UNITS = { seminar: 1_000_000, zavrsni: 1_500_000, diplomski: 2_000_000 } as const

export const PAPER_TYPES = {
  seminar: { label: 'Seminarski rad', bodyWords: 5_000, chapters: 4 },
  zavrsni: { label: 'Završni rad', bodyWords: 9_000, chapters: 5 },
  diplomski: { label: 'Diplomski rad', bodyWords: 12_500, chapters: 6 },
} as const

export type PaperType = keyof typeof PAPER_TYPES

export interface EstimatedCall {
  task: string
  role: ModelRole
  calls: number
  inputTokens: number
  outputTokens: number
}

/**
 * Probir izvora modelom (korak izvora u autopilotu, uloga checks): jedan prijedlog pojmova i jedan probir po radu.
 * Probir salje najvise WRITING_TASK_LIMITS.screenCandidates (40: odabir registra 25 i pricuva) kandidata s naslovom
 * (do 300 znakova), sazetkom (do 500) i sazetim autorima, izdanjem, vrstom, DOI-jem i jezikom (tipicno oko 35 tokena, do 100 + 80 znakova), oko 255 tokena po kandidatu uz id i JSON; ocekivani izlaz oko 90 tokena po kandidatu (granica i rezervacija vise, po duljini id-a)
 * (screenMaxOutputTokens). Ponovni pokusaj koraka placa probir ponovno; prijedlog pojmova je u predmemoriji kartice.
 */
export const SOURCE_SCREEN_CANDIDATES = 40
export const SOURCE_SCREEN_TOKENS_PER_CANDIDATE = 255
export const SOURCE_SCREEN_OUTPUT_PER_CANDIDATE = 90

/**
 * Popravak izvora nakon provjere citata (lib/manuscript/source-repair): po poglavlju jedan izbor odlomka i jedna ponovljena
 * provjera izmijenjenih odlomaka, a po radu do dvije ciljane pretrage (probir 12 kandidata i još jedan izbor odlomka).
 * Veličine su iz mjerenja uputa nad četiri rada testa engina (2026-12-22, bez poziva modela): 77.000 do 173.000 znakova
 * po radu. Broj pretraga i izlaz su PRETPOSTAVKA dok se ne izmjere na živom pozivu. Tvrda granica je REPAIR_LIMITS.
 */
export const SOURCE_REPAIR_TYPICAL = { proposeInput: 4_000, proposeOutput: 700, recheckInput: 4_500, recheckOutput: 400, searches: 2, candidates: 12 } as const

function sourceRepairCalls(chapters: number, overhead: number): EstimatedCall[] {
  const r = SOURCE_REPAIR_TYPICAL
  return [
    { task: 'popravak izvora (source_repair)', role: 'checks', calls: chapters + r.searches, inputTokens: overhead + r.proposeInput, outputTokens: r.proposeOutput },
    { task: 'ponovna provjera citata', role: 'checks', calls: chapters, inputTokens: overhead + r.recheckInput, outputTokens: r.recheckOutput },
    { task: 'probir ciljane pretrage', role: 'checks', calls: r.searches, inputTokens: overhead + r.candidates * SOURCE_SCREEN_TOKENS_PER_CANDIDATE, outputTokens: r.candidates * SOURCE_SCREEN_OUTPUT_PER_CANDIDATE },
  ]
}

/** Trošak popravka izvora po radu (USD): očekivani, i najgori uz svih REPAIR_LIMITS.callsPerWork poziva do granice ulaza. */
export function sourceRepairUsd(type: PaperType, at: Date): { calls: number; typical: number; worst: number } {
  const model = ROLE_DEFAULT_CHAINS.checks[0]
  const calls = sourceRepairCalls(PAPER_TYPES[type].chapters, CURRENT_ASSUMPTIONS.promptOverheadTokens)
  return {
    calls: calls.reduce((sum, call) => sum + call.calls, 0),
    typical: calls.reduce((sum, call) => sum + call.calls * usd(model, call.inputTokens, call.outputTokens, at), 0),
    worst: REPAIR_LIMITS.callsPerWork * usd(model, Math.ceil(AI_COST_LIMITS.maxInputChars / 3), 300 + REPAIR_LIMITS.itemsPerCall * 450, at),
  }
}

/** Pozivi potrebni za jedan rad (po vrsti zadatka). */
export function paperCalls(type: PaperType, assumptions: Readonly<CostAssumptions> = CURRENT_ASSUMPTIONS): EstimatedCall[] {
  const { tokensPerWord, promptOverheadTokens, contextCapTokens, sourceContextTokens } = assumptions
  const spec = PAPER_TYPES[type]
  const chapterWords = spec.bodyWords / spec.chapters
  const chapterTokens = Math.round(chapterWords * tokensPerWord)
  const bodyTokens = Math.round(spec.bodyWords * tokensPerWord)
  const context = Math.min(contextCapTokens, bodyTokens)
  const n = spec.chapters
  const parts = Math.max(1, Math.round(chapterWords / SUBCHAPTER_WORDS))
  const io = (input: number, output: number) => ({ inputTokens: promptOverheadTokens + input, outputTokens: output })
  return [
    { task: 'source_concepts (pojmovi teme)', role: 'checks', calls: 1, ...io(400, 300) },
    { task: 'source_screen (probir izvora)', role: 'checks', calls: 1, ...io(SOURCE_SCREEN_CANDIDATES * SOURCE_SCREEN_TOKENS_PER_CANDIDATE, SOURCE_SCREEN_CANDIDATES * SOURCE_SCREEN_OUTPUT_PER_CANDIDATE) },
    { task: 'plan', role: 'writing', calls: 1, ...io(2_000, 1_500) },
    { task: 'chapter_draft (po potpoglavlju)', role: 'writing', calls: n * parts, ...io(contextCapTokens, Math.round(chapterTokens / parts)) },
    { task: 'citation_check', role: 'checks', calls: n, ...io(Math.min(contextCapTokens, chapterTokens + sourceContextTokens), 800) },
    { task: 'citation_check (drugi pogled na tvrdnje bez izvora)', role: 'checks', calls: n, ...io(2_500, 600) },
    ...sourceRepairCalls(n, promptOverheadTokens),
    { task: 'improve (1 krug revizije)', role: 'writing', calls: n, ...io(Math.min(contextCapTokens, chapterTokens + sourceContextTokens), chapterTokens) },
    { task: 'summary', role: 'writing', calls: 1, ...io(context, 400) },
    { task: 'summary_en', role: 'writing', calls: 1, ...io(600, 400) },
    { task: 'ai_statement', role: 'writing', calls: 1, ...io(1_500, 300) },
    { task: 'final_review', role: 'final_review', calls: 1, ...io(context, 2_000) },
  ]
}

const usd = (model: string, inputTokens: number, outputTokens: number, at: Date) => {
  const spec = getModelSpec(model)
  if (!spec) throw new Error(`Nepoznat model u procjeni: ${model}`)
  return costUsd(spec, { inputTokens, outputTokens }, at)
}

export interface PaperEstimate {
  type: PaperType
  label: string
  at: string
  /** Trosak po ulozi sa zadanim modelom uloge. */
  byRole: Array<{ role: ModelRole; model: string; inputTokens: number; outputTokens: number; usd: number }>
  routedUsd: number
  /** Interne jedinice koje bi rad potrosio uz danasnju naplatu (ulaz + 5 x izlaz). */
  legacyUnits: number
  /** Interne jedinice uz novu naplatu (min(danasnja, cijena modela)) sa zadanim modelima. */
  routedUnits: number
  /** Stvarni USD trosak po 1M naplacenih jedinica; kalibracija paketa pretpostavlja 3,00. */
  usdPerMillionUnits: number
  /** Trosak kad bi svaki poziv isao na isti model (usporedba). */
  allOnModel: Array<{ model: string; usd: number }>
}

/** Trosak probira izvora po radu sa zadanim modelom uloge checks (izdvojeno za cost-per-paper.mjs i dokumentaciju). */
export function sourceScreenUsd(at: Date, assumptions: Readonly<CostAssumptions> = CURRENT_ASSUMPTIONS): { model: string; usd: number; byTask: Record<string, number> } {
  const model = ROLE_DEFAULT_CHAINS.checks[0]
  const calls = paperCalls('diplomski', assumptions).filter((call) => call.task.startsWith('source_'))
  const byTask = Object.fromEntries(calls.map((call) => [call.task, call.calls * usd(model, call.inputTokens, call.outputTokens, at)]))
  return { model, usd: Object.values(byTask).reduce((sum, value) => sum + value, 0), byTask }
}

/**
 * Ocekivani prolaz web pretrage modelom (source_web_search, jedan po koraku izvora). PRETPOSTAVKA dok se ne izmjeri na
 * zivom pozivu: model iskoristi 4 od 5 pretraga, rezultati i ponovno citanje konteksta kroz korake daju oko 60.000
 * ulaznih tokena ukupno, izlaz (medutekst, upiti, JSON do 12 kandidata) oko 1.500 tokena. Uputa (tema, pitanje,
 * pojmovi) je oko 6.000 znakova uz system granicu.
 */
export const WEB_SEARCH_TYPICAL = { searches: 4, inputTokens: 60_000, outputTokens: 1_500, promptChars: 6_000 } as const

export interface WebSearchRunCost {
  model: string
  /** Ocekivani prolaz: tokeni, naknada i ukupno (USD), naplacene jedinice. */
  typical: { tokensUsd: number; feeUsd: number; usd: number; units: number }
  /** Najgori slucaj = rezervacija (svih 5 pretraga, puni izlaz, rezultati po pretpostavci WEB_SEARCH_RESULT_TOKENS). */
  worst: { inputTokens: number; usd: number; units: number }
}

/** Trosak jednog prolaza web pretrage sa zadanim modelom uloge checks (cost-per-paper.mjs, MODELI_I_TROSAK.md). */
export function webSearchRunCost(at: Date): WebSearchRunCost {
  const model = ROLE_DEFAULT_CHAINS.checks[0]
  const t = WEB_SEARCH_TYPICAL
  const tokensUsd = usd(model, t.inputTokens, t.outputTokens, at)
  const feeUsd = t.searches * WEB_SEARCH_FEE_USD
  const reserved = estimateWebSearchCharge({ inputChars: t.promptChars, model, maxOutputTokens: WEB_SEARCH_MAX_OUTPUT_TOKENS, at })
  const worstUsage = webSearchReservationUsage(t.promptChars, WEB_SEARCH_MAX_OUTPUT_TOKENS)
  return {
    model,
    typical: { tokensUsd, feeUsd, usd: tokensUsd + feeUsd, units: webSearchCharge({ model, usage: { inputTokens: t.inputTokens, outputTokens: t.outputTokens }, searches: t.searches, reserved, at }).charged },
    worst: { inputTokens: worstUsage.inputTokens, usd: usd(model, worstUsage.inputTokens, worstUsage.outputTokens, at) + WEB_SEARCH_MAX_USES * WEB_SEARCH_FEE_USD, units: reserved },
  }
}
export { webSearchFeeUnits }

export function estimatePaper(type: PaperType, at: Date, assumptions: Readonly<CostAssumptions> = CURRENT_ASSUMPTIONS): PaperEstimate {
  const calls = paperCalls(type, assumptions)
  const roles: ModelRole[] = ['writing', 'checks', 'final_review']
  const byRole = roles.map((role) => {
    const model = ROLE_DEFAULT_CHAINS[role][0]
    const selected = calls.filter((call) => call.role === role)
    const inputTokens = selected.reduce((sum, call) => sum + call.calls * call.inputTokens, 0)
    const outputTokens = selected.reduce((sum, call) => sum + call.calls * call.outputTokens, 0)
    const cost = selected.reduce((sum, call) => sum + call.calls * usd(model, call.inputTokens, call.outputTokens, at), 0)
    return { role, model, inputTokens, outputTokens, usd: cost }
  })
  const allOnModel = listModels().map((spec) => ({
    model: spec.id,
    usd: calls.reduce((sum, call) => sum + call.calls * usd(spec.id, call.inputTokens, call.outputTokens, at), 0),
  }))
  const routedUsd = byRole.reduce((sum, row) => sum + row.usd, 0)
  const legacyUnits = calls.reduce((sum, call) => sum + call.calls * legacyChargeUnits(call), 0)
  const routedUnits = calls.reduce((sum, call) => sum + call.calls * chargeUnitsForUsage(ROLE_DEFAULT_CHAINS[call.role][0], call, at), 0)
  return {
    type,
    label: PAPER_TYPES[type].label,
    at: at.toISOString().slice(0, 10),
    byRole,
    routedUsd,
    legacyUnits,
    routedUnits,
    usdPerMillionUnits: routedUnits > 0 ? (routedUsd / routedUnits) * 1_000_000 : 0,
    allOnModel,
  }
}

export function estimateAllPapers(at: Date, assumptions: Readonly<CostAssumptions> = CURRENT_ASSUMPTIONS): PaperEstimate[] {
  return (Object.keys(PAPER_TYPES) as PaperType[]).map((type) => estimatePaper(type, at, assumptions))
}

export interface PassCoverage {
  type: PaperType
  budgetUnits: number
  /** Naplaćene jedinice jednog rada (nova naplata, zadani modeli), uz zadanu i uz konzervativnu pretpostavku. */
  unitsPerPaper: number
  unitsPerPaperConservative: number
  /** Koliko cijelih radova Pass pokriva (bez ponovnih pokušaja i dodatnih krugova revizije). */
  papers: number
  papersConservative: number
}

/**
 * Iste pretpostavke uz konzervativnu tokenizaciju hrvatskog (2,2 tokena po riječi umjesto 1,6). Skuplja tokenizacija
 * vrijedi za sav hrvatski tekst, ne samo za izlaz: kontekst do granice (znakovi), režija upute i građa izvora rastu u
 * istom omjeru (60.000 znakova je tada oko 20.600 tokena, tj. oko 2,9 znaka po tokenu, blizu RESERVATION_CHARS_PER_TOKEN).
 */
export function conservativeAssumptions(assumptions: Readonly<CostAssumptions> = CURRENT_ASSUMPTIONS): CostAssumptions {
  const scale = CONSERVATIVE_TOKENS_PER_WORD / assumptions.tokensPerWord
  return {
    tokensPerWord: CONSERVATIVE_TOKENS_PER_WORD,
    promptOverheadTokens: Math.round(assumptions.promptOverheadTokens * scale),
    contextCapTokens: Math.round(assumptions.contextCapTokens * scale),
    sourceContextTokens: Math.round(assumptions.sourceContextTokens * scale),
  }
}

/** Pokriće proračuna Passa: koliko radova stane u PASS_BUDGET_UNITS, uz 1,6 i uz 2,2 tokena po riječi (conservativeAssumptions). */
export function passCoverage(at: Date, assumptions: Readonly<CostAssumptions> = CURRENT_ASSUMPTIONS): PassCoverage[] {
  return (Object.keys(PAPER_TYPES) as PaperType[]).map((type) => {
    const unitsPerPaper = estimatePaper(type, at, assumptions).routedUnits
    const unitsPerPaperConservative = estimatePaper(type, at, conservativeAssumptions(assumptions)).routedUnits
    const budgetUnits = PASS_BUDGET_UNITS[type]
    return { type, budgetUnits, unitsPerPaper, unitsPerPaperConservative, papers: budgetUnits / unitsPerPaper, papersConservative: budgetUnits / unitsPerPaperConservative }
  })
}
