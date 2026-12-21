// Jedinični testovi ne smiju ovisiti o vanjskim servisima: spor OpenAlex rušio je CI istekom od 5 s.
// Poziv prema vanjskoj adresi odmah pada; relativne i lokalne adrese te zamjene (vi.stubGlobal) rade kao i prije.
const realFetch = globalThis.fetch

export function isExternalUrl(input: unknown): boolean {
  const raw = input instanceof URL ? input.href : typeof input === 'string' ? input : (input as { url?: string } | null)?.url ?? ''
  if (!/^https?:\/\//i.test(raw)) return false
  return !/^(localhost|127\.0\.0\.1|\[::1\])$/i.test(new URL(raw).hostname)
}

if (typeof realFetch === 'function') {
  globalThis.fetch = ((input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) =>
    isExternalUrl(input)
      ? Promise.reject(new Error('Vanjska mreža nije dopuštena u testovima; proslijedi lažni http ili fetch.'))
      : realFetch(input, init)) as typeof fetch
}
