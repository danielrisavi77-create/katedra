# Captcha na prijavi (Cloudflare Turnstile)

Katedra i Lekta dijele isti Supabase Auth projekt. Uključivanje captche ondje vrijedi za obje aplikacije:
Auth odbija prijavu lozinkom, registraciju i reset lozinke bez tokena. Lektin dio je u njezinu
`docs/deploy/AUTH_CAPTCHA.md`.

## Što radi Katedra

- Prijava i reset šalju token vlastitoj ruti (`/api/auth/login`, `/api/auth/password-reset`), a ruta Supabaseu.
  Registracija ga šalje izravno iz preglednika. Svaki pokušaj traži novi token.
- Google prijava, potvrda e-maila, osvježavanje sesije i postavljanje nove lozinke ne traže token.
- Bez `NEXT_PUBLIC_TURNSTILE_SITE_KEY` nema skripte ni widgeta i sve radi kao prije.
- Učitavanje čeka najviše 10 s, token 20 s, a radnja korisnika 120 s. Bez tokena poziv ipak ide i odluku donosi
  Auth. Ako odbije, poruka navodi razlog (blokator ili mreža, istek, neuspjela provjera).
- Gard `test/captcha-guard.test.ts` pada na Auth poziv bez tokena.

## Redoslijed uključivanja

Obrnuti redoslijed zaustavlja prijavu lozinkom u obje aplikacije.

1. **Privatnost:** politika privatnosti Katedre ne spominje Turnstile. Vlasnik prvo odobrava dopunu.
2. **Cloudflare, Turnstile, widget:** uz Lektine domene dodaj `katedra.netlify.app`. Ako se uvede vlastita domena
   (npr. `katedra.hr`), dodaj je prije preusmjeravanja prometa. Ne dodaj `netlify.app`, jer bi vrijedio za sve tuđe
   stranice na Netlifyju.
3. **Netlify, projekt Katedra, Environment variables:** `NEXT_PUBLIC_TURNSTILE_SITE_KEY` = javni site key, kontekst
   Production, dostupno u buildu. Vrijednost se upisuje u buildu, pa treba nova objava.
4. **Objavi Katedru i Lektu** s istim javnim ključem.
5. **Provjera prije uključivanja:** na `https://katedra.netlify.app/prijava` u privatnom prozoru pokušaj prijavu
   testnim računom. Zahtjev `POST /api/auth/login` mora imati `captchaToken`, a konzola ne smije imati CSP grešku.
   Ponovi na `/zaboravljena-lozinka`. Za `/registracija` token je u zahtjevu `/auth/v1/signup`. Isto provjeri Lektu.
   Ako tokena nema, STANI.
6. **Supabase, Authentication, Bot and Abuse Protection:** uključi captchu, odaberi Turnstile i unesi SECRET key.
   Tajni ključ ide samo ovdje.
7. **Provjera nakon uključivanja:** prijava, registracija i reset rade u obje aplikacije. Prijava s blokiranim
   `challenges.cloudflare.com` daje poruku o sigurnosnoj provjeri, ne o krivoj lozinci.

## Staging i skripte

Staging koristi zaseban Supabase projekt, pa produkcijsko uključivanje na njega ne djeluje. Skripte koje se prijavljuju
kroz obrazac (`scripts/staging/provjera.mjs`, `test:e2e:authenticated`, `test:e2e:agentic`) stvarni Turnstile može
zaustaviti. Ako se captcha uključi na stagingu, koristi Cloudflareove javne testne ključeve i domenu
`staging--katedra.netlify.app`.

## Povratak

Isključi captchu u Supabaseu (korak 6 unatrag). Djeluje odmah, bez objave, a token koji Auth ne traži ne smeta.
Ne uklanjaj ključ iz Netlifyja dok je captcha u Supabaseu uključena.
