// Koje PDF-ove web pogodaka Katedra smije dohvatiti (SourceCandidate.webPdfUrl). Dvije razine:
//   1. svaki host: registar politika izvora (lib/empirical/source-policy.ts) ne smije imati izricito odbijanje (zabrana, izvor koji donosi
//      samo student, nedopustena putanja ili nacin); host kojeg registar ne spominje ovdje nije odbijen, kao ni otvorene kopije iz OpenAlexa;
//   2. adresa koju posalje klijent (/api/sources/fetch): uz to samo https i domena sluzbenog tijela (isInstitutionUrl)
//      ili datoteka članka u Hrčku (isHrcakFile; odluka vlasnika 2026-12-22: cita se rad po rad, bez masovnog preuzimanja), na SVAKOM skoku.
// Javne adrese, DNS, robots.txt i velicinu provjerava dohvat (fulltext.ts, safe-fetch.ts, http.ts). Nova domena ovdje trazi odluku vlasnika.
import { contentTypeAllowed, evaluateSourceAccess, SOURCE_POLICY_ROWS } from '../../empirical/source-policy'
import { isInstitutionUrl } from './web-resolve'

/** Registar se ovdje samo cita: odluka o izvoru ne ovisi o tome je li empirijski modul ukljucen. */
const READ_REGISTER = { mode: 'file_download', env: { KATEDRA_EMPIRICAL_MODULE: 'true' } } as const

/** Izvori koje donosi samo student, s poddomenama iste ustanove (podaci.dzs.hr znaci i novi-web.dzs.hr). */
const STUDENT_ONLY = [...new Set(SOURCE_POLICY_ROWS.filter((row) => !row.access.automated).flatMap((row) => row.access.domains).map((domain) => (domain.split('.').length > 2 ? domain.split('.').slice(1).join('.') : domain)))]

/** Razlog zbog kojeg registar politika izvora izricito ne dopusta automatski dohvat, ili null. */
export function registerRefusal(url: URL): string | null {
  const host = url.hostname.toLowerCase().replace(/\.+$/, '')
  if (STUDENT_ONLY.some((domain) => host === domain || host.endsWith(`.${domain}`))) return 'Izvor donosi student; Katedra ga ne dohvaća automatski.'
  const https = new URL(url)
  https.protocol = 'https:'
  const decision = evaluateSourceAccess(https.toString(), READ_REGISTER)
  if (decision.allowed === true) return contentTypeAllowed(decision.policy, 'application/pdf') ? null : 'Izvor ne dopušta preuzimanje PDF-a.'
  return decision.reason === 'not_in_policy' ? null : decision.detail
}

export const CLIENT_PDF_MESSAGE = 'Adresa nije dopuštena: automatski se dohvaća samo PDF s https adrese službenog tijela čiji uvjeti to ne brane ili PDF članka s Hrčka. Preuzmi dokument i dodaj ga ručno.'

export const HRCAK_ROBOTS = 'https://hrcak.srce.hr/robots.txt'

/** PDF članka u Hrčku: samo /file/<broj>, bez upita, drugih putanja i poddomena. */
export const isHrcakFile = (url: string | null): boolean => /^https:\/\/hrcak\.srce\.hr\/file\/\d{1,9}$/.test(url ?? '')

/** Smije li posluzitelj dohvatiti adresu koju je poslao klijent. */
export function isClientPdfAllowed(raw: string | URL): boolean {
  let url: URL
  try { url = new URL(raw) } catch { return false }
  return url.protocol === 'https:' && !url.username && !url.password && !url.port && (isInstitutionUrl(url.href) || isHrcakFile(url.href)) && registerRefusal(url) === null
}
