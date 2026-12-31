#!/usr/bin/env node
// Offline FPZG regression. No model calls, database access or issued receipts.
import { build } from 'esbuild'
import { readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import assert from 'node:assert/strict'

const root = fileURLToPath(new URL('../../', import.meta.url))
const dir = process.argv[2]
if (!dir) throw Error('Usage: node scripts/evals/provjera-pisanja.mjs DIR')
const bundle = await build({
  stdin: { contents: "export * from './lib/server/writing-engine/index'; export { sourceSnapshots } from './lib/manuscript/ai-task-client'", resolveDir:root, loader:'ts' },
  bundle:true, platform:'node', format:'cjs', write:false, packages:'external', tsconfig:join(root,'tsconfig.json'),
})
const mod = {exports:{}}
new Function('module','exports','require',bundle.outputFiles[0].text)(mod,mod.exports,createRequire(import.meta.url))
const { buildTaskMessages, parseWritingTaskRequest, sourceSnapshots } = mod.exports
const task = {kind:'chapter_draft',sectionId:'s1'}
const results = []
for (const name of readdirSync(dir).filter(n=>n.endsWith('.json')).sort()) {
  const ms = JSON.parse(readFileSync(join(dir,name),'utf8'))
  const row = ms.sources.find(s=>s.title && s.urlOrDoi) || ms.sources.find(s=>s.title)
  assert.ok(row,name)
  const sources = sourceSnapshots([{...row, verified:true, origin:'registry', type:'article'}])
  const parsed = parseWritingTaskRequest(JSON.parse(JSON.stringify({
    projectId:'p',task,context:{manuscript:{title:ms.title,workType:'d',sources,meta:{unitId:'fpzg'},
      sections:[{id:'s1',kind:'chapter',title:'Analiza',text:''}]},fullTextIds:[row.id]},
  })))
  assert.ok(parsed.ok,parsed.error)
  const ctx = {...parsed.value,profile:null,overlay:null,projectUnitId:'fpzg'}
  assert.equal(ctx.manuscript.sources[0].id,row.id)
  assert.throws(()=>buildTaskMessages(task,ctx),{reason:'source_material_required'})
  assert.ok(buildTaskMessages({kind:'plan'},ctx).length)
  results.push({name,id:row.id,metadataOnlyBlocked:true,planningAllowed:true})
}
assert.ok(results.length)
console.log(JSON.stringify(results,null,2))
