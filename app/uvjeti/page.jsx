import Link from 'next/link'
import { ThemeToggle } from '../theme-toggle'
import { LegalDraftBanner } from '../legal-draft-banner'
import '../katedra-scoped.css'
import '../legal.css'

export const metadata = {
  title: 'Uvjeti korištenja — Katedra',
}

export default function UvjetiPage() {
  return (
    <div className="katedra-page legal-page" data-skin="kreda">
      <div className="wrap legal-shell">
        <header className="legal-header">
          <Link href="/" className="legal-brand">
            <div className="logo-badge">K</div>
            <div>
              <strong className="legal-brand-title">Katedra</strong>
              <span className="legal-brand-subtitle">Od teme do obrane</span>
            </div>
          </Link>
          <div className="legal-header-actions"><ThemeToggle /><Link href="/pisi" className="legal-header-action">Otvori aplikaciju</Link></div>
        </header>

        <main className="legal-main" id="main-content">
        <div className="legal-hero">
          <p className="legal-kicker">Dokument · Uvjeti korištenja</p>
          <h1 className="legal-title">Uvjeti korištenja</h1>
          <p className="legal-meta">NACRT – čeka pravnu provjeru. Zadnje ažurirano: [DATUM]. Vrijedi za uslugu Katedra dostupnu na katedra.hr.</p>
        </div>

        <LegalDraftBanner>Naplata se ne smije uključiti korisnicima dok vlasnik ne odobri ovaj tekst i dok funkcija odustajanja ne radi do kraja.</LegalDraftBanner>

        <Link href="/pisi" className="legal-back">← Natrag na Katedru</Link>

        <nav className="legal-toc" aria-labelledby="legal-toc-title">
          <p id="legal-toc-title" className="legal-toc-title">Sadržaj</p>
          <ol>
            <li><a href="#s1">1. Tko smo i što je Katedra</a></li>
            <li><a href="#s2">2. Dobna granica i registracija</a></li>
            <li><a href="#s3">3. Priroda usluge — AI asistencija, ne izrada rada umjesto tebe</a></li>
            <li><a href="#s4">4. Cijena i plaćanje</a></li>
            <li><a href="#s5">5. Pravo na jednostrani raskid ugovora (pravo na odustajanje)</a></li>
            <li><a href="#s6">6. Katedrina politika povrata novca</a></li>
            <li><a href="#s7">7. Poštena upotreba</a></li>
            <li><a href="#s8">8. Ograničenje odgovornosti</a></li>
            <li><a href="#s9">9. Intelektualno vlasništvo</a></li>
            <li><a href="#s10">10. Raskid računa</a></li>
            <li><a href="#s11">11. Mjerodavno pravo</a></li>
            <li><a href="#s12">12. Izmjene uvjeta</a></li>
            <li><a href="#s13">13. Kontakt</a></li>
          </ol>
        </nav>

        <div className="panel legal-document">
          <h2 id="s1">1. Tko smo i što je Katedra</h2>
          <p>
            Katedra je digitalni kopilot koji vodi izradu jednog akademskog rada (seminarski,
            završni ili diplomski) od teme do obrane — istraživanje, struktura, pisanje uz AI
            asistenciju u skladu s AI politikom tvoje ustanove, verificirana pravila fakulteta i
            priprema obrane. Uslugu pruža [NAZIV TVRTKE], OIB [OIB], [ADRESA], Hrvatska.
          </p>
          <p>
            Katedra <b>nije</b> tehnički/formalni validator dokumenta. Provjeru formalne
            usklađenosti stvarnog Word dokumenta (margine, fontovi, stilovi, citatna mehanika,
            TOC/SEQ/REF polja) isključivo provodi sestrinski proizvod <b>Lekta</b> — Katedra
            objašnjava Lekta nalaze i pomaže ih riješiti, ali ne izdaje vlastitu tehničku ocjenu.
          </p>

          <h2 id="s2">2. Dobna granica i registracija</h2>
          <p>
            Uslugu smiju koristiti osobe s navršenih <b>18 godina</b>. Registracijom potvrđuješ da
            ispunjavaš ovaj uvjet i da su podaci koje navedeš točni.
          </p>

          <h2 id="s3">3. Priroda usluge — AI asistencija, ne izrada rada umjesto tebe</h2>
          <p>
            Katedra je alat koji pomaže <i>tebi</i> napisati rad — ti biraš temu, odobravaš plan i
            svako poglavlje, provjeravaš izvore i braniš rad. Kada je AI politika tvoje ustanove
            poznata i ne dopušta generiranje gotovog teksta za predaju, Katedra to poštuje i
            umjesto pisanja nudi pitanja i strukturu. Odgovornost za akademsku čestitost, točnost
            navoda i poštivanje pravila tvog fakulteta o korištenju AI-ja ostaje na tebi. AI
            odgovori mogu sadržavati pogreške ili izmišljene navode — provjera je tvoja obveza.
          </p>

          <h2 id="s4">4. Cijena i plaćanje</h2>
          <p>
            Katedra se naplaćuje isključivo kupnjom <b>Passa</b>: jednokratnim plaćanjem za jedan
            konkretan projekt (seminarski, završni ili diplomski rad). Pass nije pretplata, ne
            obnavlja se automatski i ne naplaćuje se ništa dodatno bez tvoje nove kupnje. Cijena je
            prikazana u eurima prije plaćanja. [PROVJERITI PDV STATUS: iznos treba jasno navesti
            uključuje li PDV; ovisi o statusu tvrtke [NAZIV TVRTKE] u sustavu PDV-a i o pragu za
            prodaju potrošačima u drugim državama EU.] Plaćanje obrađuje Stripe. Nakon uspješne
            transakcije Pass se automatski aktivira za taj projekt (u Katedri i za Lekta provjeru
            istog rada). Pass vrijedi za trošenje u roku od 120 dana (seminarski), 240 dana (završni)
            odnosno 365 dana (diplomski) od kupnje. Tema projekta zaključava se nakon naplate. Plan i
            program te Lekta provjera ostaju besplatni neovisno o Passu.
          </p>
          <p>
            Ako u budućnosti uvedemo pretplatu, uvjeti i način otkazivanja bit će objavljeni prije
            prve naplate; postupak otkazivanja opisan je na stranici{' '}
            <Link href="/otkazi-pretplatu">Otkaži pretplatu</Link>.
          </p>

          <h2 id="s5">5. Pravo na jednostrani raskid ugovora (pravo na odustajanje)</h2>
          <p>
            Ako kupuješ kao potrošač, prema Zakonu o zaštiti potrošača imaš pravo, bez navođenja
            razloga, jednostrano raskinuti ugovor sklopljen na daljinu u roku od <b>14 dana</b> od
            dana sklapanja ugovora.
          </p>
          <p>
            U aplikaciji na stranici <Link href="/racun">Moj račun</Link> nalazi se gumb
            &bdquo;Jednostrani raskid ugovora&rdquo; koji vodi na kratki obrazac. Po slanju
            dobivaš potvrdu na e-mail s datumom i vremenom primitka. Zahtjev možeš poslati i
            e-mailom na <a href="mailto:podrska@katedra.hr">podrska@katedra.hr</a>. Rok od 14 dana
            vrijedi od dana sklapanja ugovora; zahtjev poslan unutar roka je pravodoban.
          </p>
          <p className="legal-todo">
            [PRODUKT: funkcija postoji u aplikaciji, ali poslužiteljska ruta /api/withdrawal vraća
            grešku 503 dok Lekta ne uvede tablicu withdrawal_requests i ugovor o rezervaciji, i dok
            nije podešen e-mail pošiljatelj. Do tada se ne smije naplaćivati.]
          </p>
          <p>
            <b>Iznimka koju moraš znati:</b> Pass je digitalni sadržaj koji se ne isporučuje na
            materijalnom nosaču: pristup radnom prostoru za taj rad dobivaš odmah nakon plaćanja.
            Kupnja zato nije moguća bez zasebnog, unaprijed neoznačenog polja u kojem izričito
            tražiš da isporuka počne odmah, prije isteka roka od 14 dana, i potvrđuješ da time gubiš
            pravo na jednostrani raskid ugovora (odustajanje). Kad isporuka počne, pravo na
            odustajanje prestaje, u skladu sa zakonom. Bez te potvrde Katedra ne otvara plaćanje.
            [PRAVNIK: potvrditi točne članke Zakona o zaštiti potrošača (prenesen čl. 16. točka (m)
            Direktive 2011/83/EU) i treba li dio Passa koji je usluga tretirati kao uslugu
            (gubitak prava tek po potpunom izvršenju, razmjerni iznos pri ranijem odustajanju).]
          </p>
          <p className="legal-todo">
            [PRAVNIK/PRODUKT: pri kupnji korisnik označava tri zasebna, unaprijed neoznačena polja:
            prihvaćanje Uvjeta i Politike privatnosti, zaključavanje teme te izričit zahtjev za
            trenutnu isporuku s potvrdom gubitka prava na odustajanje. Poslužitelj odbija plaćanje bez
            treće potvrde, a dokaz (potvrda, vrijeme na poslužitelju i verzija teksta) sprema se u
            metapodatke Stripe sesije plaćanja. Webhook bez te potvrde ne dodjeljuje Pass (ručni
            pregled). Nakon dodjele Passa kupac dobiva potvrdu ugovora na trajnom mediju (e-mail s
            Passom, cijenom, datumom, podacima o trgovcu te tekstom i verzijom ove potvrde); slanje
            čeka verificiranu adresu pošiljatelja.]
          </p>

          <h2 id="s6">6. Katedrina politika povrata novca</h2>
          <p>
            Neovisno o zakonskom pravu na odustajanje iz §5, Katedrina interna politika je: <b>povrat
            novca odobravamo u slučaju tehničkog problema</b> (npr. usluga nije bila dostupna,
            naplaćeno je bez aktivacije Pass paketa). Izvan zakonskog roka za odustajanje ne
            odobravamo povrat zbog promjene mišljenja nakon što je Pass iskorišten. Zahtjev za
            povrat šalji na{' '}
            <a href="mailto:podrska@katedra.hr">podrska@katedra.hr</a>.
          </p>

          <h2 id="s7">7. Poštena upotreba</h2>
          <p>
            Pass pokriva razuman opseg AI zadataka za jedan akademski rad. Zadržavamo pravo
            ograničiti ili obustaviti račun kod očite zlouporabe (npr. preprodaja pristupa,
            automatizirano iskorištavanje izvan namjene usluge).
          </p>

          <h2 id="s8">8. Ograničenje odgovornosti</h2>
          <p>
            Katedra ne jamči određenu ocjenu, prolaznost ili ishod obrane. Usluga se pruža
            &bdquo;kakva jest&rdquo;, u mjeri dopuštenoj zakonom. Ne odgovaramo za posljedice
            oslanjanja na AI sadržaj bez vlastite provjere.
          </p>

          <h2 id="s9">9. Intelektualno vlasništvo</h2>
          <p>
            Zadržavaš sva prava na temu, ideje i konačni tekst svog rada. Katedrin softver,
            dizajn i baza pravila fakulteta ostaju u našem vlasništvu.
          </p>

          <h2 id="s10">10. Raskid računa</h2>
          <p>
            Račun možeš zatvoriti u svakom trenutku: zahtjev za brisanje podnosiš na stranici Moj račun ili e-mailom na podršku. Što se briše i kada, opisano je u Politici privatnosti (privatna pohrana rukopisa, rok od najviše 72 sata, brisanje na zahtjev). Zadržavamo pravo
            obustaviti račun kod kršenja ovih uvjeta.
          </p>

          <h2 id="s11">11. Mjerodavno pravo</h2>
          <p>Ovi uvjeti podliježu hrvatskom pravu. Za sporove je nadležan sud u Hrvatskoj, ne dovodeći u pitanje prisilne odredbe o zaštiti potrošača.</p>

          <h2 id="s12">12. Izmjene uvjeta</h2>
          <p>O značajnim izmjenama obavijestit ćemo te prije nego stupe na snagu.</p>

          <h2 id="s13">13. Kontakt</h2>
          <p>
            [NAZIV TVRTKE], [ADRESA], e-mail: <a href="mailto:podrska@katedra.hr">podrska@katedra.hr</a>
          </p>
        </div>

        <div className="panel legal-sources k-legal-sources">
          <b>Izvori korišteni pri pisanju ovog nacrta</b> (provjereno kolovoz 2026 — prije objave provjeriti nisu li se propisi u međuvremenu promijenili):
          <ul>
            <li>Zakon o izmjenama i dopunama Zakona o zaštiti potrošača, NN 59/2026, čl. 81.a — <a href="https://narodne-novine.nn.hr/clanci/sluzbeni/full/2026_06_59_728.html" target="_blank" rel="noopener">narodne-novine.hr</a></li>
            <li>HUZP, &bdquo;Gumb za jednostrani raskid ugovora&rdquo; — <a href="https://huzp.hr/gumb-za-jednostrani-raskid-ugovora/" target="_blank" rel="noopener">huzp.hr</a></li>
            <li>PDV prag za paušalni obrt (60.000 €) i EU prag prodaje na daljinu/OSS (10.000 €) — <a href="https://www.datasmart.hr/savjeti/pdv-prag-2026-pausalni-obrt/" target="_blank" rel="noopener">datasmart.hr</a>, <a href="https://www.fiskai.hr/vodic/oss-ioss-prodaja-na-daljinu/" target="_blank" rel="noopener">fiskai.hr</a></li>
          </ul>
        </div>

        <p className="legal-footer-links">
          <Link href="/privatnost">← Politika privatnosti</Link>{' '}
          <Link href="/otkazi-pretplatu">Otkaži pretplatu →</Link>
        </p>
        </main>
      </div>
    </div>
  )
}
