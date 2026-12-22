/**
 * Cloudflare Turnstile za Supabase Auth (docs/deployment/AUTH_CAPTCHA.md).
 *
 * Katedra i Lekta dijele Auth projekt. Kad se na njemu uključi captcha, GoTrue odbija prijavu
 * lozinkom, registraciju i reset lozinke bez jednokratnog tokena. Javni ključ je
 * NEXT_PUBLIC_TURNSTILE_SITE_KEY; tajni ključ postoji samo u Supabaseu.
 *
 * Bez ključa nema skripte, widgeta ni čekanja. Kad ključ postoji, a token se ne može dobiti
 * (blokator, mreža, istek), poziv ide bez tokena i odluku donosi Auth: dok captcha nije uključena,
 * prijava radi, a kad jest, Auth odbija i korisnik dobiva poruku prema razlogu.
 */

export const TURNSTILE_SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'

/** Cloudflare jamči da token nema više od 2048 znakova. */
export const CAPTCHA_TOKEN_MAX_LENGTH = 2048
export const CAPTCHA_FAILED_CODE = 'captcha_failed'

const SCRIPT_TIMEOUT_MS = 10_000
const TOKEN_TIMEOUT_MS = 20_000
/** Rok od trenutka kad Cloudflare zatraži radnju korisnika. */
const INTERACTION_TIMEOUT_MS = 120_000
/** Najmanja širina normalnog widgeta; na užem spremniku ide sažeti. */
const NORMAL_WIDGET_WIDTH = 300

export type CaptchaMiss = 'disabled' | 'load' | 'timeout' | 'error' | 'aborted'
export type CaptchaOutcome = { token: string; reason?: undefined } | { token?: undefined; reason: CaptchaMiss }

interface TurnstileApi {
  render(container: HTMLElement, options: Record<string, unknown>): string | null | undefined
  remove(widgetId: string): void
}

type TurnstileWindow = Window & { turnstile?: TurnstileApi }

export function turnstileSiteKey(): string {
  // Puni naziv varijable mora ostati doslovan: Next.js ga tako upisuje u bundle preglednika.
  return (process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || '').trim()
}

export function captchaFailureMessage(reason?: CaptchaMiss): string {
  switch (reason) {
    case 'load':
      return 'Sigurnosna provjera nije se učitala. Provjeri vezu i dopusti challenges.cloudflare.com ako koristiš blokator sadržaja, pa pokušaj ponovno.'
    case 'timeout':
      return 'Sigurnosna provjera nije dovršena na vrijeme. Pokušaj ponovno.'
    default:
      return 'Sigurnosna provjera nije prošla. Pokušaj ponovno.'
  }
}

/** Auth je odbio poziv zbog captche, a ne zbog podataka za prijavu. */
export function isCaptchaError(error: unknown): boolean {
  const { code, message } = (error ?? {}) as { code?: unknown; message?: unknown }
  // Kad Auth ne može dovršiti provjeru kod Cloudflarea, kod je općenit, a poruka spominje captchu.
  return code === CAPTCHA_FAILED_CODE || (typeof message === 'string' && /captcha/i.test(message))
}

/** Token iz tijela zahtjeva. Izostanak je dopušten (odlučuje Auth), a neispravan oblik nije. */
export function readCaptchaToken(value: unknown): { ok: true; token?: string } | { ok: false } {
  if (value === undefined || value === null || value === '') return { ok: true }
  if (typeof value !== 'string' || value.length > CAPTCHA_TOKEN_MAX_LENGTH || !/^[\x21-\x7e]+$/.test(value)) {
    return { ok: false }
  }
  return { ok: true, token: value }
}

function loadTurnstile(signal: AbortSignal): Promise<TurnstileApi | undefined> {
  const win = window as TurnstileWindow
  if (win.turnstile) return Promise.resolve(win.turnstile)
  return new Promise((resolve) => {
    const script = document.createElement('script')
    const finish = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', finish)
      script.onload = null
      script.onerror = null
      // Neuspjela ili viseća skripta se miče, pa sljedeći pokušaj kreće ispočetka.
      if (!win.turnstile) script.remove()
      resolve(win.turnstile)
    }
    const timer = setTimeout(finish, SCRIPT_TIMEOUT_MS)
    signal.addEventListener('abort', finish)
    script.src = TURNSTILE_SCRIPT_URL
    script.async = true
    script.onload = finish
    script.onerror = finish
    document.head.appendChild(script)
  })
}

export interface CaptchaRequest {
  /** Element stranice u koji se widget privremeno umeće. */
  slot: HTMLElement | null
  signal: AbortSignal
  /** true kad Cloudflare traži radnju korisnika, false kad je gotova. */
  onInteraction?: (needed: boolean) => void
}

/** Novi jednokratni token za jedan Auth poziv. Uvijek završava u ograničenom vremenu i ne baca grešku. */
export async function requestCaptchaToken({ slot, signal, onInteraction }: CaptchaRequest): Promise<CaptchaOutcome> {
  const siteKey = turnstileSiteKey()
  if (!siteKey) return { reason: 'disabled' }
  const api = await loadTurnstile(signal)
  if (signal.aborted) return { reason: 'aborted' }
  if (!api || !slot) return { reason: 'load' }

  const container = document.createElement('div')
  slot.appendChild(container)

  return new Promise((resolve) => {
    let widgetId: string | null | undefined
    let done = false
    const finish = (outcome: CaptchaOutcome) => {
      if (done) return
      done = true
      clearTimeout(timer)
      signal.removeEventListener('abort', abort)
      onInteraction?.(false)
      // Turnstile smije pozvati callback i prije nego što render vrati ID, pa se čisti nakon toga.
      queueMicrotask(() => {
        try {
          if (widgetId) api.remove(widgetId)
        } catch { /* widget je već uklonjen */ }
        container.remove()
      })
      resolve(outcome)
    }
    const abort = () => finish({ reason: 'aborted' })
    const expire = () => finish({ reason: 'timeout' })
    let timer = setTimeout(expire, TOKEN_TIMEOUT_MS)
    signal.addEventListener('abort', abort)
    try {
      widgetId = api.render(container, {
        sitekey: siteKey,
        appearance: 'interaction-only',
        language: 'hr',
        size: slot.clientWidth >= NORMAL_WIDGET_WIDTH ? 'normal' : 'compact',
        retry: 'never',
        'refresh-expired': 'never',
        callback: (token: unknown) => finish(typeof token === 'string' && token ? { token } : { reason: 'error' }),
        'error-callback': () => { finish({ reason: 'error' }); return true },
        'expired-callback': expire,
        'timeout-callback': expire,
        'unsupported-callback': () => finish({ reason: 'error' }),
        'before-interactive-callback': () => {
          if (done) return
          clearTimeout(timer)
          timer = setTimeout(expire, INTERACTION_TIMEOUT_MS)
          onInteraction?.(true)
        },
        'after-interactive-callback': () => { if (!done) onInteraction?.(false) },
      })
    } catch {
      finish({ reason: 'error' })
    }
  })
}
