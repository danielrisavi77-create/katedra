/** @type {import('next').NextConfig} */
const isDev = process.env.NODE_ENV !== 'production'

const csp = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'" + (isDev ? " 'unsafe-eval'" : ''),
  "style-src 'self' 'unsafe-inline'",
  "connect-src 'self' https://*.supabase.co https://*.supabase.io https://api.anthropic.com",
  "img-src 'self' data: blob: https://*.supabase.co https://*.supabase.io",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'self'",
].join('; ')

const nextConfig = {
  // Extraction runs in a worker_thread loaded by path at runtime, so tracing cannot see it.
  // The worker is bundled into ONE self-contained file (npm run build runs
  // scripts/build-extraction-worker.mjs first), so no node_modules need tracing.
  outputFileTracingIncludes: {
    '/api/materials': ['./lib/materials/extraction-worker.bundle.mjs'],
    // Dohvat OA punog teksta parsira PDF u istoj izoliranoj niti (pdfjs ne radi unutar bundlea rute).
    '/api/sources/fetch': ['./lib/materials/extraction-worker.bundle.mjs'],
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
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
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
