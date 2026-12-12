/** Podskup Lektinog katedra-pack profila koji je sadržajno relevantan. Sve je informativno:
 *  Katedra iz toga ne izvodi nikakvu tvrdnju o usklađenosti (ustav §3, §4).
 *  Samo tip: preglednik ga smije uvesti bez da povuče doktrinu (lib/agents/doctrine.ts). */
export interface DoctrineProfileHint {
  label?: string
  status?: string
  citation?: string
  wordMin?: number
  wordMax?: number
  pageMin?: number
  pageMax?: number
  minReferences?: number
  sections?: string[]
  manualChecks?: string[]
  submissionFacts?: string[]
  /** Kratke činjenice profila (npr. "5.000 do 6.000 riječi", "opseg 20 do 30 str."); iz njih se čita opseg kad profil nema polja. */
  facts?: string[]
}
