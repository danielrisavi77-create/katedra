import './globals.css'
import { AuthProvider } from '@/lib/hooks/useAuth'
import ScrollToTop from './scroll-to-top'
import PwaRegister from './pwa-register'
import { ThemeProvider } from './theme-provider'

export const metadata = {
  title: 'Katedra — od teme do obrane',
  description: 'AI kopilot za seminarski, završni i diplomski rad.',
  icons: { apple: '/icons/katedra-180.png' },
}

// Postavlja data-theme prije prvog iscrtavanja (bez bljeska). CSP u next.config.mjs dopušta inline skripte.
const themeInitScript = `try{var t=localStorage.getItem('katedra-theme');if(t!=='light'&&t!=='dark'){t=window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'}document.documentElement.dataset.theme=t}catch(e){}`

export default function RootLayout({ children }) {
  return (
    <html lang="hr" data-scroll-behavior="smooth" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body>
        <a className="k-skip-link" href="#main-content">Preskoči na sadržaj</a>
        <ThemeProvider>
          <AuthProvider>
            <ScrollToTop />
            <PwaRegister />
            {children}
          </AuthProvider>
        </ThemeProvider>
      </body>
    </html>
  )
}
