'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'

import { createClient } from '../../lib/supabase/client'
import { createCloudSyncClient, SyncUnavailableError } from '../../lib/manuscript/cloud-sync'
import { deviceProjectIds, deviceWorks, isAtRisk, removeAccountFromDevice, saveWorkToAccount, workFiles, workVersionFiles, type AccountSave, type DeviceWork } from '../../lib/manuscript/device-work'
import { claimSyncedProjects } from '../../lib/manuscript/legacy-owner'
import { activeProjectId, claimProject, markRemoved, stashActive, viewerFromCookie } from '../../lib/manuscript/local-owner'
import { hasOwnWork } from '../../lib/manuscript/model'
import { listShared } from '../../lib/share/store'

const SAVE_PROBLEM: Record<Exclude<AccountSave, 'saved'>, string> = {
  conflict: 'na računu je druga verzija. Otvori rad i odaberi koju zadržavaš.',
  limit: 'na računu je već najveći broj radova (50).',
  failed: 'spremanje nije uspjelo. Preuzmi kopiju ili pokušaj ponovno.',
}
/** Otvorene kartice istog rada pri odjavi još jednom spreme tekst; uklanjanje ih pričeka. */
const OTHER_TABS_MS = 800

/** Odjava ne čeka poslužitelj koji se ne odaziva; tada se ne tvrdi ni da rad jest ni da nije na računu. */
const ACCOUNT_WAIT_MS = 5_000

const words = (count: number) => `${count.toLocaleString('hr-HR')} riječi`
const chapters = (count: number) => count === 1 ? '1 napisano poglavlje čeka tvoju odluku' : count < 5 ? `${count} napisana poglavlja čekaju tvoju odluku` : `${count} napisanih poglavlja čeka tvoju odluku`

const sourcesText = (count: number) => count % 10 === 1 && count % 100 !== 11 ? `${count} izvor` : `${count} izvora`
const copiesText = (count: number) => count % 10 === 1 && count % 100 !== 11 ? `${count} sačuvanu kopiju` : [2, 3, 4].includes(count % 10) && ![12, 13, 14].includes(count % 100) ? `${count} sačuvane kopije` : `${count} sačuvanih kopija`
/** Što je student vidio o radu: tekst, gdje je i što još ima. */
const describe = (work: DeviceWork) => [
  work.manuscript ? words(work.words) : 'ne može se otvoriti',
  ...(work.sources > 0 ? [sourcesText(work.sources)] : []),
  ...(work.words === 0 && work.plan ? ['ima plan'] : []),
  ...(work.manuscript && hasOwnWork(work.manuscript) ? [work.onAccount === null ? 'stanje na računu nije provjereno' : work.onAccount ? 'spremljeno na računu' : 'samo na ovom uređaju'] : []),
  ...(work.copies > 0 ? [`ima ${copiesText(work.copies)}`] : []),
  ...(work.undecided.length > 0 ? [chapters(work.undecided.length)] : []),
].join(' · ')

/** Rad i sve njegove verzije s uređaja. Vraća false kad verzije nije moguće pročitati; sam rad je i tada preuzet. */
async function download(work: DeviceWork): Promise<boolean> {
  const versions = await workVersionFiles(work.projectId, window.localStorage).catch(() => null)
  for (const file of [...workFiles(work), ...versions ?? []]) {
    const url = URL.createObjectURL(new Blob([file.body], { type: file.type }))
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = file.name
    anchor.click()
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
  }
  return versions !== null
}

/**
 * Odjava s ovog uređaja. Zadano rad ostaje na uređaju i vidi ga samo isti račun; na zajedničkom računalu student ga može
 * ukloniti, ali ono čega nema na računu briše se tek uz izričitu potvrdu. Klik na preuzimanje nije dokaz da datoteka
 * postoji, pa potvrdu ne zamjenjuje.
 */
export function SignOut({ userId, navigate = (url: string) => window.location.assign(url), otherTabsMs = OTHER_TABS_MS }: { userId: string; navigate?: (url: string) => void; otherTabsMs?: number }) {
  const [open, setOpen] = useState(false)
  const [works, setWorks] = useState<DeviceWork[] | null>(null)
  const [unreadable, setUnreadable] = useState(false)
  const [accountSaves, setAccountSaves] = useState(false)
  const [downloaded, setDownloaded] = useState<ReadonlySet<string>>(new Set())
  const [agree, setAgree] = useState(false)
  const [remove, setRemove] = useState(false)
  const [sure, setSure] = useState(false)
  const [busy, setBusy] = useState<'' | 'save' | 'copy' | 'out'>('')
  const [problems, setProblems] = useState<string[]>([])
  const section = useRef<HTMLElement>(null)

  const readWorks = async () => {
    const late = new Promise<null>((resolve) => { setTimeout(() => resolve(null), ACCOUNT_WAIT_MS) })
    // Spremanje na račun nije uključeno na poslužitelju: ondje nema što provjeriti.
    const list = createCloudSyncClient().list().catch((error: unknown) => error instanceof SyncUnavailableError && [403, 404].includes(error.status) ? 'off' as const : null)
    const remote = await Promise.race([list, late])
    setAccountSaves(Array.isArray(remote))
    return deviceWorks(userId, window.localStorage, remote === 'off' ? [] : remote)
  }

  const start = async () => {
    setOpen(true)
    setProblems([])
    claimSyncedProjects(window.localStorage)
    const active = activeProjectId(window.localStorage)
    if (active) claimProject(window.localStorage, active, userId)
    try { setWorks(await readWorks()) } catch { setWorks([]); setUnreadable(true) }
  }
  const startRef = useRef(start)
  useEffect(() => { startRef.current = start })
  // "Odjava" iz izbornika radnog prostora otvara isti korak.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('odjava') !== '1') return
    queueMicrotask(() => { void startRef.current(); section.current?.scrollIntoView?.({ block: 'start' }) })
  }, [])
  // Stranica vraćena iz memorije preglednika nakon odjave ne smije pokazati stari račun.
  useEffect(() => {
    const back = (event: PageTransitionEvent) => { if (event.persisted) window.location.reload() }
    window.addEventListener('pageshow', back)
    return () => window.removeEventListener('pageshow', back)
  }, [])

  const local = works?.filter((work) => work.manuscript && hasOwnWork(work.manuscript) && !work.onAccount) ?? []
  const atRisk = works?.filter(isAtRisk) ?? []

  const saveAll = async () => {
    setBusy('save')
    const failed: string[] = []
    for (const work of local) {
      const result = await saveWorkToAccount(work, userId, window.localStorage)
      if (result !== 'saved') failed.push(`${work.title}: ${SAVE_PROBLEM[result]}`)
    }
    setProblems(failed)
    setWorks(await readWorks().catch(() => works))
    setBusy('')
  }

  const downloadAll = async (all: DeviceWork[]) => {
    setBusy('copy')
    const failed: string[] = []
    for (const work of all) if (!(await download(work))) failed.push(`${work.title}: starije verzije nije moguće pročitati, pa je preuzet samo zadnji tekst.`)
    setProblems(failed)
    setDownloaded(new Set(all.map((work) => work.projectId)))
    setBusy('')
  }

  const signOut = async () => {
    setBusy('out')
    setProblems([])
    const storage = window.localStorage
    // Popis se čita prije odjave: bez njega se ništa ne uklanja, a odjava se ne pokreće napola.
    let ids: string[] = []
    if (remove) {
      try {
        // Potvrda vrijedi za ono što je student vidio; druga je kartica u međuvremenu mogla dopisati tekst.
        const fresh = await readWorks()
        const changed = fresh.filter((work) => {
          const seen = works?.find((item) => item.projectId === work.projectId)
          return !seen || seen.mark !== work.mark || (isAtRisk(work) && !isAtRisk(seen))
        })
        if (changed.length) {
          setWorks(fresh)
          setSure(false)
          setDownloaded((current) => new Set([...current].filter((id) => !changed.some((work) => work.projectId === id))))
          setProblems([`Stanje se promijenilo dok je ova stranica bila otvorena (${changed.map((work) => work.title).join('; ')}). Ništa nije uklonjeno i još si prijavljen. Pregledaj popis pa potvrdi ponovno.`])
          setBusy('')
          return
        }
        ids = await deviceProjectIds(userId, storage)
      } catch {
        setProblems(['Radove na ovom uređaju nije moguće pročitati, pa ništa nije uklonjeno. I dalje si prijavljen.'])
        setBusy('')
        return
      }
    }
    const { error } = await createClient().auth.signOut({ scope: 'local' }).catch((cause: unknown) => ({ error: cause }))
    // Bez mreže Supabase javi grešku, a prijavu na uređaju ipak ukloni: vrijedi stvarno stanje, ne greška.
    if (error && viewerFromCookie(document.cookie)) {
      setProblems(['Odjava nije uspjela, pa si i dalje prijavljen. Provjeri internet i pokušaj ponovno.'])
      setBusy('')
      return
    }
    // Podijeljene datoteke bez vlasnika vežu se uz račun koji odlazi, da ih sljedeći ne vidi.
    await listShared(userId).catch(() => [])
    stashActive(storage, userId)
    if (remove) {
      markRemoved(storage, ids)
      await new Promise((resolve) => setTimeout(resolve, otherTabsMs))
      try { await removeAccountFromDevice(userId, ids, storage) } catch {
        setProblems(['Odjavljen si, ali radovi nisu do kraja uklonjeni s ovog uređaja. Obriši podatke ove stranice u postavkama preglednika.'])
        setBusy('')
        return
      }
    }
    navigate('/prijava?odjava=1')
  }

  return (
    <section id="odjava" ref={section} className="panel racun-signout" aria-labelledby="signout-title">
      <h2 id="signout-title">Odjava</h2>
      {!open && <button type="button" className="copy-btn" onClick={() => void start()}>Odjavi se</button>}
      {open && !works && <p role="status">Provjeravam radove na ovom uređaju…</p>}
      {open && works && (
        <>
          {unreadable && <p role="alert">Radove na ovom uređaju nije moguće pročitati. Ne uklanjaj ih dok ih ne otvoriš i ne spremiš.</p>}
          {works.length > 0 && (
            <ul className="racun-signout-works">
              {works.map((work) => (
                <li key={work.projectId}>
                  <b>{work.title}</b>
                  <small>{describe(work)}{downloaded.has(work.projectId) && ' · preuzimanje pokrenuto'}</small>
                </li>
              ))}
            </ul>
          )}
          {local.length > 0 && accountSaves && (
            <div className="racun-signout-save">
              <label><input type="checkbox" checked={agree} onChange={(event) => setAgree(event.target.checked)} /> <span>Slažem se da se moj rukopis sprema na moj račun (<Link href="/privatnost#s5a">što se sprema</Link>).</span></label>
              <button type="button" className="copy-btn" disabled={!agree || busy !== ''} onClick={() => void saveAll()}>{busy === 'save' ? 'Spremam…' : 'Spremi na račun'}</button>
            </div>
          )}
          {works.length > 0 && <button type="button" className="copy-btn" disabled={busy !== ''} onClick={() => void downloadAll(works)}>{busy === 'copy' ? 'Pripremam…' : 'Preuzmi kopiju'}</button>}
          {works.length > 0 && (
            <fieldset className="racun-signout-choice">
              <legend>Što s radovima na ovom uređaju?</legend>
              <label><input type="radio" name="signout" checked={!remove} onChange={() => { setRemove(false); setSure(false) }} /> <span><b>Ostavi ih.</b> Katedra ih pokazuje samo tebi, kad se opet prijaviš. Nisu šifrirani, pa ih na tuđem računalu ne ostavljaj.</span></label>
              <label><input type="radio" name="signout" checked={remove} disabled={unreadable} onChange={() => setRemove(true)} /> <span><b>Ukloni ih</b> (zajedničko ili tuđe računalo). Brišu se i spremljene verzije, priloženi PDF-ovi i slike; oni se ne spremaju na račun.</span></label>
            </fieldset>
          )}
          {remove && atRisk.length > 0 && (
            <label className="racun-signout-sure"><input type="checkbox" checked={sure} onChange={(event) => setSure(event.target.checked)} /> <span>Razumijem da se s uređaja trajno briše i ono čega nema na računu: {atRisk.map((work) => `${work.title} (${describe(work)})`).join('; ')}.{atRisk.some((work) => downloaded.has(work.projectId)) && ' Prije toga provjeri jesu li preuzete datoteke stvarno spremljene.'}</span></label>
          )}
          {problems.map((problem) => <p key={problem} role="alert" className="k-form-error">{problem}</p>)}
          <div className="racun-actions">
            <button type="button" className="copy-btn" disabled={busy !== '' || (remove && atRisk.length > 0 && !sure)} onClick={() => void signOut()}>{busy === 'out' ? 'Odjavljujem…' : remove ? 'Ukloni radove i odjavi se' : 'Odjavi se'}</button>
            <button type="button" className="onb-back" disabled={busy !== ''} onClick={() => { setOpen(false); setRemove(false); setSure(false) }}>Odustani</button>
          </div>
        </>
      )}
    </section>
  )
}
