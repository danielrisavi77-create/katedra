// Unutarnji putovi (npr. "references/rasprava.md" iz registra razine) opisuju izvor pravila za razvoj, ne uputu modelu:
// u promptu su šum koji model može prepisati u tekst rada. Skida se zagrada s putem do .md datoteke.
const INTERNAL_PATH = /\s*\((?:[\w.-]+\/)+[\w.-]+\.md\)/g

export function stripInternalRefs(text: string): string {
  return text.replace(INTERNAL_PATH, '')
}
