'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'

import { createClient } from '../../lib/supabase/client'
import { createCloudSyncClient } from '../../lib/manuscript/cloud-sync'
import { deviceProjectIds, deviceWorks, removeAccountFromDevice, saveWorkToAccount, workFiles, type AccountSave, type DeviceWork } from '../../lib/manuscript/device-work'
import { activeProjectId, claimProject, markRemoved, stashActive, viewerFromCookie } from '../../lib/manuscript/local-owner'
import { listShared } from '../../lib/share/store'

const SAVE_PROBLEM: Record<Exclude<AccountSave, 'saved'>, string> = {
  conflict: 'na računu je druga verzija. Otvori rad i odaberi koju zadržavaš.',
  limit: 'na računu je već najveći broj radova (50).',
  failed: 'spremanje nije uspjelo. Preuzmi kopiju ili pokušaj ponovno.',
}
/** Otvorene kartice istog rada pri odjavi još jednom spreme tekst; uklanjanje ih pričeka. */
const OTHER_TABS_MS = 800

const words = (count: number) => `${count.toLocaleString('hr-HR')} riječi`
const chapters = (count: number) => count === 1 ? '1 napisano poglavlje čeka tvoju odluku' : count < 5 ? `${count} napisana poglavlja čekaju tvoju odluku` : `${count} napisanih poglavlja čeka tvoju odluku`

function download(work: DeviceWork) {
  for (const file of workFiles(work)) {
    const url = URL.createObjectURL(new Blob([file.body], { type: file.type }))
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = file.name
    anchor.click()
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
  }
}

/**
 * Odjava s ovog uređaja. Zadano rad ostaje na uređaju i vidi ga samo isti račun; na zajedničkom računalu student ga može
 * ukloniti, ali ono čega nema ni na računu ni u preuzetoj datoteci briše se tek uz izričitu potvrdu.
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
  const [busy, setBusy] = useState<'' | 'save' | 'out'>('')
  const [problems, setProblems] = useState<string[]>([])
  const section = useRef<HTMLElement>(null)

  const start = async () => {
    setOpen(true)
    setProblems([])
    const active = activeProjectId(window.localStorage)
    if (active) claimProject(window.localStorage, active, userId)
    try { setWorks(await deviceWorks(userId, window.localStorage)) } catch { setWorks([]); setUnreadable(true) }
    createCloudSyncClient().list().then(() => setAccountSaves(true), () => setAccountSaves(false))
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

  const local = works?.filter((work) => !work.onAccount) ?? []
  /** Nestalo bi zauvijek: teksta nema na računu ni u datoteci, ili poglavlje čeka odluku a nije preuzeto. */
  const atRisk = works?.filter((work) => !downloaded.has(work.projectId) && (!work.onAccount || work.undecided.length > 0)) ?? []

  const saveAll = async () => {
    setBusy('save')
    const failed: string[] = []
    for (const work of local) {
      const result = await saveWorkToAccount(work, userId, window.localStorage)
      if (result !== 'saved') failed.push(`${work.title}: ${SAVE_PROBLEM[result]}`)
    }
    setProblems(failed)
    setWorks(await deviceWorks(userId, window.localStorage).catch(() => works))
    setBusy('')
  }

  const signOut = async () => {
    setBusy('out')
    setProblems([])
    const storage = window.localStorage
    // Popis se čita prije odjave: bez njega se ništa ne uklanja, a odjava se ne pokreće napola.
    let ids: string[] = []
    if (remove) {
      try { ids = await deviceProjectIds(userId, storage) } catch {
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
                  <small>{words(work.words)} · {work.onAccount ? 'spremljeno na računu' : 'samo na ovom uređaju'}{work.undecided.length > 0 && ` · ${chapters(work.undecided.length)}`}{downloaded.has(work.projectId) && ' · kopija preuzeta'}</small>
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
          {works.length > 0 && <button type="button" className="copy-btn" disabled={busy !== ''} onClick={() => { works.forEach(download); setDownloaded(new Set(works.map((work) => work.projectId))) }}>Preuzmi kopiju</button>}
          {works.length > 0 && (
            <fieldset className="racun-signout-choice">
              <legend>Što s radovima na ovom uređaju?</legend>
              <label><input type="radio" name="signout" checked={!remove} onChange={() => { setRemove(false); setSure(false) }} /> <span><b>Ostavi ih.</b> Katedra ih pokazuje samo tebi, kad se opet prijaviš. Nisu šifrirani, pa ih na tuđem računalu ne ostavljaj.</span></label>
              <label><input type="radio" name="signout" checked={remove} disabled={unreadable} onChange={() => setRemove(true)} /> <span><b>Ukloni ih</b> (zajedničko ili tuđe računalo). Brišu se i kopije, priloženi PDF-ovi i slike; oni se ne spremaju na račun.</span></label>
            </fieldset>
          )}
          {remove && atRisk.length > 0 && (
            <label className="racun-signout-sure"><input type="checkbox" checked={sure} onChange={(event) => setSure(event.target.checked)} /> <span>Razumijem da se trajno briše ono čega nema drugdje: {atRisk.map((work) => work.onAccount ? `${work.title} (${chapters(work.undecided.length)})` : work.title).join('; ')}.</span></label>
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
