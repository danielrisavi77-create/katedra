// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { TURNSTILE_SCRIPT_URL, captchaFailureMessage, isCaptchaError, readCaptchaToken, requestCaptchaToken } from './captcha'

type Options = Record<string, (value?: unknown) => unknown>
const win = window as unknown as { turnstile?: unknown }
const script = () => document.querySelector<HTMLScriptElement>(`script[src="${TURNSTILE_SCRIPT_URL}"]`)
let slot: HTMLElement
const remove = vi.fn()

function request(extra = {}) {
  const controller = new AbortController()
  return { controller, result: requestCaptchaToken({ slot, signal: controller.signal, ...extra }) }
}

function install(onRender: (options: Options) => void) {
  const render = vi.fn((_el: HTMLElement, options: Options) => { onRender(options); return 'w1' })
  win.turnstile = { render, remove }
  return render
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubEnv('NEXT_PUBLIC_TURNSTILE_SITE_KEY', 'javni-kljuc')
  slot = document.body.appendChild(document.createElement('div'))
})

afterEach(() => {
  delete win.turnstile
  document.body.innerHTML = ''
  document.head.innerHTML = ''
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.clearAllMocks()
})

describe('requestCaptchaToken', () => {
  it.each(['', '   '])('bez ključa ne učitava ništa (%j)', async (key) => {
    vi.stubEnv('NEXT_PUBLIC_TURNSTILE_SITE_KEY', key)
    expect(await request().result).toEqual({ reason: 'disabled' })
    expect(script()).toBeNull()
    expect(slot.childElementCount).toBe(0)
  })

  it('učita skriptu, vrati token i ukloni widget', async () => {
    const { result } = request()
    const render = install((o) => o.callback('tok-1'))
    script()!.onload!(new Event('load'))
    expect(await result).toEqual({ token: 'tok-1' })
    await vi.advanceTimersByTimeAsync(0)
    expect(render.mock.calls[0][1]).toMatchObject({ sitekey: 'javni-kljuc', appearance: 'interaction-only', language: 'hr' })
    expect(remove).toHaveBeenCalledWith('w1')
    expect(slot.childElementCount).toBe(0)
  })

  it('za svaki poziv traži novi token', async () => {
    let n = 0
    const render = install((o) => o.callback(`tok-${++n}`))
    expect(await request().result).toEqual({ token: 'tok-1' })
    expect(await request().result).toEqual({ token: 'tok-2' })
    expect(render).toHaveBeenCalledTimes(2)
  })

  it('blokirana skripta završava odmah, a sljedeći pokušaj je učitava ponovno', async () => {
    const first = request()
    script()!.onerror!(new Event('error'))
    expect(await first.result).toEqual({ reason: 'load' })
    expect(script()).toBeNull()

    const second = request()
    install((o) => o.callback('tok'))
    script()!.onload!(new Event('load'))
    expect(await second.result).toEqual({ token: 'tok' })
  })

  it('skripta koja visi završava nakon 10 s', async () => {
    const { result } = request()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(await result).toEqual({ reason: 'load' })
    expect(script()).toBeNull()
  })

  it('widget bez odgovora istječe nakon 20 s', async () => {
    install(() => {})
    const { result } = request()
    await vi.advanceTimersByTimeAsync(20_000)
    expect(await result).toEqual({ reason: 'timeout' })
    expect(remove).toHaveBeenCalled()
  })

  it('radnja korisnika produljuje rok, ali ga ne ukida', async () => {
    let options!: Options
    install((o) => { options = o })
    const onInteraction = vi.fn()
    const { result } = request({ onInteraction })
    await vi.advanceTimersByTimeAsync(0)
    options['before-interactive-callback']()
    expect(onInteraction).toHaveBeenLastCalledWith(true)
    const settled = vi.fn()
    void result.then(settled)
    await vi.advanceTimersByTimeAsync(119_000)
    expect(settled).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(settled).toHaveBeenCalledWith({ reason: 'timeout' })
    expect(onInteraction).toHaveBeenLastCalledWith(false)
  })

  it.each([
    ['error-callback', 'error'],
    ['unsupported-callback', 'error'],
    ['expired-callback', 'timeout'],
    ['timeout-callback', 'timeout'],
  ])('%s vraća razlog %s', async (name, reason) => {
    install((o) => o[name]())
    expect(await request().result).toEqual({ reason })
  })

  it('iznimka u renderu i prazan token nisu uspjeh', async () => {
    install(() => { throw new Error('krivi ključ') })
    expect(await request().result).toEqual({ reason: 'error' })
    install((o) => o.callback(''))
    expect(await request().result).toEqual({ reason: 'error' })
  })

  it('prekid zaustavlja i učitavanje i widget', async () => {
    const loading = request()
    loading.controller.abort()
    expect(await loading.result).toEqual({ reason: 'aborted' })
    expect(script()).toBeNull()

    install(() => {})
    const waiting = request()
    await vi.advanceTimersByTimeAsync(0)
    waiting.controller.abort()
    expect(await waiting.result).toEqual({ reason: 'aborted' })
    await vi.advanceTimersByTimeAsync(0)
    expect(slot.childElementCount).toBe(0)
  })
})

describe('readCaptchaToken', () => {
  it('prihvaća izostanak i valjan token', () => {
    for (const empty of [undefined, null, '']) expect(readCaptchaToken(empty)).toEqual({ ok: true })
    expect(readCaptchaToken('a'.repeat(2048))).toEqual({ ok: true, token: 'a'.repeat(2048) })
  })

  it.each([[5], [{}], [['a']], [true], ['a'.repeat(2049)], ['a b'], ['a\n'], ['č']])('odbija %j', (value) => {
    expect(readCaptchaToken(value)).toEqual({ ok: false })
  })
})

it('prepoznaje odbijanje zbog captche i ne brka ga s krivom lozinkom', () => {
  expect(isCaptchaError({ code: 'captcha_failed' })).toBe(true)
  expect(isCaptchaError({ code: 'unexpected_failure', message: 'captcha verification process failed' })).toBe(true)
  expect(isCaptchaError({ code: 'invalid_credentials', message: 'Invalid login credentials' })).toBe(false)
  expect(isCaptchaError(null)).toBe(false)
})

it('poruke razlikuju blokator i istek', () => {
  expect(captchaFailureMessage('load')).toContain('challenges.cloudflare.com')
  expect(captchaFailureMessage('timeout')).toContain('na vrijeme')
  expect(captchaFailureMessage()).toContain('Pokušaj ponovno')
})
