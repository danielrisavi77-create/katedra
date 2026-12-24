import { SHARE_ACTION } from '../lib/share/sw-source.js'
import { createShareRules } from '../lib/share/rules.js'

export const dynamic = 'force-dynamic'

export default function manifest() {
  const { PDF, DOCX } = createShareRules(0)
  return {
    id: '/pisi',
    name: 'Katedra',
    short_name: 'Katedra',
    description: 'AI kopilot za seminarski, završni i diplomski rad.',
    lang: 'hr',
    start_url: '/pisi',
    scope: '/',
    display: 'standalone',
    background_color: '#f3eee3',
    theme_color: '#1c2433',
    icons: [
      { src: '/icons/katedra-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/katedra-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icons/katedra-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    ...(process.env.KATEDRA_SHARE_TARGET === 'off' ? {} : {
      share_target: {
        action: SHARE_ACTION,
        method: 'POST',
        enctype: 'multipart/form-data',
        params: { title: 'title', text: 'text', url: 'url', files: [{ name: 'file', accept: [PDF, '.pdf', DOCX, '.docx'] }] },
      },
    }),
  }
}
