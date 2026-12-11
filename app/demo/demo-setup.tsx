'use client'

import { useEffect, useId, useMemo, useState } from 'react'

import {
  createAcademicCatalog,
  displayAcademicProfile,
  listProfilesForUnit,
  unitRuleStatus,
  UNIT_RULE_STATUS_LABEL,
  type AcademicCatalog,
  type AcademicProfile,
  type AcademicUnit,
} from '../../lib/manuscript/academic-catalog'
import type { LegacyWorkType } from '../../lib/manuscript/types'
import { DEMO_TOPIC_MAX, DEMO_WORK_TYPES, demoTitle } from './demo-model'

export interface DemoChoice {
  topic: string
  workType: LegacyWorkType
  unit: AcademicUnit
  profile: AcademicProfile | null
}

/** Isti izvor kataloga kao onboarding u /pisi: javni paket /katedra-pack.json. */
export async function loadDemoCatalog(fetcher: typeof fetch = fetch): Promise<AcademicCatalog> {
  const response = await fetcher('/katedra-pack.json', { cache: 'force-cache' })
  if (!response.ok) throw new Error('catalog')
  return createAcademicCatalog(await response.json())
}

export function DemoSetup({ busy, error, onCreate, loadCatalog = loadDemoCatalog, resume }: {
  busy: boolean
  error: string
  onCreate: (choice: DemoChoice) => void
  loadCatalog?: () => Promise<AcademicCatalog>
  /** Zadnji demo projekt na ovom pregledniku, npr. nakon kupnje Passa za njega. */
  resume?: { title: string; onResume: () => void }
}) {
  const [catalog, setCatalog] = useState<AcademicCatalog | null>(null)
  const [catalogState, setCatalogState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [attempt, setAttempt] = useState(0)
  const [unitId, setUnitId] = useState('')
  const [workType, setWorkType] = useState<LegacyWorkType>('z')
  const [profileId, setProfileId] = useState('')
  const [topic, setTopic] = useState('')
  const ids = useId()

  useEffect(() => {
    let alive = true
    loadCatalog()
      .then((value) => { if (alive) { setCatalog(value); setCatalogState('ready') } })
      .catch(() => { if (alive) { setCatalog(null); setCatalogState('error') } })
    return () => { alive = false }
  }, [loadCatalog, attempt])

  const units = useMemo(() => catalog ? [...catalog.units].sort((a, b) => a.name.localeCompare(b.name, 'hr')) : [], [catalog])
  const unit = units.find((item) => item.id === unitId) || null
  const profiles = useMemo(() => catalog && unitId ? listProfilesForUnit(catalog, unitId, workType) : [], [catalog, unitId, workType])
  const profile = profiles.find((item) => item.id === profileId) || null
  const cleanTopic = topic.replace(/\s+/g, ' ').trim()
  const needsProfile = profiles.length > 0
  const ready = Boolean(unit) && cleanTopic.length >= 3 && (!needsProfile || Boolean(profile))

  const submit = () => {
    if (!unit || !ready || busy) return
    onCreate({ topic: cleanTopic, workType, unit, profile })
  }

  return (
    <form className="demo-setup" aria-labelledby={`${ids}-title`} onSubmit={(event) => { event.preventDefault(); submit() }}>
      <h2 id={`${ids}-title`}>Postavke demonstracije</h2>

      {resume && (
        <div className="demo-resume">
          <p className="demo-hint">Zadnji demo projekt: <span className="demo-reading">{resume.title}</span>. Pass kupljen za njega ostaje na tom projektu.</p>
          <div className="demo-actions">
            <button type="button" className="demo-btn" disabled={busy} onClick={resume.onResume}>Nastavi demo projekt</button>
          </div>
        </div>
      )}

      {catalogState === 'loading' && <p role="status">Učitavam popis fakulteta.</p>}
      {catalogState === 'error' && (
        <div className="demo-notice" role="alert">
          <p>Popis fakulteta nije učitan.</p>
          <button type="button" className="demo-btn" onClick={() => { setCatalogState('loading'); setAttempt((value) => value + 1) }}>Pokušaj ponovno</button>
        </div>
      )}

      {catalogState === 'ready' && (
        <>
          <div className="demo-field">
            <label className="demo-label" htmlFor={`${ids}-unit`}>Fakultet</label>
            <select id={`${ids}-unit`} value={unitId} onChange={(event) => { setUnitId(event.target.value); setProfileId('') }}>
              <option value="">Odaberi fakultet</option>
              {units.map((item) => (
                <option key={item.id} value={item.id}>{`${item.name} (${UNIT_RULE_STATUS_LABEL[unitRuleStatus(catalog as AcademicCatalog, item.id)]})`}</option>
              ))}
            </select>
          </div>

          <fieldset className="demo-field demo-work-types">
            <legend className="demo-label">Vrsta rada</legend>
            {DEMO_WORK_TYPES.map((item) => (
              <label key={item.value} className="demo-radio">
                <input type="radio" name={`${ids}-work`} value={item.value} checked={workType === item.value} onChange={() => { setWorkType(item.value); setProfileId('') }} />
                {item.label}
              </label>
            ))}
          </fieldset>

          <div className="demo-field">
            <label className="demo-label" htmlFor={`${ids}-profile`}>Studij</label>
            <select id={`${ids}-profile`} value={profileId} disabled={!unitId || profiles.length === 0} onChange={(event) => setProfileId(event.target.value)}>
              <option value="">{!unitId ? 'Prvo odaberi fakultet' : profiles.length === 0 ? 'Nema profila za ovu vrstu rada' : 'Odaberi studij'}</option>
              {profiles.map((item) => <option key={item.id} value={item.id}>{displayAcademicProfile(item)}</option>)}
            </select>
            {unitId && profiles.length === 0 && (
              <p className="demo-hint" role="note">Za ovu vrstu rada fakultet nema profila pravila u paketu. Rad se piše prema općim pravilima struke, ne prema pravilima ovog fakulteta.</p>
            )}
          </div>

          <div className="demo-field">
            <label className="demo-label" htmlFor={`${ids}-topic`}>Tema rada</label>
            <input id={`${ids}-topic`} value={topic} maxLength={DEMO_TOPIC_MAX} autoComplete="off" onChange={(event) => setTopic(event.target.value)} />
            {cleanTopic && <p className="demo-hint">Naziv projekta na računu: <span className="demo-reading">{demoTitle(cleanTopic)}</span></p>}
          </div>

          {error && <p className="demo-error" role="alert">{error}</p>}

          <div className="demo-actions">
            <button type="submit" className="demo-btn is-primary" disabled={!ready || busy}>{busy ? 'Stvaram projekt' : 'Stvori demo projekt'}</button>
          </div>
        </>
      )}
    </form>
  )
}
