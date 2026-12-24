'use client'

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MutableRefObject } from 'react'

import { CLOSED_TAB_COPY, storageIssue, type ManuscriptStore, type StorageIssue } from '../../../lib/manuscript/storage'
import type { ManuscriptV1 } from '../../../lib/manuscript/types'

export const LOCAL_ARCHIVE_FAILED = 'Verziju koja se zamjenjuje nije bilo moguće sačuvati na ovom uređaju, pa ništa nije promijenjeno. Preuzmi sigurnosnu kopiju pa pokušaj ponovno.'
export const OLD_VERSIONS_REMOVED = 'Na uređaju nema dovoljno mjesta. Najnoviji tekst je spremljen, a najstarije verzije iz povijesti su uklonjene. Preuzmi sigurnosnu kopiju rada.'
export const NEWER_VERSION_LOADED = 'Ovaj rad si mijenjao u drugoj kartici. Ovdje je učitana ta novija verzija.'

/** Spremanje nije prošlo jer student mora odlučiti između dvije verzije; razlog je dijalog, ne kvar pohrane. */
export class LocalConflictError extends Error {
  constructor() { super('Rad je mijenjan i u drugoj kartici.'); this.name = 'LocalConflictError' }
}

type Store = Pick<ManuscriptStore, 'save' | 'check' | 'acknowledge'>

/**
 * Sigurno spremanje rukopisa na uređaju: isti rad u dvije kartice (nikad tiho prepisivanje) i pohrana koja ne radi
 * (puna, privatni način, greška). Kartica bez svojih izmjena sama preuzima noviju verziju; kad izmjene imaju obje,
 * odlučuje student, a verzija koja gubi prvo se sprema u povijest.
 */
export function useLocalSafety({ storeRef, manuscriptRef, replace, archive }: {
  storeRef: MutableRefObject<Store | null>
  manuscriptRef: MutableRefObject<ManuscriptV1 | null>
  /**
   * Zamjena rukopisa u kartici; `expected` je verzija koju se smije zamijeniti (tipkanje u međuvremenu je zadržava).
   * `adopted` se zove samo kad je zamjena stvarno provedena: od tada izmjene nastavljaju tu verziju, pa tipkanje prije
   * prvog spremanja nije sukob.
   */
  replace: (next: ManuscriptV1, expected: ManuscriptV1, adopted: () => void) => void
  archive: (value: ManuscriptV1, label: string) => Promise<boolean>
}) {
  const [conflict, setConflict] = useState<ManuscriptV1 | null>(null)
  const [issue, setIssue] = useState<StorageIssue | null>(null)
  const [notice, setNotice] = useState('')
  const replaceRef = useRef(replace)
  const archiveRef = useRef(archive)
  useLayoutEffect(() => { replaceRef.current = replace; archiveRef.current = archive })
  const unsafe = Boolean(conflict || issue)

  const settle = useCallback((value: ManuscriptV1, outcome: { status: 'outdated' | 'conflict'; stored: ManuscriptV1 }) => {
    if (outcome.status === 'conflict') { setConflict(outcome.stored); return }
    replaceRef.current(outcome.stored, value, () => storeRef.current?.acknowledge(outcome.stored))
    setNotice(NEWER_VERSION_LOADED)
  }, [storeRef])

  /** Za autosave. Greška pohrane i sukob bacaju, da oznaka spremanja ne tvrdi da je spremljeno. */
  const save = useCallback(async (value: ManuscriptV1, leaving = false): Promise<void> => {
    const store = storeRef.current
    // Bez pohrane nema ni zapisa: šutnja bi izgledala kao da je spremljeno.
    if (!store) { setIssue('unavailable'); throw new Error('Pohrana nije dostupna.') }
    let outcome: Awaited<ReturnType<Store['save']>>
    try {
      outcome = await store.save(value, leaving ? { keepCopy: CLOSED_TAB_COPY } : {})
    } catch (error) {
      setIssue(storageIssue(error))
      throw error
    }
    setIssue(null)
    if (outcome.status === 'saved') {
      setConflict(null)
      if (outcome.evicted) setNotice(OLD_VERSIONS_REMOVED)
      return
    }
    settle(value, outcome)
    if (outcome.status === 'conflict') throw new LocalConflictError()
  }, [settle, storeRef])

  /** Je li kartica u koraku s uređajem; ako nije, odmah pokreće isti postupak kao spremanje. */
  const standing = useCallback(async (value: ManuscriptV1 | null = manuscriptRef.current): Promise<'current' | 'behind' | 'unknown'> => {
    const store = storeRef.current
    if (!store || !value) return 'unknown'
    try {
      const outcome = await store.check(value)
      if (outcome.status === 'current') return 'current'
      settle(value, outcome)
      return 'behind'
    } catch { return 'unknown' }
  }, [manuscriptRef, settle, storeRef])

  const resolve = useCallback(async (choice: 'other' | 'mine') => {
    const mine = manuscriptRef.current
    const store = storeRef.current
    if (!conflict || !mine || !store) return
    const kept = choice === 'other'
      ? await archiveRef.current(mine, 'Verzija iz ove kartice (zamijenjena verzijom iz druge)')
      : await archiveRef.current(conflict, 'Verzija iz druge kartice (zamijenjena verzijom iz ove)')
    if (!kept) { setNotice(LOCAL_ARCHIVE_FAILED); return }
    setNotice('')
    if (choice === 'other') {
      replaceRef.current(conflict, mine, () => store.acknowledge(conflict))
      setConflict(null)
      return
    }
    store.acknowledge(conflict)
    // Ako je druga kartica u međuvremenu spremila još nešto, ovo je novi sukob, a ne prepisivanje.
    await save(mine).catch(() => undefined)
  }, [conflict, manuscriptRef, save, storeRef])

  useEffect(() => {
    if (!unsafe) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault() }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [unsafe])

  return { conflict, issue, notice, save, standing, resolve, reportIssue: setIssue, dismissNotice: useCallback(() => setNotice(''), []), dismissIssue: useCallback(() => setIssue(null), []) }
}
