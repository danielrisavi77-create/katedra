import { shareWorkerSource } from '../../../lib/share/sw-source.js'

export const dynamic = 'force-dynamic'

// Gašenje: KATEDRA_SHARE_TARGET=off. Worker se tada sam odjavi, a manifest više ne nudi dijeljenje.
export function GET() {
  return new Response(shareWorkerSource({ disabled: process.env.KATEDRA_SHARE_TARGET === 'off' }), {
    headers: { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' },
  })
}
