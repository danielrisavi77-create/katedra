'use client'

import { useId, useMemo, useRef, useState, type ReactNode } from 'react'

import { noDataOptions } from '../../../../lib/academic/data-need'
import { analyzeStudentTable, AnalysisError, smallGroups, type AnalysisRequest, type ScaleChoice, type VariableChoice } from '../../../../lib/empirical/data/analyze'
import { personalValue, reviewColumns, VARIABLE_KIND_LABEL, withoutColumns, type ColumnReview, type VariableKind } from '../../../../lib/empirical/data/columns'
import { analysisLines, cleanInstrument, parseStudentData, studentResults, type ScaleInstrument, type StudentDataV1, type StudentResults } from '../../../../lib/empirical/data/student-data'
import { DataFileError, isBlank, parseTextTable, readDataFile, type RawTable, type SheetTable } from '../../../../lib/empirical/data/table'
import { chartSvg } from '../../../../lib/manuscript/charts'
import { FocusTrap } from '../focus-trap'
import './student-data.css'

type Step = 'pitanje' | 'nemam' | 'unos' | 'osobno' | 'stupci' | 'pitanja' | 'rezultati'
type Column = VariableChoice & { review: ColumnReview; treatCode: boolean }

const PROGRESS: ReadonlyArray<readonly [Step, string]> = [['unos', 'Tablica'], ['stupci', 'Stupci'], ['pitanja', 'Pitanja'], ['rezultati', 'Rezultati']]
const QUESTION_TYPES: ReadonlyArray<readonly [AnalysisRequest['type'], string]> = [['odnos', 'Povezanost ili razlika'], ['promjena', 'Promjena prije i poslije'], ['predvidanje', 'Predviđanje (regresija)']]

const columnsOf = (table: RawTable): Column[] => reviewColumns(table).map((review) => ({ index: review.index, label: review.header, kind: review.suggested, review, missingCode: review.missingCode, treatCode: review.missingCode !== null }))
const messageOf = (error: unknown, fallback: string) => (error instanceof DataFileError || error instanceof AnalysisError ? error.message : fallback)

export function StudentDataDialog({ current, profileId, calculation = false, continues = false, onSave, onClose }: {
  /** Prijašnji odgovor; s rezultatima se otvara na njihovu pregledu. */
  current?: StudentDataV1
  profileId?: string
  /** Tehnika: ponudi rad s proračunom umjesto mjerenja. */
  calculation?: boolean
  /** Spremanje nastavlja na izradu plana, pa to kaže i gumb. */
  continues?: boolean
  onSave: (data: StudentDataV1) => void
  onClose: () => void
}) {
  const [step, setStep] = useState<Step>(studentResults({ studentData: current }) ? 'rezultati' : 'pitanje')
  const [sheets, setSheets] = useState<SheetTable[]>([])
  const [pasted, setPasted] = useState('')
  const [table, setTable] = useState<RawTable | null>(null)
  const [columns, setColumns] = useState<Column[]>([])
  const [notPeople, setNotPeople] = useState<string[]>([])
  const [unit, setUnit] = useState('ispitanik')
  const [origin, setOrigin] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [scales, setScales] = useState<ScaleChoice[]>([])
  const [requests, setRequests] = useState<AnalysisRequest[]>([])
  const [results, setResults] = useState<StudentResults | null>(studentResults({ studentData: current }))
  const [hidden, setHidden] = useState<string[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const titleId = useId()
  const bodyRef = useRef<HTMLDivElement>(null)
  const options = noDataOptions(profileId)

  const go = (next: Step) => { setError(''); setStep(next); bodyRef.current?.scrollTo?.({ top: 0 }) }
  const save = (data: Omit<StudentDataV1, 'schemaVersion' | 'at'>) => {
    const parsed = parseStudentData(JSON.parse(JSON.stringify({ schemaVersion: 1, at: new Date().toISOString(), ...data })))
    if (parsed) onSave(parsed)
    else setError('Rezultate nije moguće spremiti: u nazivima ili opisu možda stoji osobni podatak (e-pošta, telefon, OIB), ili ima previše varijabli. Provjeri stupce.')
  }

  const personal = columns.filter((column) => column.review.personal.length && !(column.review.personal.every((kind) => kind === 'ime') && notPeople.includes(column.review.header)))

  const load = (next: RawTable) => {
    const reviewed = columnsOf(next)
    setTable(next); setColumns(reviewed); setNotPeople([]); setScales([]); setRequests([]); setConfirmed(false); setResults(null); setHidden([])
    setSheets([]); setPasted('')
    go(reviewed.some((column) => column.review.personal.length) ? 'osobno' : 'stupci')
  }
  const onFile = async (file: File | undefined) => {
    if (!file) return
    setBusy(true); setError('')
    try {
      const read = await readDataFile(file)
      if (read.length === 1) load(read[0].table)
      else setSheets(read)
    } catch (reason) {
      setError(messageOf(reason, 'Datoteku nije moguće pročitati. Spremi je kao .xlsx ili .csv pa pokušaj ponovno.'))
    } finally { setBusy(false) }
  }
  const onPaste = () => { try { load(parseTextTable(pasted)) } catch (reason) { setError(messageOf(reason, 'Tablicu nije moguće pročitati.')) } }
  const removePersonal = () => {
    if (!table) return
    const next = withoutColumns(table, new Set(personal.map((column) => column.index)))
    if (!next.header.length) { setTable(null); setColumns([]); setError('Nakon uklanjanja nije ostao nijedan stupac. Učitaj tablicu s odgovorima ili mjerenjima.'); setStep('unos'); return }
    setTable(next)
    setColumns(columnsOf(next))
    go('stupci')
  }
  const change = (index: number, patch: Partial<Column>) => { setConfirmed(false); setColumns((list) => list.map((column) => (column.index === index ? { ...column, ...patch } : column))) }
  const setDecimal = (decimal: ',' | '.') => { if (!table) return; const next = { ...table, decimal }; setTable(next); setColumns(columnsOf(next)); setConfirmed(false) }

  const used = columns.filter((column) => column.kind !== 'izostavi')
  const numeric = used.filter((column) => column.kind !== 'kategorija')
  // Naziv stupca se smije promijeniti i nakon postavljenog pitanja: pitanje koje više nema varijablu ispada.
  const names = [...used.map((column) => ({ label: column.label.replace(/\s+/g, ' ').trim(), numeric: column.kind !== 'kategorija' })), ...scales.filter((scale) => scale.label.trim()).map((scale) => ({ label: scale.label.trim(), numeric: true }))]
  const labels = new Set(names.map((item) => item.label))
  const complete = (request: AnalysisRequest) => (request.type === 'odnos' ? [request.a, request.b] : request.type === 'promjena' ? [request.before, request.after] : [request.outcome, ...request.predictors]).every((label) => labels.has(label)) && (request.type !== 'predvidanje' || request.predictors.length > 0)

  const toQuestions = () => {
    const label = used.find((column) => { const kind = personalValue(column.label); return kind && kind !== 'ime' })
    if (label) { setError(`Naziv "${label.label}" sadrži osobni podatak. Promijeni ga.`); return }
    if (new Set(used.map((column) => column.label.trim().toLocaleLowerCase('hr'))).size !== used.length || used.some((column) => !column.label.trim())) { setError('Svaki stupac treba svoj naziv, bez ponavljanja.'); return }
    go('pitanja')
  }
  const calculate = async () => {
    if (!table) return
    if (requests.some((request) => !complete(request))) { setError('Dovrši ili ukloni pitanje koje nema odabrane varijable.'); return }
    setBusy(true); setError('')
    try {
      const next = await analyzeStudentTable({
        table, unit, origin, requests,
        // Podaci o ljestvici upisuju se uz rezultate; ponovni izračun ih ne smije izgubiti.
        scales: scales.map((scale) => { const instrument = results?.variables.find((item) => item.label === scale.label.trim())?.instrument; return instrument ? { ...scale, instrument } : scale }),
        variables: columns.map(({ index, label, kind, unit: measure, labels: names, missingCode, treatCode }) => ({ index, label, kind, unit: measure, labels: names, missingCode: treatCode ? missingCode : null })),
      })
      setResults(next); setHidden([])
      go('rezultati')
    } catch (reason) {
      setError(messageOf(reason, 'Izračun nije uspio. Provjeri vrste stupaca pa pokušaj ponovno.'))
    } finally { setBusy(false) }
  }

  const at = PROGRESS.findIndex(([key]) => key === (step === 'osobno' ? 'unos' : step))
  const saveLabel = continues ? 'Spremi i napravi plan' : 'Spremi'

  let title = 'Imaš li podatke?'
  let body: ReactNode
  let actions: ReactNode = null
  if (step === 'pitanje') {
    body = <>
      <p>Ovakav rad obično ima vlastito istraživanje, mjerenje ili obradu podataka. O odgovoru ovisi kakav će biti plan.</p>
      <div className="pod-choices">
        <button type="button" onClick={() => go('unos')}><strong>Imam</strong><span>CSV, Excel ili zalijepljena tablica. Program ih obradi, a rad dobije stvarne rezultate.</span></button>
        <button type="button" onClick={() => save({ status: 'prikupit_cu' })}><strong>Prikupit ću ih</strong><span>Dobiješ plan istraživanja i mjesta za rezultate. Podatke dodaš kasnije, na istom mjestu.</span></button>
        <button type="button" onClick={() => go('nemam')}><strong>Nemam</strong><span>Rad koji ne traži vlastite podatke, ako ga tvoj fakultet dopušta.</span></button>
      </div>
    </>
  } else if (step === 'nemam') {
    title = 'Rad bez vlastitih podataka'
    body = <>
      {options.review === 'zabranjen'
        ? <p role="note">Tvoj fakultet traži vlastito istraživanje. {options.source}. Zato pregledni rad ovdje nije ponuđen.</p>
        : <p>{options.review === 'dopusten' ? `Tvoj fakultet dopušta pregledni rad. ${options.source}.` : 'Dopušta li tvoj fakultet pregledni rad nije potvrđeno. Prije nego kreneš, provjeri s mentorom.'}</p>}
      <div className="pod-choices">
        {options.review !== 'zabranjen' && <button type="button" onClick={() => save({ status: 'nemam', alternative: 'pregled' })}><strong>Pregledni rad</strong><span>Odgovor na pitanje iz postojeće literature, bez ankete i mjerenja.</span></button>}
        {calculation && <button type="button" onClick={() => save({ status: 'nemam', alternative: 'proracun' })}><strong>Proračun ili računski primjer</strong><span>Bez vlastitog mjerenja: ulazni podaci dolaze iz izvora i norma ili su označeni kao pretpostavka.</span></button>}
        {options.caseStudy && <button type="button" onClick={() => save({ status: 'nemam', alternative: 'prikaz_slucaja' })}><strong>Prikaz slučaja</strong><span>Trebaš stvaran slučaj bez osobnih podataka, pristanak i odobrenje etičkog povjerenstva. Slučaj se ne izmišlja.</span></button>}
        {options.review === 'zabranjen' && <button type="button" onClick={() => save({ status: 'prikupit_cu' })}><strong>Prikupit ću podatke</strong><span>Dobiješ plan istraživanja, a podatke dodaš kasnije.</span></button>}
      </div>
    </>
    actions = <button type="button" className="pod-btn" onClick={() => go('pitanje')}>Natrag</button>
  } else if (step === 'unos') {
    title = 'Dodaj tablicu'
    body = <>
      <p>Jedan redak je jedan ispitanik ili mjerenje, a prvi redak su nazivi stupaca. Tablica se čita samo u ovom pregledniku: ne šalje se i ne sprema.</p>
      <label className="pod-file"><strong>{busy ? 'Čitam datoteku' : 'Odaberi datoteku'}</strong><span>.xlsx ili .csv, do 5 MB</span><input type="file" accept=".csv,.tsv,.txt,.xlsx" disabled={busy} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; void onFile(file) }} /></label>
      {sheets.length > 1 && <fieldset className="pod-field"><legend>Koji list sadrži podatke?</legend><div className="pod-row">{sheets.map((sheet) => <button type="button" className="pod-btn" key={sheet.name} onClick={() => load(sheet.table)}>{sheet.name} ({sheet.table.rows.length})</button>)}</div></fieldset>}
      <label className="pod-field">Ili zalijepi tablicu<textarea rows={5} value={pasted} onChange={(event) => setPasted(event.target.value)} placeholder={'spol\tdob\tocjena\nž\t21\t4'} /></label>
    </>
    actions = <><button type="button" className="pod-btn" onClick={() => go('pitanje')}>Natrag</button><button type="button" className="pod-btn is-primary" disabled={!pasted.trim() || busy} onClick={onPaste}>Učitaj zalijepljeno</button></>
  } else if (step === 'osobno') {
    title = 'Ukloni osobne podatke'
    body = <>
      <p>Ovi stupci mogu otkriti ispitanike. U rad ne smiju, pa ih treba ukloniti prije nastavka. Tvoja datoteka ostaje kakva jest.</p>
      <ul className="pod-list">{personal.map((column) => <li key={column.review.header}><span><strong>{column.review.header}</strong><small>{column.review.personal.join(', ')}</small></span>
        {column.review.personal.every((kind) => kind === 'ime') && <button type="button" className="pod-link" onClick={() => { setNotPeople((list) => [...list, column.review.header]); if (personal.length === 1) go('stupci') }}>Ovo nisu osobe</button>}</li>)}</ul>
    </>
    actions = <><button type="button" className="pod-btn" onClick={() => go('unos')}>Druga tablica</button><button type="button" className="pod-btn is-primary" onClick={removePersonal}>Ukloni {personal.length === 1 ? 'stupac' : 'stupce'}</button></>
  } else if (step === 'stupci' && table) {
    title = 'Što znači koji stupac?'
    body = <>
      <p className="pod-count"><b>{table.rows.length}</b> redaka, <b>{table.header.length}</b> stupaca, u rad ulazi <b>{used.length}</b>. Ispravi što je krivo prepoznato.</p>
      <div className="pod-grid">
        <label className="pod-field">Jedan redak je<input value={unit} maxLength={60} onChange={(event) => { setUnit(event.target.value); setConfirmed(false) }} /></label>
        <label className="pod-field">Kako i kada su prikupljeni? (neobavezno)<input value={origin} maxLength={600} placeholder="npr. online anketa, svibanj 2026." onChange={(event) => setOrigin(event.target.value)} /></label>
      </div>
      {columns.some((column) => column.review.ambiguousNumbers) && <fieldset className="pod-field pod-ask"><legend>Što znači točka ili zarez u brojevima poput 1.234?</legend><div className="pod-row"><button type="button" className="pod-btn" onClick={() => setDecimal(',')}>Decimale piše zarez</button><button type="button" className="pod-btn" onClick={() => setDecimal('.')}>Decimale piše točka</button></div></fieldset>}
      <div className="pod-columns">{columns.map((column) => <ColumnCard key={column.index} column={column} onChange={(patch) => change(column.index, patch)} />)}</div>
      <label className="pod-check"><input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} /> Nazivi, vrste i značenje odgovora su točni.</label>
    </>
    actions = <><button type="button" className="pod-btn" onClick={() => go('unos')}>Druga tablica</button><button type="button" className="pod-btn is-primary" disabled={!confirmed || !used.length} onClick={toQuestions}>Dalje</button></>
  } else if (step === 'pitanja') {
    title = 'Što želiš saznati?'
    body = <>
      <p>Opis svake varijable računa se uvijek. Ovdje dodaj usporedbe, a program bira prikladan test i kaže zašto. Dodaj samo ono što tvoje pitanje traži: s mnogo testova neki će ispasti značajan i slučajno.</p>
      {requests.map((request, index) => <QuestionRow key={index} number={index + 1} request={request} names={names} onChange={(next) => setRequests((list) => list.map((item, i) => (i === index ? next : item)))} onRemove={() => setRequests((list) => list.filter((_, i) => i !== index))} />)}
      <button type="button" className="pod-btn" disabled={names.length < 2 || requests.length >= 12} onClick={() => setRequests((list) => [...list, { type: 'odnos', a: '', b: '' }])}>Dodaj usporedbu</button>
      {numeric.length >= 2 && <details className="pod-details"><summary>Imam upitnik s ljestvicom</summary>
        <p>Više tvrdnji koje mjere isto spaja se u jedan rezultat (prosjek), uz provjeru pouzdanosti (Cronbachova alfa).</p>
        {scales.map((scale, index) => <ScaleRow key={index} scale={scale} columns={numeric} onChange={(next) => setScales((list) => list.map((item, i) => (i === index ? next : item)))} onRemove={() => setScales((list) => list.filter((_, i) => i !== index))} />)}
        <button type="button" className="pod-btn" onClick={() => setScales((list) => [...list, { label: '', items: [], min: 1, max: 5 }])}>Dodaj ljestvicu</button>
      </details>}
    </>
    actions = <><button type="button" className="pod-btn" onClick={() => go('stupci')}>Natrag</button><button type="button" className="pod-btn is-primary" disabled={busy} onClick={() => void calculate()}>{busy ? 'Računam' : 'Izračunaj'}</button></>
  } else if (results) {
    title = 'Rezultati iz tvojih podataka'
    const small = smallGroups(results)
    body = <>
      <p className="pod-count">N = <b>{results.n}</b>, varijabli <b>{results.variables.length}</b>. Samo ove brojke i prikazi ulaze u rad.{!table && ' Za promjenu ponovno učitaj tablicu.'}</p>
      {small.length > 0 && <p className="pod-ask" role="note">Vrlo male skupine mogu otkriti osobu: {small.slice(0, 5).join('; ')}. Razmisli o spajanju: u koraku Stupci daj dvjema skupinama isti naziv.</p>}
      {results.variables.some((item) => item.kind === 'ljestvica') && <section aria-label="Podaci o ljestvicama"><h3>Odakle je ljestvica?</h3>
        <p>Metodologija mora reći čija je ljestvica i kako glasi jedna tvrdnja. Što ovdje ostaviš prazno, u radu ostaje označeno za dopunu. Izvor ljestvice dodaj i na popis izvora.</p>
        {results.variables.map((item, index) => item.kind === 'ljestvica' && <InstrumentFields key={item.label} label={item.label} value={item.instrument} onChange={(instrument) => setResults({ ...results, variables: results.variables.map((other, i) => (i === index ? { ...other, instrument } : other)) })} />)}
      </section>}
      <div className="pod-results">{results.analyses.filter((item) => item.id !== 'uzorak').map((analysis) => <details key={analysis.id} open={analysis.id.startsWith('A')}><summary>{analysis.title}</summary>{analysis.reason && <p>{analysis.reason}</p>}<ul>{analysisLines(analysis, results).map((line, index) => <li key={index}>{line}</li>)}</ul></details>)}</div>
      {results.displays.length > 0 && <><h3>Tablice i grafikoni u radu</h3>
        {results.displays.map((display) => <figure className="pod-display" key={display.id} data-off={hidden.includes(display.id) || undefined}>
          <label className="pod-check"><input type="checkbox" checked={!hidden.includes(display.id)} onChange={(event) => setHidden((list) => (event.target.checked ? list.filter((id) => id !== display.id) : [...list, display.id]))} /> {display.kind === 'tablica' ? 'Tablica' : 'Grafikon'}: {display.caption}</label>
          {!hidden.includes(display.id) && (display.kind === 'grafikon'
            // eslint-disable-next-line @next/next/no-img-element
            ? <img alt={display.caption} src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(chartSvg({ caption: display.caption, source: display.source, kind: display.chart ?? 'stupci', rows: display.rows }))}`} />
            : <div className="pod-scroll" tabIndex={0} role="region" aria-label={`Tablica: ${display.caption}`}><table><thead><tr>{display.rows[0].map((cell, i) => <th key={i} scope="col">{cell}</th>)}</tr></thead><tbody>{display.rows.slice(1).map((row, i) => <tr key={i}>{row.map((cell, j) => (j ? <td key={j}>{cell}</td> : <th key={j} scope="row">{cell}</th>))}</tr>)}</tbody></table></div>)}
        </figure>)}</>}
    </>
    actions = <>
      <button type="button" className="pod-btn" onClick={() => go(table ? 'pitanja' : 'unos')}>{table ? 'Natrag' : 'Nova tablica'}</button>
      <button type="button" className="pod-btn is-primary" onClick={() => save({ status: 'imam', results: { ...results, variables: results.variables.map(({ instrument, ...item }) => { const clean = cleanInstrument(instrument); return clean ? { ...item, instrument: clean } : item }), displays: results.displays.filter((display) => !hidden.includes(display.id)) } })}>{saveLabel}</button>
    </>
  }

  return (
    <div className="pod-backdrop">
      <FocusTrap onEscape={onClose}>
        <div className="pod-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} data-step={step}>
          <header><h2 id={titleId}>{title}</h2><button type="button" className="pod-close" aria-label="Zatvori" onClick={onClose}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg></button></header>
          {at >= 0 && <ol className="pod-steps" aria-label="Koraci">{PROGRESS.map(([key, name], index) => <li key={key} data-done={index < at || undefined} aria-current={index === at ? 'step' : undefined}>{name}</li>)}</ol>}
          <div className="pod-body" ref={bodyRef}>{body}</div>
          {error && <p className="pod-error" role="alert">{error}</p>}
          {actions && <footer>{actions}</footer>}
        </div>
      </FocusTrap>
    </div>
  )
}

function ColumnCard({ column, onChange }: { column: Column; onChange: (patch: Partial<Column>) => void }) {
  const { review } = column
  const isNumeric = review.min !== null
  const facts = [
    `${review.valid} ${isNumeric ? 'brojeva' : 'odgovora'}`,
    review.missing ? `${review.missing} praznih` : 'bez praznina',
    ...(review.notNumeric ? [`${review.notNumeric} nije broj, pa se preskače`] : []),
    ...(isNumeric ? [`od ${String(review.min).replace('.', ',')} do ${String(review.max).replace('.', ',')}`] : []),
  ].join(', ')
  // Brojčane oznake traže značenje odmah; tekstualni odgovori već govore sami za sebe.
  const levels = <div className="pod-levels">{review.levels.filter((level) => !isBlank(level) && !(column.treatCode && level === String(review.missingCode))).map((level) => <label key={level} className="pod-field">{level} znači<input value={column.labels?.[level] ?? ''} maxLength={120} placeholder={level} onChange={(event) => onChange({ labels: { ...column.labels, [level]: event.target.value } })} /></label>)}</div>
  return (
    <section className="pod-column" data-off={column.kind === 'izostavi' || undefined} aria-label={`Stupac ${review.header}`}>
      <div className="pod-grid">
        <label className="pod-field">{`Naziv (u tablici: ${review.header})`}<input value={column.label} maxLength={120} disabled={column.kind === 'izostavi'} onChange={(event) => onChange({ label: event.target.value })} /></label>
        <label className="pod-field">Vrsta<select value={column.kind} disabled={review.personal.some((kind) => kind !== 'ime')} onChange={(event) => onChange({ kind: event.target.value as VariableKind })}>
          {(Object.keys(VARIABLE_KIND_LABEL) as VariableKind[]).filter((kind) => (kind !== 'broj' && kind !== 'redoslijed') || isNumeric).map((kind) => <option key={kind} value={kind}>{VARIABLE_KIND_LABEL[kind]}</option>)}
        </select></label>
      </div>
      <p className="pod-facts">{facts}.{review.note && column.kind === 'izostavi' ? ` ${review.note}` : ''}</p>
      {column.kind === 'broj' && <label className="pod-field pod-short">Jedinica (neobavezno)<input value={column.unit ?? ''} maxLength={40} placeholder="npr. h, mm, %" onChange={(event) => onChange({ unit: event.target.value })} /></label>}
      {review.missingCode !== null && column.kind !== 'izostavi' && <label className="pod-check"><input type="checkbox" checked={column.treatCode} onChange={(event) => onChange({ treatCode: event.target.checked })} /> Vrijednost {review.missingCode} znači da nema odgovora.</label>}
      {column.kind === 'kategorija' && (isNumeric ? levels : <details><summary>Preimenuj ili spoji odgovore</summary>{levels}</details>)}
    </section>
  )
}

function InstrumentFields({ label, value = {}, onChange }: { label: string; value?: ScaleInstrument; onChange: (value: ScaleInstrument) => void }) {
  const set = (key: keyof ScaleInstrument) => (event: { target: { value: string } }) => onChange({ ...value, [key]: event.target.value })
  return (
    <fieldset className="pod-question"><legend>{label}</legend>
      <label className="pod-field">Naziv izvorne ljestvice<input value={value.name ?? ''} maxLength={200} placeholder="npr. Ljestvica akademske prokrastinacije" onChange={set('name')} /></label>
      <div className="pod-grid"><label className="pod-field">Autor<input value={value.author ?? ''} maxLength={200} placeholder="prezime autora ili vlastita izrada" onChange={set('author')} /></label><label className="pod-field">Godina<input value={value.year ?? ''} maxLength={20} inputMode="numeric" onChange={set('year')} /></label></div>
      <label className="pod-field">Primjer jedne tvrdnje<input value={value.example ?? ''} maxLength={300} onChange={set('example')} /></label>
    </fieldset>
  )
}

interface Name { label: string; numeric: boolean }

function VariableSelect({ label, value, names, onChange }: { label: string; value: string; names: readonly Name[]; onChange: (value: string) => void }) {
  return <label className="pod-field">{label}<select value={names.some((item) => item.label === value) ? value : ''} onChange={(event) => onChange(event.target.value)}><option value="">Odaberi</option>{names.map((item) => <option key={item.label} value={item.label}>{item.label}</option>)}</select></label>
}

function QuestionRow({ number, request, names, onChange, onRemove }: { number: number; request: AnalysisRequest; names: readonly Name[]; onChange: (request: AnalysisRequest) => void; onRemove: () => void }) {
  const numeric = useMemo(() => names.filter((item) => item.numeric), [names])
  const empty = (type: AnalysisRequest['type']): AnalysisRequest => (type === 'odnos' ? { type, a: '', b: '' } : type === 'promjena' ? { type, before: '', after: '' } : { type, outcome: '', predictors: [] })
  return (
    <fieldset className="pod-question"><legend>Usporedba {number}</legend>
      <label className="pod-field">Vrsta<select value={request.type} onChange={(event) => onChange(empty(event.target.value as AnalysisRequest['type']))}>{QUESTION_TYPES.map(([type, label]) => <option key={type} value={type}>{label}</option>)}</select></label>
      {request.type === 'odnos' && <div className="pod-grid"><VariableSelect label="Što uspoređuješ" value={request.a} names={names} onChange={(a) => onChange({ ...request, a })} /><VariableSelect label="Prema čemu" value={request.b} names={names.filter((item) => item.label !== request.a)} onChange={(b) => onChange({ ...request, b })} /></div>}
      {request.type === 'promjena' && <div className="pod-grid"><VariableSelect label="Prije" value={request.before} names={numeric} onChange={(before) => onChange({ ...request, before })} /><VariableSelect label="Poslije" value={request.after} names={numeric.filter((item) => item.label !== request.before)} onChange={(after) => onChange({ ...request, after })} /></div>}
      {request.type === 'predvidanje' && <><VariableSelect label="Što predviđaš" value={request.outcome} names={numeric} onChange={(outcome) => onChange({ ...request, outcome, predictors: request.predictors.filter((item) => item !== outcome) })} />
        <div className="pod-checks" role="group" aria-label="Pomoću čega">{names.filter((item) => item.label !== request.outcome).map((item) => <label className="pod-check" key={item.label}><input type="checkbox" checked={request.predictors.includes(item.label)} onChange={(event) => onChange({ ...request, predictors: event.target.checked ? [...request.predictors, item.label] : request.predictors.filter((label) => label !== item.label) })} /> {item.label}</label>)}</div></>}
      <button type="button" className="pod-link" onClick={onRemove}>Ukloni usporedbu {number}</button>
    </fieldset>
  )
}

function ScaleRow({ scale, columns, onChange, onRemove }: { scale: ScaleChoice; columns: readonly Column[]; onChange: (scale: ScaleChoice) => void; onRemove: () => void }) {
  const reversed = scale.reversed ?? []
  return (
    <fieldset className="pod-question"><legend>Ljestvica</legend>
      <label className="pod-field">Naziv<input value={scale.label} maxLength={120} placeholder="npr. Zadovoljstvo poslom" onChange={(event) => onChange({ ...scale, label: event.target.value })} /></label>
      <div className="pod-grid pod-range"><label className="pod-field">Najniži mogući odgovor<input type="number" value={scale.min} onChange={(event) => onChange({ ...scale, min: Number(event.target.value) })} /></label><label className="pod-field">Najviši mogući odgovor<input type="number" value={scale.max} onChange={(event) => onChange({ ...scale, max: Number(event.target.value) })} /></label></div>
      <div className="pod-checks" role="group" aria-label="Tvrdnje u ljestvici">{columns.map((column) => { const on = scale.items.includes(column.index); return <div key={column.index}>
        <label className="pod-check"><input type="checkbox" checked={on} onChange={(event) => onChange({ ...scale, items: event.target.checked ? [...scale.items, column.index] : scale.items.filter((item) => item !== column.index), reversed: reversed.filter((item) => item !== column.index) })} /> {column.label}</label>
        {on && <label className="pod-check pod-sub"><input type="checkbox" checked={reversed.includes(column.index)} onChange={(event) => onChange({ ...scale, reversed: event.target.checked ? [...reversed, column.index] : reversed.filter((item) => item !== column.index) })} /> obrnuto bodovana ({column.label})</label>}
      </div> })}</div>
      <button type="button" className="pod-link" onClick={onRemove}>Ukloni ljestvicu</button>
    </fieldset>
  )
}
