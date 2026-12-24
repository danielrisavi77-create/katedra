import Link from 'next/link'

import BrandMark from './brand-mark'
import { ThemeToggle } from './theme-toggle'
import './katedra-scoped.css'
import './auth.css'

export const metadata = { title: 'Stranica ne postoji | Katedra' }

export default function NotFound() {
  return (
    <main className="katedra-page" id="main-content" tabIndex={-1}>
      <div className="k-auth-simple">
        <div className="theme-page-control"><ThemeToggle /></div>
        <div className="onb-card k-auth-card">
          <BrandMark size="lg" className="k-auth-badge" />
          <h1 className="k-auth-title">Ove stranice nema</h1>
          <p className="onb-sub">Adresa je pogrešno upisana ili je stranica premještena. Tvoj rad time nije promijenjen.</p>
          <Link href="/pisi" className="copy-btn k-auth-primary-btn">Otvori svoj rad</Link>
          <p className="onb-note"><Link href="/" className="k-auth-link">Početna stranica</Link></p>
        </div>
      </div>
    </main>
  )
}
