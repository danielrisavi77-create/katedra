'use client'

import { selectableWorkTypes } from '@/lib/manuscript/work-type-options'
import Link from 'next/link'
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'

import { displayAcademicProfile, findAcademicUnits, listProfilesForUnit, resolveUniqueAcademicUnit, unitRuleStatus, UNIT_RULE_STATUS_LABEL, type AcademicCatalog, type AcademicUnit, type UnitRuleStatus } from '../../../lib/manuscript/academic-catalog'
import type { LegacyWorkType } from '../../../lib/manuscript/types'
import type { OnboardingInitialValues, OnboardingResult } from './onboarding-flow'
import { RequestedLengthField } from './requested-length-field'
import { RuleCoverageNotice } from './rule-coverage-notice'

const WORK_TYPES: ReadonlyArray<readonly [LegacyWorkType, string]> = selectableWorkTypes()
const MAX_OPTIONS = 6

function Arrow() {
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="square" aria-hidden="true"><path d="M4 12h15M13 6l6 6-6 6" /></svg>
}

/**
 * Mobilni početak (< 820 px): jedan zaslon umjesto petokoračnog čarobnjaka.
 * Daje isti OnboardingResult kao čarobnjak; sve ostalo (plan, projekt, Pass) ostaje nepromijenjeno.
 */
export function MobileStart({ catalog, catalogLoading, initialTip, initialValues, onComplete }: {
  catalog: AcademicCatalog | null
  catalogLoading: boolean
  initialTip?: LegacyWorkType
  initialValues?: OnboardingInitialValues
  onComplete: (result: OnboardingResult) => void
}) {
  const [institution, setInstitution] = useState(initialValues?.institution || '')
  const [unitId, setUnitId] = useState(initialValues?.unitId || '')
  const [workType, setWorkType] = useState<LegacyWorkType | null>(initialTip || initialValues?.workType || null)
  const [title, setTitle] = useState(initialValues?.title || '')
  const [suggestTopic, setSuggestTopic] = useState(false)
  const [addSources, setAddSources] = useState(Boolean(initialValues?.materials?.includes('sources')))
  const [requestedLength, setRequestedLength] = useState(initialValues?.requestedLength)
  const [lengthOpen, setLengthOpen] = useState(Boolean(initialValues?.requestedLength))
  const [chosenProfileId, setChosenProfileId] = useState(initialValues?.profileId || '')
  const [open, setOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(-1)
  const facultyId = useId()
  const listId = useId()
  const topicId = useId()
  const fieldRef = useRef<HTMLDivElement>(null)

  const options = useMemo(() => (catalog ? findAcademicUnits(catalog, institution).slice(0, MAX_OPTIONS) : []), [catalog, institution])
  const inferredUnit = useMemo(() => (catalog && !unitId ? resolveUniqueAcademicUnit(catalog, institution) : null), [catalog, institution, unitId])
  const activeUnitId = unitId || inferredUnit?.id || ''
  // Više studija za istu vrstu rada: opseg i pravila ovise o studiju, pa ga student može (ne mora) odabrati.
  const profiles = useMemo(() => (catalog && activeUnitId && workType ? listProfilesForUnit(catalog, activeUnitId, workType) : []), [catalog, activeUnitId, workType])
  const selectedProfile = profiles.length === 1 ? profiles[0] : profiles.find((profile) => profile.id === chosenProfileId)
  const statusOf = (unit: AcademicUnit): UnitRuleStatus => (catalog ? unitRuleStatus(catalog, unit.id) : 'none')

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => { if (!fieldRef.current?.contains(event.target as Node)) setOpen(false) }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [])

  const choose = (unit: AcademicUnit) => {
    setInstitution(unit.name)
    setUnitId(unit.id)
    setOpen(false)
    setActiveIndex(-1)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault(); setOpen(true)
      setActiveIndex((current) => options.length ? Math.min(current < 0 ? 0 : current + 1, options.length - 1) : -1)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault(); setOpen(true)
      setActiveIndex((current) => options.length ? Math.max(current < 0 ? options.length - 1 : current - 1, 0) : -1)
    } else if (event.key === 'Enter' && open && activeIndex >= 0 && options[activeIndex]) {
      event.preventDefault(); choose(options[activeIndex])
    } else if (event.key === 'Escape') {
      setOpen(false); setActiveIndex(-1)
    }
  }

  const submit = () => {
    if (!workType) return
    let profileId = initialValues?.profileId || ''
    let program = initialValues?.program || ''
    if (catalog && activeUnitId) {
      // Jedini ili studentov odabrani studij; inače program ostaje prazan kao u čarobnjaku (nije obavezan).
      profileId = selectedProfile?.id ?? ''
      program = selectedProfile?.label ?? ''
    }
    const topic = suggestTopic ? '' : title.trim()
    onComplete({
      startMode: 'new',
      workType,
      institution: (inferredUnit?.name || institution).trim(),
      program,
      unitId: activeUnitId,
      profileId,
      title: topic,
      mentor: initialValues?.mentor || '',
      deadline: initialValues?.deadline || '',
      importedText: '',
      currentState: topic ? 'topic' : 'no_topic',
      materials: addSources ? ['sources'] : [],
      ...(requestedLength ? { requestedLength } : {}),
    })
  }

  return (
    <main id="main-content" className="pis-ms" aria-labelledby="pis-ms-title">
      <div className="pis-ms-top">
        <Link href="/" className="pis-ms-back" aria-label="Natrag na početnu"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="square" aria-hidden="true"><path d="M20 12H5M11 6l-6 6 6 6" /></svg></Link>
        <span className="pis-ms-label">Korak 1 od 2</span>
      </div>
      <div className="pis-ms-rule" aria-hidden="true" />

      <h1 id="pis-ms-title" className="pis-ms-title pis-ms-rise">O kojem je radu riječ?</h1>

      <div ref={fieldRef} className="pis-ms-field">
        <label htmlFor={facultyId} className="pis-ms-label">Fakultet</label>
        <input
          id={facultyId}
          className="pis-ms-input"
          role="combobox"
          aria-controls={listId}
          aria-expanded={open}
          aria-autocomplete="list"
          aria-activedescendant={open && activeIndex >= 0 ? `${facultyId}-o${activeIndex}` : undefined}
          autoComplete="off"
          value={institution}
          placeholder="Upiši naziv ili kraticu, npr. FPZG"
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
          onChange={(event) => { setInstitution(event.target.value); setUnitId(''); setOpen(true); setActiveIndex(-1) }}
        />
        {open && (
          <div id={listId} role="listbox" aria-label="Fakulteti" className="pis-ms-options">
            {catalogLoading && <p className="pis-ms-hint">Učitavam popis…</p>}
            {!catalogLoading && options.length === 0 && <p className="pis-ms-hint">Nema podudaranja. Možeš zadržati vlastiti unos.</p>}
            {options.map((unit, index) => {
              const status = statusOf(unit)
              return (
                <button key={unit.id} id={`${facultyId}-o${index}`} type="button" role="option" aria-selected={activeIndex === index} className="pis-ms-option" data-status={status} onMouseDown={(event) => event.preventDefault()} onClick={() => choose(unit)}>
                  <span className="pis-ms-option-name">{unit.name}{unit.inst && <span>, {unit.inst}</span>}</span>
                  <span className="pis-ms-option-tag">{UNIT_RULE_STATUS_LABEL[status]}</span>
                </button>
              )
            })}
          </div>
        )}
      </div>

      <div className="pis-ms-field">
        <span className="pis-ms-label" id={`${facultyId}-type`}>Vrsta rada</span>
        <div className="pis-ms-tabs" role="radiogroup" aria-labelledby={`${facultyId}-type`}>
          {WORK_TYPES.map(([value, label]) => (
            <button key={value} type="button" role="radio" aria-checked={workType === value} className={workType === value ? 'is-on' : ''} onClick={() => setWorkType(value)}>{label}</button>
          ))}
        </div>
      </div>

      {profiles.length > 1 && (
        <div className="pis-ms-field">
          <label htmlFor={`${facultyId}-study`} className="pis-ms-label">Studij (neobavezno)</label>
          <select id={`${facultyId}-study`} className="pis-ms-input" value={selectedProfile?.id ?? ''} onChange={(event) => setChosenProfileId(event.target.value)}>
            <option value="">Nije odabran</option>
            {profiles.map((profile) => <option key={profile.id} value={profile.id}>{displayAcademicProfile(profile)}</option>)}
          </select>
        </div>
      )}
      {workType && activeUnitId && <RuleCoverageNotice workType={workType} unitId={activeUnitId} profileId={selectedProfile?.id} className="pis-ms-hint" short />}

      <div className="pis-ms-field">
        <label htmlFor={topicId} className="pis-ms-label">Tema</label>
        <textarea
          id={topicId}
          className="pis-ms-input pis-ms-topic"
          rows={2}
          value={suggestTopic ? '' : title}
          disabled={suggestTopic}
          placeholder={suggestTopic ? 'Prijedloge tema dobivaš nakon plana.' : 'Npr. Stavovi hrvatskih građana o socijalnoj Europi'}
          onChange={(event) => setTitle(event.target.value)}
        />
        <div className="pis-ms-links">
          <button type="button" aria-pressed={suggestTopic} onClick={() => setSuggestTopic((value) => !value)}>Predloži mi temu</button>
          <button type="button" aria-pressed={addSources} onClick={() => setAddSources((value) => !value)}>Dodaj izvore (PDF)</button>
          <button type="button" aria-expanded={lengthOpen} onClick={() => setLengthOpen((value) => !value)}>Upiši traženi opseg</button>
        </div>
        {addSources && <p className="pis-ms-hint" role="status">Izvore (PDF) učitavaš u projektu, odmah nakon plana.</p>}
        {lengthOpen && <RequestedLengthField value={requestedLength} profileId={selectedProfile?.id} onChange={setRequestedLength} />}
      </div>

      <div className="pis-ms-foot">
        <button type="button" className="pis-ms-btn" disabled={!workType} onClick={submit}>Napravi plan <Arrow /></button>
        <p className="pis-ms-note" role="status">{workType ? 'Plan je besplatan i nikamo te ne obvezuje.' : 'Odaberi vrstu rada za nastavak.'}</p>
      </div>
    </main>
  )
}
