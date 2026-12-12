// Tekstualni oblik kodne knjige za upute modelu (koderi, arbitar, revizija knjige). Deterministički: ista knjiga, isti
// tekst (stabilan prefiks za prompt cache).
import type { Codebook } from '../../../empirical/coding/codebook'

export function codebookBlock(codebook: Codebook): string {
  const lines: string[] = [`Dizajn: ${codebook.design}`, `Jedinica analize: ${codebook.unitDefinition}`, '']
  for (const variable of codebook.variables) {
    lines.push(`VARIJABLA ${variable.id} (${variable.label}; razina ${variable.level})`)
    lines.push(`Definicija: ${variable.definition}`)
    lines.push('Pravila odlučivanja:')
    variable.decisionRules.forEach((rule, index) => lines.push(`  ${index + 1}) ${rule}`))
    lines.push(`Primjer: ${variable.example}`)
    lines.push(`Protuprimjer: ${variable.counterExample}`)
    lines.push('Vrijednosti (kod: značenje):')
    for (const value of variable.values) lines.push(`  ${value.code}: ${value.label}`)
    lines.push('')
  }
  return lines.join('\n').trimEnd()
}
