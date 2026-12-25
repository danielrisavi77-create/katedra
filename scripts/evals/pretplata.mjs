#!/usr/bin/env node
// Napiši cijele radove pravim modelima preko pretplate (naredba `claude`), bez API ključeva.
//   node scripts/evals/pretplata.mjs --only=proba-seminarski --out=<mapa izvan gita> [--cases=evals/proba] [--istodobno=3] [ostalo za obranjeni.mjs]
// obranjeni.mjs --provider=datoteke zapiše upute koraka pravim kodom i stane; ova skripta svaku pošalje modelu koji je izabrao router,
// kao zaseban razgovor s istom uputom i istom granicom izlaza, spremi odgovor i ponovi dok rad nije gotov.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

const args = process.argv.slice(2)
const opt = (name, fallback) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback
const out = opt('out')
if (!out) { console.error('Navedi --out=<mapa izvan gita>.'); process.exit(2) }
const outDir = resolve(out)
const parallel = Math.max(1, Number(opt('istodobno', '3')) || 3)
const own = ['istodobno', 'out', 'cases']
const passed = args.filter((a) => !own.some((name) => a.startsWith(`--${name}=`)))
const only = opt('only')?.split(',')
const emptyDir = mkdtempSync(join(tmpdir(), 'katedra-pretplata-'))
// Bez ključa: poziv smije ići samo na pretplatu, nikad na naplatu po API-ju.
const env = { ...process.env }
delete env.ANTHROPIC_API_KEY

const run = (command, commandArgs, { input, ...options } = {}) => new Promise((done) => {
  const child = spawn(command, commandArgs, { stdio: ['pipe', 'pipe', 'pipe'], ...options })
  let stdout = '', stderr = ''
  child.stdout.on('data', (d) => { stdout += d })
  child.stderr.on('data', (d) => { stderr += d })
  child.on('error', (error) => done({ code: -1, stdout, stderr: String(error) }))
  child.on('close', (code) => done({ code, stdout, stderr }))
  child.stdin.end(input ?? '')
})

function waiting() {
  const root = join(outDir, 'zahtjevi')
  if (!existsSync(root)) return []
  return readdirSync(root).filter((id) => !only || only.includes(id)).flatMap((id) => readdirSync(join(root, id))
    .map((file) => JSON.parse(readFileSync(join(root, id, file), 'utf8')))
    .filter((request) => !existsSync(request.answerPath)))
}

async function answer(request) {
  const systemFile = join(emptyDir, `${request.caseId}-${request.step}.txt`)
  writeFileSync(systemFile, request.system)
  const web = request.step === 'web-pretraga'
  const started = Date.now()
  const result = await run('claude', ['-p', '--model', request.model, '--system-prompt-file', systemFile, '--tools', web ? 'WebSearch' : '',
    ...(web ? ['--allowedTools', 'WebSearch'] : []), '--strict-mcp-config', '--setting-sources', '', '--no-session-persistence', '--effort', request.effort ?? 'medium', '--output-format', 'stream-json', '--verbose'], {
    cwd: emptyDir, input: request.messages.map((m) => m.content).join('\n\n'),
    env: { ...env, CLAUDE_CODE_MAX_OUTPUT_TOKENS: String(request.maxOutputTokens) },
  })
  const events = result.stdout.split('\n').flatMap((line) => { try { return [JSON.parse(line)] } catch { return [] } })
  const last = events.findLast((event) => event.type === 'result')
  // `claude` sam nastavi odrezan odgovor, a aplikacija ne: računa se samo prva poruka, da rez ostane vidljiv. Web pretraga ima više poruka.
  const texts = events.filter((event) => event.type === 'assistant').flatMap((event) => event.message.content.filter((block) => block.type === 'text').map((block) => ({ id: event.message.id, text: block.text })))
  const text = web ? texts.map((item) => item.text).join('') : texts.filter((item) => item.id === texts[0].id).map((item) => item.text).join('')
  const cut = !web && new Set(texts.map((item) => item.id)).size > 1
  const used = last?.modelUsage?.[request.model]
  if (!last || last.is_error || !text.trim() || !used) {
    return `${request.caseId}/${request.step}: ${String(last?.result ?? (result.stderr || result.stdout)).slice(0, 300)}`
  }
  mkdirSync(dirname(request.answerPath), { recursive: true })
  writeFileSync(request.answerPath.replace(/\.txt$/, '.usage.json'), JSON.stringify({ inputTokens: used.inputTokens + used.cacheReadInputTokens + used.cacheCreationInputTokens, outputTokens: used.outputTokens }))
  writeFileSync(request.answerPath, text)
  console.log(`${request.caseId}/${request.step} ${request.model} ${Math.round((Date.now() - started) / 1000)}s, izlaz ${used.outputTokens} (razmišljanje ${used.thinkingTokens ?? '?'}) od ${request.maxOutputTokens}${cut ? ' ODREZANO' : ''}`)
  return null
}

let failures = 0
for (let round = 0; round < 200; round += 1) {
  const step = await run(process.execPath, ['scripts/evals/obranjeni.mjs', '--provider=datoteke', `--cases=${opt('cases', 'evals/proba')}`, `--out=${outDir}`, ...passed])
  if (step.code === 2) { console.error(step.stderr); process.exit(2) }
  const queue = waiting()
  if (!queue.length) { console.log(step.stderr.trim()); process.exit(step.code ?? 1) }
  const errors = []
  await Promise.all(Array.from({ length: Math.min(parallel, queue.length) }, async () => {
    while (queue.length) { const error = await answer(queue.shift()); if (error) errors.push(error) }
  }))
  // Tri kruga zaredom s greškom: limit pretplate ili odbijen zahtjev; stani, gotovi odgovori ostaju za nastavak.
  if (errors.length) { console.error(errors.join('\n')); failures += 1 } else failures = 0
  if (failures >= 3) { console.error('Stajem nakon tri neuspjela kruga; ponovno pokretanje nastavlja.'); process.exit(1) }
}
