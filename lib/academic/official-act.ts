/** A trusted export of the publication metadata. An ELI identifies an act, not a consolidated version. */
export interface GazetteRecord {
  title: string
  authority: string
  eli: string
  checkedAt: string
}

const normalize = (s: string) => s.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

export function checkOfficialAct(citation: { title?: string; authors?: string; year?: string }, url: string, record?: GazetteRecord) {
  const match = /^https:\/\/narodne-novine\.nn\.hr\/clanci\/sluzbeni\/(\d{4})_\d{2}_(\d+)_(\d+)\.html$/.exec(url)
  if (!match || !record || !Number.isFinite(Date.parse(record.checkedAt))) return
  const [, year, issue, number] = match
  const eli = 'https://narodne-novine.nn.hr/eli/sluzbeni/' + [year, issue, number].join('/')
  const title = citation.title?.trim() || ''
  const suffix = /,?\s+NN\s+(\d+)\/(\d{4}|\d{2})\.?$/i.exec(title)
  const issueMatch = !suffix || (suffix[1] === issue && year.endsWith(suffix[2]))
  const titleMatch = !!record.title && normalize(title.slice(0, suffix?.index)) === normalize(record.title)
  const authorMatch = !!record.authority && normalize(citation.authors || '') === normalize(record.authority)
  const yearMatch = citation.year === year
  const status = record.eli !== eli || !issueMatch ? 'blocked'
    : titleMatch && authorMatch && yearMatch ? 'verified' : 'needs_review'
  return { method: 'narodne-novine', evidenceUrl: url, checkedAt: record.checkedAt,
    status, titleMatch, authorMatch, yearMatch, issueMatch, eliMatch: record.eli === eli }
}
