/**
 * Interpunkcija rečenice iza DOI-ja nije dio DOI-ja, ali zatvorena zagrada koja u njemu ima par jest
 * ("10.4335/15.4.737-761(2017)"): bez nje poveznica u popisu literature ne radi (proba 2026-12-31).
 */
export function trimDoi(raw: string): string {
  let doi = raw
  for (;;) {
    const last = doi.at(-1)
    if (!last || !'.,;)]'.includes(last)) return doi
    const open = last === ')' ? '(' : last === ']' ? '[' : null
    if (open && doi.split(open).length >= doi.split(last).length) return doi
    doi = doi.slice(0, -1)
  }
}
