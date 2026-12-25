// Format slucaja "obranjeni rad": SAMO metapodaci. Nikad tekst rada: izvornik se na pokretanju dostavlja
// iz lokalne mape izvan gita. Uz metapodatke ide popis izuzeca kojim se izvornik izbacuje iz otkrivanja izvora.
import { parseStudentData, type StudentDataV1 } from '../../empirical/data/student-data'
import type { SourceExclusion } from '../../server/sources/exclusion'

export interface ObranjeniCase {
  id: string
  /** Predlozak (TODO) se ne mjeri; runner ga preskace. */
  template?: boolean
  repository: { name: string; url: string; handle?: string; urn?: string }
  faculty: string
  /** Id profila fakulteta (isti kao unitId u evals/cases). */
  profileId: string
  programme: string
  workType: 's' | 'z' | 'd'
  discipline: string
  citationStyle?: string
  title: string
  year: number
  /** Tema i istrazivacko pitanje vlastitim rijecima, kratko, bez prepisa iz rada i bez mentora. */
  topic: string
  researchQuestion: string
  language: 'hr' | 'en'
  wordCount: { min: number; max: number }
  exclusion: { titles: string[]; authors: string[]; identifiers: string[]; repositoryUrls: string[]; doi?: string }
  notes?: string
  /** Odgovor na "Imaš li podatke?" kakav daje student (meta.studentData); bez njega rad kreće kao bez odgovora. */
  studentData?: StudentDataV1
  /** Automatski odabran slucaj: tema i pitanje su izvedeni iz naslova, covjek ih treba prepisati vlastitim rijecima. */
  needsReview?: boolean
}

export const MAX_FIELD_CHARS = 400

export interface CaseValidation { ok: boolean; errors: string[]; value: ObranjeniCase | null }

const isStr = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0
const strList = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string')

export function validateObranjeniCase(raw: unknown): CaseValidation {
  const errors: string[] = []
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>
  for (const key of ['id', 'faculty', 'profileId', 'programme', 'discipline', 'title', 'topic', 'researchQuestion']) if (!isStr(o[key])) errors.push(`${key}: obavezno polje.`)
  if (!['s', 'z', 'd'].includes(o.workType)) errors.push('workType: mora biti "s" (seminarski), "z" (zavrsni) ili "d" (diplomski).')
  if (o.language !== 'hr' && o.language !== 'en') errors.push('language: mora biti "hr" ili "en".')
  if (!Number.isInteger(o.year) || o.year < 1990 || o.year > 2100) errors.push('year: nevaljana godina.')
  const wc = o.wordCount
  if (!wc || !Number.isFinite(wc.min) || !Number.isFinite(wc.max) || wc.min <= 0 || wc.min > wc.max) errors.push('wordCount: treba { min, max } s 0 < min <= max.')
  if (o.studentData !== undefined && !parseStudentData(o.studentData)) errors.push('studentData: zapis nije valjan (parseStudentData).')
  const repo = o.repository
  if (!repo || !isStr(repo.name) || !isStr(repo.url)) errors.push('repository: treba { name, url }.')
  const ex = o.exclusion
  if (!ex || !strList(ex.titles) || !strList(ex.authors) || !strList(ex.identifiers) || !strList(ex.repositoryUrls)) errors.push('exclusion: treba titles, authors, identifiers i repositoryUrls (nizovi).')
  else {
    if (!ex.titles.length || !ex.authors.length) errors.push('exclusion: najmanje jedan naslov i jedan autor.')
    if (!ex.identifiers.length && !ex.repositoryUrls.length) errors.push('exclusion: najmanje jedan identifikator (DOI, handle, URN) ili poveznica repozitorija.')
  }
  const walk = (value: unknown, path: string) => {
    if (typeof value === 'string' && value.length > MAX_FIELD_CHARS) errors.push(`${path}: predugo polje (${value.length} znakova); slucaj smije sadrzavati samo metapodatke, ne tekst rada.`)
    else if (Array.isArray(value)) value.forEach((v, i) => walk(v, `${path}[${i}]`))
    else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) walk(v, path ? `${path}.${k}` : k)
  }
  // Zbirne rezultate već je provjerio parseStudentData, s vlastitim granicama duljine.
  walk({ ...o, studentData: undefined }, '')
  return errors.length ? { ok: false, errors, value: null } : { ok: true, errors, value: o as ObranjeniCase }
}

/** Popis izuzeca za otkrivanje izvora i provjeru gotovog rukopisa. Naslov slucaja je uvijek na popisu. */
export function exclusionOf(testCase: ObranjeniCase): SourceExclusion {
  const ex = testCase.exclusion
  const identifiers = [...ex.identifiers, testCase.repository.handle, testCase.repository.urn, ex.doi].filter((v): v is string => Boolean(v))
  return {
    titles: [...new Set([testCase.title, ...ex.titles])],
    authors: ex.authors,
    identifiers: [...new Set(identifiers)],
    repositoryUrls: [...new Set([testCase.repository.url, ...ex.repositoryUrls])],
  }
}
