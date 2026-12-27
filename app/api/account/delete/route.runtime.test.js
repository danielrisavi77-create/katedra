import { afterEach, expect, it, vi } from 'vitest'
import { createClient } from '@/lib/supabase/server'
import { POST } from './route'

vi.mock('@/lib/supabase/server', () => ({createClient: vi.fn()}))

afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetAllMocks()
})

it.each([
  [null, 'OBRIŠI RAČUN', 'true', 401],
  [{id:'test'}, '', 'true', 400],
  [{id:'test'}, 'OBRIŠI RAČUN', 'false', 503],
  [{id:'test'}, 'OBRIŠI RAČUN', 'true', 503],
])('bez dokaza brisanja ne vraća uspjeh (%j, %s, %s)', async (user, confirmation, flag, status) => {
  vi.stubEnv('KATEDRA_ACCOUNT_DELETE_ENABLED', flag)
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://katedra.example')
  createClient.mockResolvedValue({auth:{getUser:async () => ({data:{user}})}})
  const response = await POST(new Request('https://katedra.example/api/account/delete', {
    method:'POST', headers:{Origin:'https://katedra.example', 'Content-Type':'application/json'},
    body:JSON.stringify({confirmation}),
  }))
  expect(response.status).toBe(status)
  expect(await response.json()).toMatchObject({error:expect.any(String)})
})
