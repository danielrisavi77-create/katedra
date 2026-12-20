// Jezik studija iz profila/programa (deterministicki, bez modela): za studij stranog jezika ili filologije pretraga i
// probir moraju prihvatiti i taj jezik, inace tema o npr. francuskom tisku dobiva samo hrvatske i engleske izvore.
// Upiti na stranom jeziku dolaze iz rjecnika strucnih pojmova (hrvatski korijen -> pojam na jeziku), ne iz nagadanja.
import { foldDiacritics } from '../../evidence/text'

export interface StudyLanguage {
  /** ISO 639-1 kod kakav registri vracaju u polju jezika. */
  code: string
  /** Pridjev u muskom rodu za kriterij ukljucivanja ("francuski jezik"). */
  adjective: string
}

const LANGUAGES: Array<StudyLanguage & { detect: RegExp }> = [
  { code: 'fr', adjective: 'francuski', detect: /(?:^|[^a-z])(?:francusk|frankofon|romanistik)/ },
  { code: 'de', adjective: 'njemački', detect: /(?:^|[^a-z])(?:njemack|germanist)/ },
  { code: 'it', adjective: 'talijanski', detect: /(?:^|[^a-z])(?:talijan|italijan|italianist)/ },
  { code: 'es', adjective: 'španjolski', detect: /(?:^|[^a-z])(?:spanjols|hispanist)/ },
  { code: 'ru', adjective: 'ruski', detect: /(?:^|[^a-z])(?:rusk|rusist)/ },
  { code: 'pt', adjective: 'portugalski', detect: /(?:^|[^a-z])(?:portugal|lusitanist)/ },
]

/** Strani jezici studija iz teksta profila (id, naziv, program). Engleski je vec dopusten pa se ne vraca. */
export function studyLanguages(text: string | null | undefined): StudyLanguage[] {
  const folded = foldDiacritics(text ?? '').toLowerCase()
  if (!folded.trim()) return []
  return LANGUAGES.filter((l) => l.detect.test(folded)).map(({ code, adjective }) => ({ code, adjective }))
}

/** Hrvatski korijen (svedeni tekst) -> pojam na jeziku, redom fr, de, it, es, ru, pt. */
const GLOSSARY: Array<{ stem: string; terms: Record<string, string> }> = [
  { stem: 'anglicizm', terms: { fr: 'anglicisme', de: 'Anglizismus', it: 'anglicismo', es: 'anglicismo', ru: 'англицизм', pt: 'anglicismo' } },
  { stem: 'posudenic', terms: { fr: 'emprunt linguistique', de: 'Entlehnung', it: 'prestito linguistico', es: 'préstamo lingüístico', ru: 'заимствование', pt: 'empréstimo linguístico' } },
  { stem: 'tisk', terms: { fr: 'presse', de: 'Presse', it: 'stampa', es: 'prensa', ru: 'пресса', pt: 'imprensa' } },
  { stem: 'tisak', terms: { fr: 'presse', de: 'Presse', it: 'stampa', es: 'prensa', ru: 'пресса', pt: 'imprensa' } },
  { stem: 'novin', terms: { fr: 'presse quotidienne', de: 'Tageszeitung', it: 'quotidiani', es: 'prensa diaria', ru: 'газета', pt: 'jornais' } },
  { stem: 'lingvist', terms: { fr: 'linguistique', de: 'Linguistik', it: 'linguistica', es: 'lingüística', ru: 'лингвистика', pt: 'linguística' } },
  { stem: 'jezi', terms: { fr: 'langue', de: 'Sprache', it: 'lingua', es: 'lengua', ru: 'язык', pt: 'língua' } },
  { stem: 'knjizevn', terms: { fr: 'littérature', de: 'Literatur', it: 'letteratura', es: 'literatura', ru: 'литература', pt: 'literatura' } },
  { stem: 'prijevod', terms: { fr: 'traduction', de: 'Übersetzung', it: 'traduzione', es: 'traducción', ru: 'перевод', pt: 'tradução' } },
  { stem: 'prevodi', terms: { fr: 'traduction', de: 'Übersetzung', it: 'traduzione', es: 'traducción', ru: 'перевод', pt: 'tradução' } },
  { stem: 'norm', terms: { fr: 'norme linguistique', de: 'Sprachnorm', it: 'norma linguistica', es: 'norma lingüística', ru: 'языковая норма', pt: 'norma linguística' } },
  { stem: 'leks', terms: { fr: 'lexique', de: 'Lexik', it: 'lessico', es: 'léxico', ru: 'лексика', pt: 'léxico' } },
  { stem: 'gramatik', terms: { fr: 'grammaire', de: 'Grammatik', it: 'grammatica', es: 'gramática', ru: 'грамматика', pt: 'gramática' } },
  { stem: 'stilist', terms: { fr: 'stylistique', de: 'Stilistik', it: 'stilistica', es: 'estilística', ru: 'стилистика', pt: 'estilística' } },
  { stem: 'diskurs', terms: { fr: 'analyse du discours', de: 'Diskursanalyse', it: 'analisi del discorso', es: 'análisis del discurso', ru: 'дискурс', pt: 'análise do discurso' } },
  { stem: 'medij', terms: { fr: 'médias', de: 'Medien', it: 'media', es: 'medios de comunicación', ru: 'СМИ', pt: 'meios de comunicação' } },
  { stem: 'roman', terms: { fr: 'roman', de: 'Roman', it: 'romanzo', es: 'novela', ru: 'роман', pt: 'romance' } },
  { stem: 'pjesni', terms: { fr: 'poésie', de: 'Lyrik', it: 'poesia', es: 'poesía', ru: 'поэзия', pt: 'poesia' } },
  { stem: 'poezij', terms: { fr: 'poésie', de: 'Lyrik', it: 'poesia', es: 'poesía', ru: 'поэзия', pt: 'poesia' } },
  { stem: 'dramsk', terms: { fr: 'théâtre', de: 'Drama', it: 'teatro', es: 'teatro', ru: 'драма', pt: 'teatro' } },
  { stem: 'ucenj', terms: { fr: 'apprentissage', de: 'Spracherwerb', it: 'apprendimento', es: 'aprendizaje', ru: 'обучение', pt: 'aprendizagem' } },
  { stem: 'usvajanj', terms: { fr: 'acquisition du langage', de: 'Spracherwerb', it: 'acquisizione linguistica', es: 'adquisición del lenguaje', ru: 'усвоение языка', pt: 'aquisição da linguagem' } },
  { stem: 'frazeolog', terms: { fr: 'phraséologie', de: 'Phraseologie', it: 'fraseologia', es: 'fraseología', ru: 'фразеология', pt: 'fraseologia' } },
  { stem: 'sintaks', terms: { fr: 'syntaxe', de: 'Syntax', it: 'sintassi', es: 'sintaxis', ru: 'синтаксис', pt: 'sintaxe' } },
  { stem: 'semantik', terms: { fr: 'sémantique', de: 'Semantik', it: 'semantica', es: 'semántica', ru: 'семантика', pt: 'semântica' } },
]

/** Najvise 3 upita na jeziku studija iz pojmova koje tema i pitanje imenuju (rjecnik); prazno kad nema nijednog pojma. */
export function studyLanguageQueries(language: StudyLanguage, text: string): string[] {
  const folded = ` ${foldDiacritics(text).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `
  const terms: string[] = []
  for (const g of GLOSSARY) {
    const term = g.terms[language.code]
    if (term && new RegExp(`\\s${g.stem}`).test(folded) && !terms.includes(term)) terms.push(term)
  }
  if (!terms.length) return []
  const queries = [terms.slice(0, 3).join(' ')]
  if (terms.length > 2) queries.push(terms.slice(0, 2).join(' '))
  if (terms.length > 1) queries.push(terms.slice(-2).join(' '))
  return [...new Set(queries)].slice(0, 3)
}

/** Kriterij uključivanja s jezikom studija: "hrvatski ili engleski jezik" postaje "hrvatski, engleski ili francuski jezik". */
export function inclusionWithStudyLanguages(inclusion: readonly string[], languages: readonly StudyLanguage[]): string[] {
  if (!languages.length) return [...inclusion]
  const names = languages.map((l) => l.adjective)
  const text = `hrvatski, engleski ili ${names.join(' ili ')} jezik (jezik studija)`
  return inclusion.map((line) => (/hrvatski ili engleski/i.test(line) ? text : line))
}

/** Pojam na jeziku studija za hrvatski oblik pojma teme (rjecnik struke), ili null: "anglicizmi" -> "anglicisme". */
export function studyTermFor(language: StudyLanguage, hrForm: string): string | null {
  const words = foldDiacritics(hrForm).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
  for (const g of GLOSSARY) {
    const term = g.terms[language.code]
    if (term && words.some((w) => w.startsWith(g.stem))) return term
  }
  return null
}
