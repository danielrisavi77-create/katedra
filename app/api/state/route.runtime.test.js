import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  resolveOwnedProject: vi.fn(),
  resolveOwnedProjectResult: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({ createClient: mocks.createClient }))
vi.mock('@/lib/academic-suite/repositories/projects', () => ({
  resolveOwnedProject: mocks.resolveOwnedProject,
  resolveOwnedProjectResult: mocks.resolveOwnedProjectResult,
}))

import { GET, PUT } from './route'

function request(body) {
  return new Request('http://localhost/api/state', {
    method: 'PUT',
    headers: { 'content-type': 'application/json', origin: 'http://localhost' },
    body: JSON.stringify(body),
  })
}

afterEach(() => {
  vi.clearAllMocks()
  vi.unstubAllEnvs()
})

beforeEach(() => {
  mocks.resolveOwnedProjectResult.mockImplementation(async (...args) => ({
    ok: true,
    value: await mocks.resolveOwnedProject(...args),
  }))
})

describe('PUT /api/state ownership guard', () => {
  it('fails closed when the owned-project lookup is unavailable', async () => {
    mocks.createClient.mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-1' } } }) },
    })
    mocks.resolveOwnedProjectResult.mockResolvedValue({ ok: false, error: 'database unavailable' })

    const response = await PUT(request({ projectId: 'guest-project', guestProjectId: 'guest-project', workTypeCanonical: 'seminar', topic: 'Tema' }))

    expect(response.status).toBe(503)
  })

  it('fails closed in production when project-lock enforcement is disabled', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('KATEDRA_PROJECT_LOCKS_ENABLED', 'false')
    mocks.createClient.mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-1' } } }) },
    })

    const response = await PUT(request({ projectId: 'project-1', workTypeCanonical: 'seminar', topic: 'Nova tema' }))

    expect(response.status).toBe(503)
    expect(mocks.resolveOwnedProject).not.toHaveBeenCalled()
  })

  it('fails closed in production when GET cannot report project-lock state', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('KATEDRA_PROJECT_LOCKS_ENABLED', 'false')
    mocks.createClient.mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-1' } } }) },
    })

    const response = await GET(new Request('http://localhost/api/state?projectId=project-1'))

    expect(response.status).toBe(503)
    expect(mocks.resolveOwnedProject).not.toHaveBeenCalled()
  })

  it('resolves the owned project before building the upsert', async () => {
    vi.stubEnv('KATEDRA_PROJECT_LOCKS_ENABLED', 'false')
    mocks.createClient.mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-1' } } }) },
      from() {
        const query = {
          select() { return query },
          upsert() { return query },
          maybeSingle: vi.fn().mockResolvedValue({ data: { project_id: 'project-1' }, error: null }),
        }
        return query
      },
    })
    mocks.resolveOwnedProject.mockResolvedValue({ projectId: 'project-1', guestProjectId: 'guest-1' })

    const response = await PUT(request({ projectId: 'project-1', workTypeCanonical: 'seminar', topic: 'Tema' }))

    expect(response.status).not.toBe(500)
    expect(mocks.resolveOwnedProject).toHaveBeenCalledWith(
      expect.anything(),
      { userId: 'user-1', projectId: 'project-1' },
    )
  })

  it('maps a canonical database lock violation to a conflict when the lock appears during the write', async () => {
    vi.stubEnv('KATEDRA_PROJECT_LOCKS_ENABLED', 'true')
    mocks.createClient.mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-1' } } }) },
      from(table) {
        const query = {
          select() { return query },
          eq() { return query },
          upsert() {
            if (table === 'katedra_projects') return query
            return query
          },
          maybeSingle: vi.fn().mockResolvedValue(
            table === 'katedra_project_locks'
              ? { data: null, error: null }
              : { data: null, error: { code: '23514', message: 'Locked Katedra project identity is immutable' } },
          ),
        }
        return query
      },
    })
    mocks.resolveOwnedProject.mockResolvedValue({ projectId: 'project-1', guestProjectId: 'guest-1' })

    const response = await PUT(request({ projectId: 'project-1', workTypeCanonical: 'seminar', topic: 'Nova tema' }))

    expect(response.status).toBe(409)
    await expect(response.json()).resolves.toEqual({
      error: 'Tema je zaključana nakon naplate. Za novu temu potreban je novi projekt i Pass.',
    })
  })

  it('rejects an unknown project before writing state', async () => {
    mocks.createClient.mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-1' } } }) },
    })
    mocks.resolveOwnedProject.mockResolvedValue(null)

    const response = await PUT(request({ projectId: 'other-project', workTypeCanonical: 'seminar' }))

    expect(response.status).toBe(404)
  })

  it('rejects a non-string topic before writing project metadata', async () => {
    vi.stubEnv('KATEDRA_PROJECT_LOCKS_ENABLED', 'false')
    mocks.createClient.mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-1' } } }) },
    })
    mocks.resolveOwnedProject.mockResolvedValue({ projectId: 'project-1', guestProjectId: 'guest-1' })

    const response = await PUT(request({
      projectId: 'project-1',
      workTypeCanonical: 'seminar',
      topic: { prompt: 'nevaljan topic' },
    }))

    expect(response.status).toBe(400)
  })

  it('allows the first authenticated sync of an explicitly carried guest project', async () => {
    vi.stubEnv('KATEDRA_PROJECT_LOCKS_ENABLED', 'false')
    let written
    mocks.createClient.mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-1' } } }) },
      from() {
        const query = {
          select() { return query },
          upsert(value) { written = value; return query },
          maybeSingle: vi.fn().mockResolvedValue({ data: { project_id: 'guest-project' }, error: null }),
        }
        return query
      },
    })
    mocks.resolveOwnedProject.mockResolvedValue(null)

    const response = await PUT(request({
      projectId: 'guest-project',
      guestProjectId: 'guest-project',
      workTypeCanonical: 'seminar',
      topic: 'Nova tema',
    }))

    expect(response.status).toBe(200)
    expect(written).toMatchObject({ user_id: 'user-1', project_id: 'guest-project', guest_project_id: 'guest-project' })
  })

  it('does not let a submitted guest alias overwrite the canonical project alias', async () => {
    vi.stubEnv('KATEDRA_PROJECT_LOCKS_ENABLED', 'false')
    let written
    mocks.createClient.mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-1' } } }) },
      from() {
        const query = {
          select() { return query },
          upsert(value) { written = value; return query },
          maybeSingle: vi.fn().mockResolvedValue({ data: { project_id: 'canonical-project-1' }, error: null }),
        }
        return query
      },
    })
    mocks.resolveOwnedProject.mockResolvedValue({
      projectId: 'canonical-project-1',
      guestProjectId: 'canonical-guest-1',
    })

    const response = await PUT(request({
      projectId: 'canonical-project-1',
      guestProjectId: 'stale-or-other-project-alias',
      workTypeCanonical: 'seminar',
      topic: 'Tema',
    }))

    expect(response.status).toBe(200)
    expect(written).toMatchObject({
      project_id: 'canonical-project-1',
      guest_project_id: 'canonical-guest-1',
    })
  })

  it('returns a conflict when canonical project ownership rejects the sync', async () => {
    vi.stubEnv('KATEDRA_PROJECT_LOCKS_ENABLED', 'false')
    mocks.createClient.mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-1' } } }) },
      from() {
        const query = {
          select() { return query },
          upsert() { return query },
          maybeSingle: vi.fn().mockResolvedValue({
            data: null,
            error: { code: '23505', message: 'Academic Suite project ownership conflict' },
          }),
        }
        return query
      },
    })
    mocks.resolveOwnedProject.mockResolvedValue(null)

    const response = await PUT(request({
      projectId: 'guest-project',
      guestProjectId: 'guest-project',
      workTypeCanonical: 'seminar',
      topic: 'Nova tema',
    }))

    expect(response.status).toBe(409)
    await expect(response.json()).resolves.toEqual({
      error: 'Projekt je već povezan s drugim računom ili projektom.',
    })
  })

  it('persists only structured Lekta issue metadata', async () => {
    vi.stubEnv('KATEDRA_PROJECT_LOCKS_ENABLED', 'false')
    let written
    mocks.createClient.mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-1' } } }) },
      from() {
        const query = {
          select() { return query },
          upsert(value) { written = value; return query },
          maybeSingle: vi.fn().mockResolvedValue({ data: { project_id: 'project-1' }, error: null }),
        }
        return query
      },
    })
    mocks.resolveOwnedProject.mockResolvedValue({ projectId: 'project-1', guestProjectId: 'guest-1' })

    const response = await PUT(request({
      projectId: 'project-1',
      workTypeCanonical: 'seminar',
      lektaIssues: [{
        id: 'issue-1',
        ruleId: 'rule-1',
        checkId: 'citations',
        severity: 'warning',
        category: 'citations',
        fixable: true,
        fixerId: 'fix-citation',
        label: 'Dodajte izvor.',
        status: 'OPEN',
        detail: 'Citat bez izvora na stranici 12.',
        location: { page: 12, excerpt: 'Document-derived passage.' },
        sourcePassage: 'Document-derived source passage.',
        documentText: 'Document-derived text that must remain local.',
        mentorComment: 'Pitaj mentora.',
        unknownKey: 'must not persist',
      }, {
        id: 'issue-oversized-label',
        severity: 'info',
        category: 'formatting',
        fixable: false,
        label: 'x'.repeat(281),
        status: 'OPEN',
      }],
    }))

    expect(response.status).toBe(200)
    expect(written.lekta_issues).toEqual([{
      id: 'issue-1',
      ruleId: 'rule-1',
      checkId: 'citations',
      severity: 'warning',
      category: 'citations',
      fixable: true,
      fixerId: 'fix-citation',
      label: 'Dodajte izvor.',
      status: 'OPEN',
    }, {
      id: 'issue-oversized-label',
      severity: 'info',
      category: 'formatting',
      fixable: false,
      status: 'OPEN',
    }])
  })

  it('sanitizes contaminated Lekta issues returned from stored state', async () => {
    vi.stubEnv('KATEDRA_PROJECT_LOCKS_ENABLED', 'false')
    mocks.createClient.mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-1' } } }) },
      from() {
        const query = {
          select() { return query },
          eq() { return query },
          maybeSingle: vi.fn().mockResolvedValue({
            data: {
              project_id: 'project-1',
              lekta_issues: [{
                id: 'issue-1',
                severity: 'warning',
                category: 'citations',
                fixable: true,
                label: 'Dodajte izvor.',
                status: 'OPEN',
                detail: 'Citat bez izvora na stranici 12.',
                location: { page: 12, excerpt: 'Document-derived passage.' },
                sourcePassage: 'Document-derived source passage.',
                documentText: 'Document-derived text that must remain local.',
                mentorComment: 'Pitaj mentora.',
                unknownKey: 'must not return',
              }],
            },
            error: null,
          }),
        }
        return query
      },
    })
    mocks.resolveOwnedProject.mockResolvedValue({ projectId: 'project-1', guestProjectId: 'guest-1' })

    const response = await GET(new Request('http://localhost/api/state?projectId=project-1'))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(body.lektaIssues).toEqual([{
      id: 'issue-1',
      severity: 'warning',
      category: 'citations',
      fixable: true,
      label: 'Dodajte izvor.',
      status: 'OPEN',
    }])
  })

  it('does not report a missing state row as an empty successful project', async () => {
    vi.stubEnv('KATEDRA_PROJECT_LOCKS_ENABLED', 'false')
    mocks.createClient.mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-1' } } }) },
      from() {
        const query = {
          select() { return query },
          eq() { return query },
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        }
        return query
      },
    })
    mocks.resolveOwnedProject.mockResolvedValue({ projectId: 'project-1', guestProjectId: 'guest-1' })

    const response = await GET(new Request('http://localhost/api/state?projectId=project-1'))

    expect(response.status).toBe(404)
  })

  describe('mentor-permission confirmations (gen.aiAck) are server-owned', () => {
    const SERVER_ACK = { factId: 'fact-2', at: '2026-12-11T09:00:00.000Z', statementVersion: 'mentor-ai-v1' }

    function stateClient({ storedGen = { aiAck: { generate_large_sections: SERVER_ACK } }, readError = null } = {}) {
      const calls = { written: undefined, reads: [] }
      mocks.createClient.mockResolvedValue({
        auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-1' } } }) },
        from() {
          let mode = 'select'
          const filters = []
          const query = {
            select() { return query },
            eq(column, value) { filters.push([column, value]); return query },
            upsert(value) { mode = 'upsert'; calls.written = value; return query },
            async maybeSingle() {
              if (mode === 'upsert') return { data: { project_id: 'project-1' }, error: null }
              calls.reads.push(filters)
              return readError ? { data: null, error: readError } : { data: { gen: storedGen }, error: null }
            },
          }
          return query
        },
      })
      mocks.resolveOwnedProject.mockResolvedValue({ projectId: 'project-1', guestProjectId: 'guest-1' })
      return calls
    }

    it('ignores a client-written confirmation and keeps the stored one', async () => {
      vi.stubEnv('KATEDRA_PROJECT_LOCKS_ENABLED', 'false')
      const calls = stateClient()

      const response = await PUT(request({
        projectId: 'project-1',
        workTypeCanonical: 'seminar',
        gen: {
          f_fakultet: 'FPZG',
          aiAck: {
            generate_submission_text: { factId: 'fact-2', at: '2026-12-11T09:00:00.000Z', statementVersion: 'mentor-ai-v1' },
            generate_large_sections: { factId: 'forged', at: '2026-12-11T09:00:00.000Z', statementVersion: 'mentor-ai-v1' },
          },
        },
      }))

      expect(response.status).toBe(200)
      expect(calls.reads).toEqual([[['user_id', 'user-1'], ['project_id', 'project-1']]])
      expect(calls.written.gen).toEqual({ f_fakultet: 'FPZG', aiAck: { generate_large_sections: SERVER_ACK } })
    })

    it('does not wipe the stored confirmation when the client sends gen without it', async () => {
      vi.stubEnv('KATEDRA_PROJECT_LOCKS_ENABLED', 'false')
      const calls = stateClient()

      await PUT(request({ projectId: 'project-1', workTypeCanonical: 'seminar', gen: { f_fakultet: 'FPZG' } }))

      expect(calls.written.gen).toEqual({ f_fakultet: 'FPZG', aiAck: { generate_large_sections: SERVER_ACK } })
    })

    it('never lets the first account sync create a confirmation', async () => {
      vi.stubEnv('KATEDRA_PROJECT_LOCKS_ENABLED', 'false')
      const calls = stateClient()
      mocks.resolveOwnedProject.mockResolvedValue(null)

      const response = await PUT(request({
        projectId: 'guest-1', guestProjectId: 'guest-1', workTypeCanonical: 'seminar',
        gen: { aiAck: { generate_large_sections: SERVER_ACK } },
      }))

      expect(response.status).toBe(200)
      expect(calls.reads).toEqual([])
      expect(calls.written.gen).toEqual({})
    })

    it('refuses to save gen when the stored confirmation cannot be read', async () => {
      vi.stubEnv('KATEDRA_PROJECT_LOCKS_ENABLED', 'false')
      const calls = stateClient({ readError: { code: 'PGRST000' } })

      const response = await PUT(request({ projectId: 'project-1', workTypeCanonical: 'seminar', gen: { f_fakultet: 'FPZG' } }))

      expect(response.status).toBe(503)
      expect(calls.written).toBeUndefined()
    })

    it('still reads well-formed confirmations back to the client', async () => {
      vi.stubEnv('KATEDRA_PROJECT_LOCKS_ENABLED', 'false')
      mocks.createClient.mockResolvedValue({
        auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-1' } } }) },
        from() {
          const query = {
            select() { return query },
            eq() { return query },
            maybeSingle: vi.fn().mockResolvedValue({ data: { project_id: 'project-1', gen: { aiAck: {
              generate_submission_text: { ...SERVER_ACK, note: 'mentor je rekao...' },
              paraphrase_for_submission: { factId: 'fact-2', at: '2026-12-11T09:00:00Z', statementVersion: 'v1; drop table' },
              generate_large_sections: { factId: 'fact-2', at: '2026-02-30T00:00:00.000Z' },
              full_generation: { factId: 'fact-2', at: 'jucer' },
              section_writing: { at: '2026-12-11T09:00:00.000Z' },
            } } }, error: null }),
          }
          return query
        },
      })
      mocks.resolveOwnedProject.mockResolvedValue({ projectId: 'project-1', guestProjectId: 'guest-1' })

      const body = await (await GET(new Request('http://localhost/api/state?projectId=project-1'))).json()

      expect(body.gen).toEqual({ aiAck: {
        generate_submission_text: SERVER_ACK,
        paraphrase_for_submission: { factId: 'fact-2', at: '2026-12-11T09:00:00Z' },
      } })
    })
  })

  it('keeps synced legacy metadata structured and bounded', async () => {
    vi.stubEnv('KATEDRA_PROJECT_LOCKS_ENABLED', 'false')
    let written
    mocks.createClient.mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-1' } } }) },
      from() {
        const query = {
          select() { return query },
          eq() { return query },
          upsert(value) { written = value; return query },
          maybeSingle: vi.fn().mockResolvedValue({ data: { project_id: 'project-1' }, error: null }),
        }
        return query
      },
    })
    mocks.resolveOwnedProject.mockResolvedValue({ projectId: 'project-1', guestProjectId: 'guest-1' })

    const response = await PUT(request({
      projectId: 'project-1',
      workTypeCanonical: 'seminar',
      topic: 'Tema',
      checks: {
        'outline-ready': true,
        'mentor-comment': false,
        leakedText: 'tajni akademski sadržaj',
        nested: { prompt: 'ne smije u shared state' },
      },
      gen: {
        f_fakultet: 'FPZG',
        f_izvori: 'cijeli tekst rada koji ne smije završiti u shared state'.repeat(20),
        wc_total: '1200',
        f_brutal: 'yes',
        aiAck: {
          generate_large_sections: { factId: 'fact-1', factVerifiedDate: '2026-08-15', ackedAt: 123 },
          injected: { prompt: 'tajni akademski tekst' },
        },
      },
      hist: [{ t: 'not-a-timestamp', mode: 'write', tip: 'x'.repeat(500), prompt: 'tajni tekst' }],
      log: [{
        t: 123,
        kind: 'session_started',
        files: ['draft.docx', 'x'.repeat(500)],
        done: 'yes',
        lekta_result: { score: 99, issueCount: 1, findingIds: ['issue-1'], detail: 'tajni tekst' },
        txt: 'tajni tekst',
      }],
      logf: {
        prompt: 'tajni akademski tekst koji ne smije u shared state',
        response: 'sirovi AI odgovor',
      },
    }))

    expect(response.status).toBe(200)
    expect(written.checks).toEqual({ 'outline-ready': true, 'mentor-comment': false })
    expect(written.gen).toEqual({
      f_fakultet: 'FPZG',
      wc_total: 1200,
    })
    expect(written.hist).toEqual([])
    expect(written.log).toEqual([{
      t: 123,
      kind: 'session_started',
      files: ['draft.docx'],
      lekta_result: { score: 99, issueCount: 1, findingIds: ['issue-1'] },
    }])
    expect(written).not.toHaveProperty('logf')
  })

  it('sanitizes legacy gen, history and ledger values when reading state', async () => {
    vi.stubEnv('KATEDRA_PROJECT_LOCKS_ENABLED', 'false')
    mocks.createClient.mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-1' } } }) },
      from() {
        const query = {
          select() { return query },
          eq() { return query },
          maybeSingle: vi.fn().mockResolvedValue({
            data: {
              project_id: 'project-1',
              checks: { 'outline-ready': true, leakedText: 'tajni tekst', nested: { prompt: 'tajni prompt' } },
              gen: { f_fakultet: 'FPZG', f_izvori: 'tajni tekst', wc_total: '1200', f_brutal: 'yes' },
              hist: [{ t: 'not-a-timestamp', prompt: 'tajni tekst' }],
              log: [{ t: 123, kind: 'ai_response', txt: 'tajni AI odgovor', done: 'yes' }],
              logf: { prompt: 'tajni AI prompt' },
            },
            error: null,
          }),
        }
        return query
      },
    })
    mocks.resolveOwnedProject.mockResolvedValue({ projectId: 'project-1', guestProjectId: 'guest-1' })

    const response = await GET(new Request('http://localhost/api/state?projectId=project-1'))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body.checks).toEqual({ 'outline-ready': true })
    expect(body.gen).toEqual({ f_fakultet: 'FPZG', wc_total: 1200 })
    expect(body.hist).toEqual([])
    expect(body.log).toEqual([{ t: 123, kind: 'ai_response' }])
    expect(body).not.toHaveProperty('logf')
  })
})

describe('PUT /api/state: specijalisticki i doktorski rad', () => {
  function stubWrites() {
    const written = []
    mocks.createClient.mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-1' } } }) },
      from() {
        const query = {
          select() { return query },
          eq() { return query },
          upsert(value) { written.push(value); return query },
          maybeSingle: vi.fn().mockResolvedValue({ data: { project_id: 'project-1' }, error: null }),
        }
        return query
      },
    })
    mocks.resolveOwnedProject.mockResolvedValue({ projectId: 'project-1', guestProjectId: 'guest-1' })
    return written
  }

  it.each([
    ['p', 'specialist'],
    ['r', 'doctoral'],
  ])('sprema staru oznaku %s zajedno s kanonskom vrstom %s', async (legacy, canonical) => {
    vi.stubEnv('KATEDRA_PROJECT_LOCKS_ENABLED', 'false')
    const written = stubWrites()
    const response = await PUT(request({ projectId: 'project-1', workType: legacy, topic: 'Tema' }))
    expect(response.status).toBe(200)
    expect(written.at(-1)).toMatchObject({ work_type: legacy, work_type_canonical: canonical })
  })

  it.each([
    ['specialist', 'p'],
    ['doctoral', 'r'],
  ])('klijent samo s kanonskom vrstom %s dobiva staru oznaku %s', async (canonical, legacy) => {
    vi.stubEnv('KATEDRA_PROJECT_LOCKS_ENABLED', 'false')
    const written = stubWrites()
    const response = await PUT(request({ projectId: 'project-1', workTypeCanonical: canonical, topic: 'Tema' }))
    expect(response.status).toBe(200)
    expect(written.at(-1)).toMatchObject({ work_type: legacy, work_type_canonical: canonical })
  })

  it('negativna kontrola: nepoznata stara oznaka i vrste bez sucelja se i dalje odbijaju', async () => {
    vi.stubEnv('KATEDRA_PROJECT_LOCKS_ENABLED', 'false')
    const written = stubWrites()
    expect((await PUT(request({ projectId: 'project-1', workType: 'x', topic: 'Tema' }))).status).toBe(400)
    expect((await PUT(request({ projectId: 'project-1', workTypeCanonical: 'article', topic: 'Tema' }))).status).toBe(400)
    expect(written).toEqual([])
  })
})
