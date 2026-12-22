'use client'

import { useState } from 'react'
import Link from 'next/link'

/**
 * Rad poznat s računa, a bez teksta na ovom uređaju. Prije pisanja student mora znati da tekst možda postoji drugdje:
 * inače vidi "0 riječi" i može platiti isto pisanje još jednom.
 */
export function TextElsewhere({ title, account, notice = '', onUseAccount, onRestore, onStartHere }: {
  title: string
  /** `copy`: tekst je na računu; `none`: nije, ali se s prvog uređaja može spremiti; `unavailable`: spremanje na račun ne radi. */
  account: 'loading' | 'copy' | 'none' | 'unavailable'
  notice?: string
  onUseAccount: () => void
  onRestore: (file: File) => Promise<string | null>
  onStartHere: () => void
}) {
  const [agree, setAgree] = useState(false)
  const [error, setError] = useState('')

  if (account === 'loading') return <main id="main-content" className="pis-elsewhere"><p role="status">Učitavam tekst s tvog računa…</p></main>
  return (
    <main id="main-content" className="pis-elsewhere">
      <h1>{account === 'copy' ? 'Tekst ovog rada je na tvom računu.' : 'Teksta ovog rada nema na ovom uređaju.'}</h1>
      <p><b>{title || 'Rad bez naslova'}</b></p>
      {notice && <p role="alert">{notice}</p>}
      {account === 'copy' ? (
        <>
          <p>Da ga otvoriš ovdje, uključi spremanje na račun i na ovom uređaju. Tekst rada, poglavlja, izvori i postavke projekta tada se spremaju na tvoj račun. Detalji su u <Link href="/privatnost#s5a">Politici privatnosti</Link>.</p>
          <label className="pis-elsewhere-check"><input type="checkbox" checked={agree} onChange={(event) => setAgree(event.target.checked)} /> Slažem se da se moj rukopis sprema na moj račun.</label>
          <button type="button" className="pis-primary-button" disabled={!agree} onClick={onUseAccount}>Otvori tekst s računa</button>
        </>
      ) : (
        <>
          <p>S računa znamo samo temu i postavke. Ako si već pisao, tekst je na uređaju i u pregledniku u kojem si pisao. Prenesi ga ovako:</p>
          <ol>
            {account === 'none' && <li>Na tom uređaju otvori rad, pritisni &quot;Samo na ovom uređaju&quot; (na mobitelu u izborniku s tri točke) i uključi spremanje na račun. Zatim ovdje osvježi stranicu.</li>}
            <li>{account === 'none' ? 'Ili na tom uređaju' : 'Na tom uređaju'} otvori Alati, pa &quot;Spremi lokalni backup (.json)&quot;. Datoteku prenesi i učitaj je ovdje.</li>
          </ol>
        </>
      )}
      <label className="pis-secondary-button pis-elsewhere-file">Učitaj kopiju (.json)
        <input type="file" accept=".json,application/json" onChange={(event) => { const file = event.target.files?.[0]; event.currentTarget.value = ''; if (file) { setError(''); void onRestore(file).then((problem) => setError(problem ?? '')) } }} />
      </label>
      {error && <p role="alert">{error}</p>}
      <div className="pis-elsewhere-actions">
        <button type="button" className="pis-text-button" onClick={onStartHere}>Nisam još pisao, počni ovdje</button>
      </div>
    </main>
  )
}
