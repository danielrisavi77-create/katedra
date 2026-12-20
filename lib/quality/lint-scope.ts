// Što hrvatski lektor smije provjeravati: ne sažetak na stranom jeziku (francuska tipografija traži razmak ispred ":" i ";"),
// ne engleski Summary i ne Literaturu (popis izvora nosi doslovne naslove izvora, pa pravila koja mijenjaju riječi
// ("sa odrednicom") u njima daju lažne nalaze). Čista funkcija nad naslovom dijela.
import { sectionRole } from '../academic/section-roles'

/** Dio rada ne ide kroz lintCroatian: sažetak na stranom jeziku, Summary i Literatura. */
export function lintExemptSection(title: string, kind?: Parameters<typeof sectionRole>[1]): boolean {
  const role = sectionRole(title, kind)
  return role === 'summary' || role === 'sazetak_strani' || role === 'literatura'
}

/** Tekst dijelova koje lektor smije provjeravati (razdvojeni kao u `text` rada: dva prijeloma retka). */
export function lintableText(sections: ReadonlyArray<{ title: string; text: string; kind?: Parameters<typeof sectionRole>[1] }>): string {
  return sections.filter((s) => !lintExemptSection(s.title, s.kind)).map((s) => s.text).join('\n\n')
}
