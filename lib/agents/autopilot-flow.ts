// Je li agent run autopilot na serveru (val 8). Ruta za zamjenu konteksta mora to znati i kad
// zamrznuti kontekst nije citljiv (istekao TTL, kvar Storagea): zamjena bi autopilot pretvorila u
// obican autonomni run, a taj trazi mogucnost Passa `autonomous_run` koju autopilot (trazi samo
// `full_generation`) nije provjerio. Zato nepoznato nikad nije "obican run".
import { SERVER_AUTOPILOT_PROVIDER } from '../manuscript/server-autopilot'

export type AgentRunFlow = 'autopilot' | 'regular' | 'unknown'

/** Provider koji worker biljezi kad korak padne prije izvrsitelja; ne govori nista o vrsti runa. */
const UNDETERMINED_PROVIDERS = new Set(['', 'unknown'])

/**
 * Prvo zamrznuti kontekst (spec autopilota), zatim trajni trag u koraku `intake`: autopilot ga
 * izvodi bez modela s providerom `katedra-autopilot`, obican run s pravim providerom. Kad ni jedno
 * ne odlucuje, ishod je `unknown` i pozivatelj ga tretira kao zatvoreno.
 */
export async function classifyAgentRunFlow(input: {
  /** Vraca `autopilot` polje zamrznutog konteksta (undefined za obican run); baca kad kontekst nije citljiv. */
  readContextAutopilot: () => Promise<unknown>
  /** Provider zabiljezen na koraku `intake` ili null; baca kad koraci nisu citljivi. */
  readIntakeProvider: () => Promise<string | null>
}): Promise<AgentRunFlow> {
  let context: 'autopilot' | 'regular' | 'unreadable'
  try {
    context = (await input.readContextAutopilot()) !== undefined ? 'autopilot' : 'regular'
  } catch {
    context = 'unreadable'
  }
  if (context === 'autopilot') return 'autopilot'

  let intake: string | null
  try {
    const provider = await input.readIntakeProvider()
    intake = typeof provider === 'string' ? provider.trim() : ''
  } catch {
    intake = null
  }
  if (intake === SERVER_AUTOPILOT_PROVIDER) return 'autopilot'
  if (context === 'regular') return 'regular'
  if (intake !== null && !UNDETERMINED_PROVIDERS.has(intake)) return 'regular'
  return 'unknown'
}
