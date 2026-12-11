// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({}) }))

async function renderButton(props) {
  vi.resetModules()
  const { default: GoogleAuthButton } = await import('./google-auth-button')
  return render(<GoogleAuthButton getRedirect={() => '/pisi'} {...props} />)
}

describe('GoogleAuthButton', () => {
  afterEach(() => { vi.unstubAllEnvs() })

  it('je skriven bez zastavice', async () => {
    vi.stubEnv('NEXT_PUBLIC_KATEDRA_GOOGLE_AUTH_ENABLED', 'false')
    const { container } = await renderButton({})
    expect(container.innerHTML).toBe('')
  })

  it('na prijavi prikazuje da nastavak stvara račun i prihvaća uvjete', async () => {
    vi.stubEnv('NEXT_PUBLIC_KATEDRA_GOOGLE_AUTH_ENABLED', 'true')
    await renderButton({ clickwrap: true })
    const button = screen.getByRole('button', { name: /Nastavi s Googleom/ })
    expect(button.getAttribute('aria-describedby')).toBe('google-auth-clickwrap')
    expect(screen.getByRole('link', { name: 'Uvjete korištenja' }).getAttribute('href')).toBe('/uvjeti')
    expect(screen.getByRole('link', { name: 'Politiku privatnosti' }).getAttribute('href')).toBe('/privatnost')
  })
})
