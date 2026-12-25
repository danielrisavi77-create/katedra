#!/usr/bin/env node
// Prije produkcije: napiši od plana do Worda rad za svaki profil i svaku vrstu rada iz paketa (lib/quality/cijeli-rad.ts).
// Simulirani AI, bez troška i bez mreže. Upotreba: npm run check:radovi [-- <broj procesa> [<dio>/<dijelova>]]
// Dio služi CI-ju: šest usporednih poslova, svaki svoj dio (0/6, 1/6 ...), zajedno cijeli skup.
import { spawn } from 'node:child_process'
import { cpus } from 'node:os'

const shards = Math.max(1, Number(process.argv[2]) || Math.max(1, Math.min(8, cpus().length - 1)))
const [part, parts] = process.argv[3] ? process.argv[3].split('/').map(Number) : [0, 1]
if (!(parts >= 1 && part >= 0 && part < parts)) throw new Error('Dio se piše kao 0/6.')
const run = (index) => new Promise((resolve) => {
  const child = spawn('npx', ['--no-install', 'vitest', 'run', 'lib/quality/cijeli-rad.test.ts', '--maxWorkers=1'], { env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0', RADOVI_DIO: `${part + parts * index}/${parts * shards}` } })
  let output = ''
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => { output += chunk })
  child.on('error', (error) => resolve({ code: 1, output: String(error) }))
  child.on('close', (code) => resolve({ code, output }))
})

const results = await Promise.all(Array.from({ length: shards }, (_, index) => run(index)))
results.forEach(({ code, output }, index) => {
  // Bez retka "Tests" ništa nije dokazano, ni kad je izlazni kod 0.
  const summary = /^\s*Tests\s.*$/m.exec(output)?.[0].trim()
  if (code !== 0 || !summary) process.exitCode = 1
  console.log(`${index + 1}/${shards}: ${summary ?? 'nema rezultata'}`)
  if (code !== 0) console.log(output.split('\n').filter((line) => /FAIL|^\+ |Error/.test(line)).slice(0, 60).join('\n'))
})
