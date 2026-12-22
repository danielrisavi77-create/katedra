import Link from 'next/link'
import { ThemeToggle } from '../theme-toggle'
import { LegalDraftBanner } from '../legal-draft-banner'
import '../katedra-scoped.css'
import '../legal.css'

export const metadata = {
  title: 'Politika privatnosti — Katedra',
}

export default function PrivatnostPage() {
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
          <p className="legal-kicker">Dokument · Privatnost</p>
          <h1 className="legal-title">Politika privatnosti</h1>
          <p className="legal-meta">NACRT – čeka pravnu provjeru. Zadnje ažurirano: [DATUM]. Vrijedi za uslugu Katedra dostupnu na katedra.hr.</p>
        </div>

        <LegalDraftBanner>Naplata se ne smije uključiti korisnicima dok vlasnik ne odobri ovaj tekst.</LegalDraftBanner>

        <Link href="/pisi" className="legal-back">← Natrag na Katedru</Link>

        <nav className="legal-toc" aria-labelledby="legal-toc-title">
          <p id="legal-toc-title" className="legal-toc-title">Sadržaj</p>
          <ol>
            <li><a href="#s1">1. Voditelj obrade podataka</a></li>
            <li><a href="#s2">2. Što gdje pohranjujemo</a></li>
            <li><a href="#s3">3. Zašto obrađujemo podatke</a></li>
            <li><a href="#s4">4. Primatelji i izvršitelji obrade</a></li>
            <li><a href="#s5">5. Privatna pohrana i rok od najviše 72 sata</a></li>
            <li><a href="#s5a">5a. Spremanje rukopisa na račun (sinkronizacija)</a></li>
            <li><a href="#s6">6. Razdoblje čuvanja</a></li>
            <li><a href="#s7">7. Tvoja prava</a></li>
            <li><a href="#s8">8. Lokalna pohrana i kolačići</a></li>
            <li><a href="#s9">9. Sigurnost</a></li>
            <li><a href="#s10">10. Izmjene ove politike</a></li>
            <li><a href="#s11">11. Kontakt</a></li>
          </ol>
        </nav>

        <div className="panel legal-document">
          <h2 id="s1">1. Voditelj obrade podataka</h2>
          <p>
            [NAZIV TVRTKE], OIB [OIB], [ADRESA], Hrvatska (u daljnjem tekstu: &bdquo;Katedra&rdquo; ili
            &bdquo;mi&rdquo;). Pitanja o privatnosti: <a href="mailto:privatnost@katedra.hr">privatnost@katedra.hr</a>{' '}
            [POTVRDITI da je ta adresa stvarno u uporabi]. Službenik za zaštitu podataka: [IMENOVAN / NIJE IMENOVAN].
          </p>

          <h2 id="s2">2. Što gdje pohranjujemo</h2>
          <ul>
            <li><b>Na tvom uređaju (lokalna pohrana preglednika):</b> tekst rukopisa i njegove lokalne verzije, mentorove upute, izvori, AI prijedlozi, postavke radnog prostora, tema (svijetla/tamna) i oznake tekućeg AI tijeka. Rukopis je primarno lokalan i ne šalje se na naš poslužitelj u sklopu sinkronizacije stanja, osim ako uključiš spremanje rukopisa na račun (odjeljak 5a).</li>
            <li><b>Na poslužitelju, uvijek (račun i projekt):</b> e-mail adresa i lozinka (lozinku obrađuje Supabase Auth; mi je ne vidimo u čitljivom obliku; ako se prijaviš Googleom, od Googlea primamo tvoju e-mail adresu i osnovne podatke profila, a lozinku ne), identifikator projekta, tema, rok, vrsta rada, status Lekta provjere te ograničen skup metapodataka stanja koje šalje sučelje (npr. odabrani fakultet, kolegij, opseg, rok, kratke oznake napretka). Poslužitelj namjerno odbacuje slobodni tekst: sadržaj rukopisa, mentorove upute, opise materijala i tekst zapisa nikad ne ulaze u sinkronizirano stanje.</li>
            <li><b>Na poslužitelju, samo ako uključiš spremanje na račun:</b> zadnja verzija svakog rukopisa (tekst poglavlja, izvori i postavke projekta), radi nastavka rada na drugom uređaju (v. odjeljak 5a).</li>
            <li><b>Na poslužitelju, uz tvoj pristanak (privremena privatna pohrana):</b> datoteke i dijelovi rukopisa koje sam odabereš poslati radi AI zadatka (v. odjeljak 5).</li>
            <li><b>Plaćanje:</b> podatke kartice obrađuje isključivo Stripe; mi vidimo iznos, status, identifikator transakcije i projekt za koji je kupljen Pass.</li>
            <li><b>Zahtjevi za odustajanje:</b> vrijeme zahtjeva, e-mail računa, neobavezni razlog i identifikator zahtjeva (da bismo ti mogli poslati potvrdu na trajnom mediju).</li>
            <li><b>Potrošnja AI-ja:</b> broj zahtjeva te broj ulaznih i izlaznih tokena po računu/projektu, bez teksta upita.</li>
            <li><b>Tehnički podaci:</b> IP adresa i standardni zapisi poslužitelja radi sigurnosti, ograničavanja zahtjeva i sprječavanja zlouporabe.</li>
          </ul>

          <h2 id="s3">3. Zašto obrađujemo podatke</h2>
          <ul>
            <li>Pružanje usluge: vođenje kroz izradu rada, AI odgovori, praćenje napretka (izvršenje ugovora).</li>
            <li>Naplata Passa i izdavanje računa (izvršenje ugovora i zakonska obveza).</li>
            <li>Privremena pohrana rukopisa i materijala radi AI zadatka (tvoj izričit pristanak, koji možeš povući u svakom trenutku).</li>
            <li>Spremanje rukopisa na račun radi nastavka rada na drugom uređaju (tvoj izričit pristanak, koji možeš povući u svakom trenutku).</li>
            <li>Sigurnost, ograničavanje zahtjeva i sprječavanje zlouporabe (legitimni interes).</li>
            <li>Obrada zahtjeva za odustajanje i druge zakonske obveze prema potrošačima (zakonska obveza).</li>
          </ul>
          <p>Ne donosimo odluke koje se temelje isključivo na automatiziranoj obradi i imaju pravne učinke na tebe. Ne prodajemo podatke i ne koristimo tvoj rukopis za treniranje vlastitih modela.</p>
          <p className="legal-todo">[PRAVNIK: potvrditi pravne osnove po svrsi te je li potreban zaseban pristanak za bilo koju agregiranu statistiku; trenutno je ne obećavamo.]</p>

          <h2 id="s4">4. Primatelji i izvršitelji obrade</h2>
          <ul>
            <li><b>Supabase</b> — baza podataka, autentifikacija i privatna pohrana datoteka. Projekt je u EU regiji (Frankfurt, eu-central-1). DPA: <a href="https://supabase.com/legal/dpa" target="_blank" rel="noopener">supabase.com/legal/dpa</a>.</li>
            <li><b>Lekta</b> — sestrinski proizvod koji jedini provodi tehničku provjeru Word dokumenta. Dijeli s Katedrom korisnički račun, projekt i bazu, a pri provjeri obrađuje dokument koji sam predaš Lekti. Ulogu Lekte (izvršitelj obrade u ime Katedre; zajednički voditelj; ili zaseban voditelj) [PRAVNIK: potvrditi i navesti pravni subjekt Lekte: [NAZIV TVRTKE LEKTE], [OIB LEKTE]] uređuje ugovor o obradi podataka između Katedre i Lekte: [UGOVOR O OBRADI KATEDRA–LEKTA: datum i broj].</li>
            <li><b>Stripe</b> — obrada plaćanja (jednokratna kupnja Passa). DPA: <a href="https://stripe.com/legal/dpa" target="_blank" rel="noopener">stripe.com/legal/dpa</a>; pod-izvršitelji: <a href="https://stripe.com/legal/service-providers" target="_blank" rel="noopener">stripe.com/legal/service-providers</a>.</li>
            <li><b>Anthropic (AI dobavljač, Claude modeli)</b> — sadržaj koji upišeš u &bdquo;Piši ovdje&rdquo;, priložene datoteke i tekst koji odabereš za AI zadatak šalju se ovom dobavljaču radi generiranja odgovora. Obrada putem Claude API-ja može uključivati prijenos podataka u SAD; zaštita se temelji na DPA-u dobavljača koji uključuje standardne ugovorne klauzule EU-a.</li>
            <li><b>Google (Gemini) i OpenAI (GPT)</b>, samo kad su uključeni: završni pregled rada, provjere i zamjena kad glavni model nije dostupan. Šalje im se ista vrsta sadržaja kao Anthropicu, uključujući fotografiju primjedbi mentora ako je pošalješ na čitanje. [PRAVNIK: potvrditi pravni subjekt, državu obrade i DPA.]</li>
            <li><b>Fotografija primjedbi mentora</b>: prije slanja se smanji i uklone se lokacija i podaci o uređaju; Katedra je ne sprema.</li>
            <li><b>Prepoznavanje govora</b>: radi ga tvoj preglednik, a zvuk pritom može obrađivati proizvođač preglednika (npr. Google ili Apple) po svojim pravilima. Katedra zvuk ne prima i ne sprema.</li>
            <li><b>Resend</b> — slanje e-mail potvrde o primitku zahtjeva za odustajanje.</li>
            <li><b>Cloudflare, Inc. (Turnstile)</b> — zaštita prijave, registracije i zahtjeva za novu lozinku od automatizirane zlouporabe, od dana uključivanja te zaštite. Cloudflare pritom obrađuje tehničke signale poput IP adrese i podataka o pregledniku, uz mogući prijenos u SAD. Ne dobiva tvoj rukopis, e-mail adresu ni lozinku.</li>
            <li><b>Netlify</b> — hosting aplikacije (zapisi zahtjeva). [PROVJERITI regiju i DPA.]</li>
          </ul>
          <p className="legal-todo">
            [PRAVNIK: potvrditi (a) da je račun kod svakog dobavljača na planu koji pokriva DPA,
            (b) treba li zaseban potpisan DPA, (c) je li za Anthropic i dodatne AI dobavljače
            potrebna procjena prijenosa (TIA) i dodatne mjere, (d) potvrditi regiju Supabase projekta.]
          </p>

          <h2 id="s5">5. Privatna pohrana i rok od najviše 72 sata</h2>
          <p>
            Rukopis ostaje na tvom uređaju, osim ako uključiš spremanje na račun (odjeljak 5a). Samo ako to izričito odobriš (označiš pristanak prije
            slanja materijala ili pokretanja AI tijeka), Katedra smije pohraniti privremenu kopiju
            odabranog teksta i datoteka u <b>privatnu pohranu</b> (Supabase, EU), dostupnu samo
            tebi i poslužiteljskom procesu koji izvodi tvoj zadatak. Pohrana nije javna.
          </p>
          <ul>
            <li><b>Rok:</b> privremene kopije brišemo najkasnije <b>najkasnije 72 sata</b> nakon što su pohranjene. Na poslužitelj ide samo ono što sam pošalješ: priložene materijale te zahtjeve za AI pisanje i njihove rezultate. Sam rukopis ostaje u pohrani tvog preglednika (osim kopije iz odjeljka 5a, ako je uključiš). Nikad ne zadržavamo privremenu kopiju nakon povlačenja pristanka.</li>
            <li><b>Povlačenje pristanka:</b> u aplikaciji (Piši ovdje → &bdquo;Privremeni materijali i brisanje&rdquo;, i na kartici tijeka) u svakom trenutku možeš povući pristanak. Tijek koji koristi taj sadržaj se zaustavlja, pristup sadržaju se opoziva i traži se brisanje kopija. Lokalni rukopis ostaje sačuvan na tvom uređaju.</li>
            <li><b>Ugovor o brisanju:</b> brisanje se događa (1) kad povučeš pristanak, (2) kad istekne rok od najviše 72 sata, (3) kad obrišeš račun. Brisanje javljamo kao dovršeno tek kad ga sustav potvrdi; ako fizičko brisanje ne uspije, ostaje označeno kao &bdquo;u tijeku&rdquo; i ponavlja se dok ne uspije. Sigurnosne kopije dobavljača: [PROVJERITI rok isteka sigurnosnih kopija Supabase].</li>
            <li>Priložene .docx datoteke obrađuju se radi izdvajanja teksta za AI odgovor; što se od njih pohranjuje, vidi se u popisu privremenih materijala u aplikaciji uz rok uklanjanja svakog materijala.</li>
          </ul>

          <h2 id="s5a">5a. Spremanje rukopisa na račun (sinkronizacija)</h2>
          <p>
            Spremanje na račun je isključeno dok ga sam ne uključiš u radnom prostoru i ne označiš
            pristanak. Dostupno je samo prijavljenom računu. Kad je uključeno, Katedra na tvoj račun
            sprema zadnju verziju svakog rukopisa (tekst poglavlja, izvore i postavke projekta) u
            privatnu pohranu (Supabase, EU), kako bi rad mogao nastaviti na drugom uređaju i kako ga ne
            bi izgubio kad obrišeš podatke preglednika.
          </p>
          <ul>
            <li><b>Tko vidi kopiju:</b> samo ti, nakon prijave. Pristup je ograničen na tvoj račun pravilima baze; kopija se ne šalje AI dobavljaču niti koristi za treniranje modela.</li>
            <li><b>Što se čuva:</b> jedna, zadnja verzija po radu, najviše 50 radova po računu. Starije lokalne verzije ostaju samo u pregledniku na uređaju na kojem su nastale.</li>
            <li><b>Dva uređaja:</b> ako je rad mijenjan na dva uređaja, Katedra ništa ne prepisuje sama; pita te koju verziju zadržavaš, a drugu sprema u lokalnu povijest verzija.</li>
            <li><b>Isključivanje i brisanje:</b> spremanje možeš isključiti u svakom trenutku; pri isključivanju možeš odabrati i brisanje svih kopija s računa; tada i drugi tvoji uređaji prestaju spremati rukopis na račun dok ga na njima ponovno ne uključiš. Brisanjem računa kopije se brišu automatski. Rukopis na tvom uređaju pritom ostaje.</li>
            <li><b>Rok:</b> kopija se čuva dok je spremanje uključeno i dok postoji račun. Sigurnosne kopije dobavljača: [PROVJERITI rok isteka sigurnosnih kopija Supabase].</li>
          </ul>

          <h2 id="s6">6. Razdoblje čuvanja</h2>
          <ul>
            <li>Podaci računa i projektni metapodaci: dok postoji račun ili dok ga ne obrišeš.</li>
            <li>Privremene kopije rukopisa i materijala: v. odjeljak 5 (najdulje 72 sata).</li>
            <li>Rukopis spremljen na račun: dok je spremanje uključeno i dok postoji račun (odjeljak 5a).</li>
            <li>Pass: vrijedi za trošenje u roku od 120 (seminarski), 240 (završni) odnosno 365 dana (diplomski) od kupnje.</li>
            <li>Podaci o transakcijama i računi: najmanje 11 godina po Zakonu o računovodstvu, od kraja poslovne godine na koju se odnose. [PRAVNIK: potvrditi opseg.]</li>
            <li>Zahtjevi za odustajanje i potvrde: [ROK ČUVANJA, PRAVNIK].</li>
          </ul>

          <h2 id="s7">7. Tvoja prava</h2>
          <p>Prema Općoj uredbi o zaštiti podataka (GDPR) imaš pravo na:</p>
          <ul>
            <li><b>pristup</b> i <b>prenosivost</b>: na stranici <Link href="/racun">Moj račun</Link> možeš preuzeti datoteku sa svojim podacima računa (projektni metapodaci, Passovi, sažetak potrošnje i rukopisi spremljeni na račun; vrlo velike rukopise preuzimaš zasebno, po radu). Rukopis koji je samo na tvom uređaju nije dio te datoteke; izvezi ga u radnom prostoru kao DOCX ili lokalni backup;</li>
            <li><b>brisanje</b>: zahtjev za brisanje računa podnosiš na stranici Moj račun; privremene kopije rukopisa brišeš povlačenjem pristanka, a kopije spremljene na račun isključivanjem spremanja uz brisanje. Brisanje računa potvrđujemo tek kad sustav to potvrdi;</li>
            <li><b>ispravak</b>, <b>ograničenje obrade</b> i <b>prigovor</b>;</li>
            <li><b>povlačenje pristanka</b> u svakom trenutku, bez utjecaja na zakonitost obrade prije povlačenja.</li>
          </ul>
          <p>
            Zahtjeve možeš poslati i na <a href="mailto:privatnost@katedra.hr">privatnost@katedra.hr</a>; odgovaramo
            u roku od mjesec dana. Imaš pravo na pritužbu Agenciji za zaštitu osobnih podataka (AZOP), <a href="https://azop.hr" target="_blank" rel="noopener">azop.hr</a>.
            Za prava vezana uz plaćanje i odustajanje v. <Link href="/uvjeti">Uvjete korištenja</Link> i stranicu <Link href="/otkazi-pretplatu">Otkaži pretplatu</Link>.
          </p>

          <h2 id="s8">8. Lokalna pohrana i kolačići</h2>
          <p>
            Katedra koristi lokalnu pohranu preglednika (localStorage i IndexedDB) za rukopis, postavke, odabranu
            temu i napredak, te nužne autentifikacijske kolačiće Supabase za prijavu. Ne koristimo
            kolačiće za praćenje ni oglašavanje. [PROVJERITI: ako se doda analitika, potrebna je obavijest i privola.]
          </p>

          <h2 id="s9">9. Sigurnost</h2>
          <p>
            Veza je šifrirana (HTTPS). Tajni ključevi ostaju na poslužitelju. Privatna pohrana nije
            javno dostupna, a pristup se provjerava na poslužitelju po računu i projektu.
          </p>

          <h2 id="s10">10. Izmjene ove politike</h2>
          <p>O značajnim izmjenama obavijestit ćemo te e-mailom ili obavijesti u aplikaciji prije nego stupe na snagu.</p>

          <h2 id="s11">11. Kontakt</h2>
          <p>[NAZIV TVRTKE], [ADRESA], e-mail: <a href="mailto:privatnost@katedra.hr">privatnost@katedra.hr</a></p>
        </div>

        <div className="panel legal-sources k-legal-sources">
          <b>Izvori korišteni pri pisanju ovog nacrta</b> (prije objave provjeriti jesu li se propisi i uvjeti dobavljača promijenili):
          <ul>
            <li>Supabase DPA — <a href="https://supabase.com/legal/dpa" target="_blank" rel="noopener">supabase.com/legal/dpa</a></li>
            <li>Stripe DPA i pod-izvršitelji — <a href="https://stripe.com/legal/dpa" target="_blank" rel="noopener">stripe.com/legal/dpa</a></li>
            <li>Opća uredba o zaštiti podataka (EU) 2016/679, čl. 12.–22.</li>
          </ul>
        </div>

        <p className="legal-footer-links">
          <Link href="/uvjeti">Uvjeti korištenja →</Link>{' '}
          <Link href="/otkazi-pretplatu">Otkaži pretplatu →</Link>
        </p>
        </main>
      </div>
    </div>
  )
}
