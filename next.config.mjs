/** @type {import('next').NextConfig} */
const isDev = process.env.NODE_ENV !== 'production'

const csp = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com" + (isDev ? " 'unsafe-eval'" : ''),
  "style-src 'self' 'unsafe-inline'",
  "connect-src 'self' https://*.supabase.co https://*.supabase.io https://api.anthropic.com",
  "img-src 'self' data: blob: https://*.supabase.co https://*.supabase.io",
  // Cloudflare Turnstile (docs/deployment/AUTH_CAPTCHA.md): samo skripta i njezin okvir.
  "frame-src 'self' https://challenges.cloudflare.com",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'self'",
].join('; ')

const nextConfig = {
  // Upisuje se u server bundle u buildu (lib/server/ai/simulation.ts, buildAiEnv). Netlify CONTEXT i
  // varijable iz netlify.toml postoje samo u buildu, ne u funkcijama, pa bez ovoga produkcijska zastita
  // simuliranog AI-ja ne bi vidjela deploy kontekst. Nisu tajne; citaju se samo u serverskom kodu.
  env: {
    KATEDRA_BUILD_CONTEXT: process.env.CONTEXT || '',
    KATEDRA_BUILD_ENV: process.env.KATEDRA_ENV || '',
    KATEDRA_BUILD_AI_SIMULATION: process.env.KATEDRA_AI_SIMULATION || '',
  },
  // Extraction runs in a worker_thread loaded by path at runtime, so tracing cannot see it.
  // The worker is bundled into ONE self-contained file (npm run build runs
  // scripts/build-extraction-worker.mjs first), so no node_modules need tracing.
  outputFileTracingIncludes: {
    '/api/materials': ['./lib/materials/extraction-worker.bundle.mjs'],
    // Dohvat OA punog teksta parsira PDF u istoj izoliranoj niti (pdfjs ne radi unutar bundlea rute).
    '/api/sources/fetch': ['./lib/materials/extraction-worker.bundle.mjs'],
    // Lokalni indeks Hrčka (OAI-PMH snimka) čita se s diska u konektoru; samo server, nikad klijent.
    '/api/sources/discover': ['./data/sources/hrcak-index.json.gz'],
  },
  allowedDevOrigins: ['localhost', '127.0.0.1'],
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'Content-Security-Policy', value: csp },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(self), geolocation=()' },
          { key: 'X-Frame-Options', value: 'DENY' },
          ...(isDev ? [] : [{
            key: 'Strict-Transport-Security',
            value: 'max-age=31536000; includeSubDomains',
          }]),
        ],
      },
    ]
  },
}

export default nextConfig
