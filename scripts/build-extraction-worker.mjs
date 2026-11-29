// Bundles the DOCX/PDF extraction worker into ONE self-contained file so the serverless
// function does not depend on node_modules tracing (mammoth's hoisted deps, pdfjs, ...).
// Run before `next build` (see package.json "build") and from the worker tests.
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const WORKER_ENTRY = path.join(root, 'lib', 'materials', 'extraction-worker.mjs')
export const WORKER_BUNDLE = path.join(root, 'lib', 'materials', 'extraction-worker.bundle.mjs')

// pdfjs-dist references DOMMatrix/Path2D/ImageData at module load. They are only needed for
// rendering, never for getTextContent(), so inert stand-ins are enough when @napi-rs/canvas
// (an optional native dependency that cannot be bundled) is absent.
const banner = `import { createRequire as __katedraCreateRequire } from 'node:module';
const require = __katedraCreateRequire(import.meta.url);
for (const name of ['DOMMatrix', 'Path2D', 'ImageData']) {
  if (typeof globalThis[name] === 'undefined') globalThis[name] = class {};
}`

export async function buildExtractionWorker({ outfile = WORKER_BUNDLE } = {}) {
  await build({
    entryPoints: [WORKER_ENTRY],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    external: ['@napi-rs/canvas', 'canvas'],
    banner: { js: banner },
    legalComments: 'none',
    logLevel: 'warning',
  })
  return outfile
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const out = await buildExtractionWorker()
  console.log('extraction worker bundled:', path.relative(root, out))
}
