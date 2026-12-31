import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { isAbsolute } from 'node:path'
import type { PdfPagesInput } from '../../evidence/ingest'

interface Result {
  pageCount: number
  sha256: string
  pages: { page:number; accepted:boolean; confidence:number; text:string; textSha256:string }[]
}
const digest = (data: Uint8Array | string) => createHash('sha256').update(data).digest('hex')

/** Merge only trusted local OCR output, never replace native PDF text or renumber pages. */
export function mergeScan(input: PdfPagesInput, bytes: Uint8Array, output: Result): PdfPagesInput {
  if (output.pageCount !== input.pages.length || output.sha256 !== digest(bytes)) return input
  const pages = input.pages.slice()
  const seen = new Set<number>()
  for (const row of output.pages) {
    const index = row.page - 1
    if (!Number.isInteger(row.page) || !pages[index] || seen.has(index) || pages[index].some(item => item.str.trim())) return input
    seen.add(index)
    if (!row.accepted || !Number.isFinite(row.confidence) || row.confidence < 78 || row.confidence > 100 ||
        typeof row.text !== 'string' || row.text.length > 100000 || row.text.includes('\f') ||
        (row.text.match(/\p{L}/gu)?.length ?? 0) < 60 || digest(row.text) !== row.textSha256) continue
    let y = 0
    pages[index] = row.text.split('\n').map(str => {
      y -= 12
      return { str, transform:[1,0,0,12,0,y], height:12, hasEOL:true }
    })
  }
  // Alternate top/bottom reading order is common on scanned two-column articles.
  // Never extrapolate a label from neighbouring pages or replace PDF labels.
  if (!input.labels && pages.length >= 3 && seen.size === pages.length) {
    const labels = pages.map(items => {
      const lines = items.map(t=>t.str.trim()).filter(Boolean)
      const candidates = new Set([...lines.slice(0,2), ...lines.slice(-2)].filter(s=>/^[1-9]\d{0,2}$/.test(s)))
      return candidates.size === 1 ? [...candidates][0] : ''
    })
    if (labels.every((s,i)=>s && Number(s) === Number(labels[0])+i)) return {...input,pages,labels}
  }
  return {...input,pages}
}

/** Optional operator-installed worker from katedra-pkg. No model downloads or credentials. */
export async function recoverScans(input: PdfPagesInput, data: Uint8Array, remainingMs: number) {
  const script = process.env.KATEDRA_OCR_SCRIPT
  if (process.env.KATEDRA_OCR !== '1' || !script || !isAbsolute(script) || remainingMs < 1000 ||
      data.byteLength > 32*1024*1024 || process.platform === 'win32') return input
  const missing = input.pages.flatMap((p,i) => p.some(item=>item.str.trim()) ? [] : [String(i+1)])
  if (!missing.length || missing.length > 30) return input
  return new Promise<PdfPagesInput>(resolve => {
    const child = spawn('python3',[script,...missing],{detached:true,stdio:['pipe','pipe','ignore'],
      env:{NODE_ENV:process.env.NODE_ENV,PATH:process.env.PATH,LANG:'C.UTF-8',TESSDATA_PREFIX:process.env.TESSDATA_PREFIX}})
    const chunks:Buffer[] = []
    let size = 0
    const stop = () => {
      if (child.pid) { try { process.kill(-child.pid,'SIGKILL') } catch { /* already stopped */ } }
      clearTimeout(timer)
      resolve(input)
    }
    const timer = setTimeout(stop, Math.min(155000,remainingMs))
    child.on('error',stop)
    child.stdin.on('error',stop)
    child.stdout.on('data',(chunk:Buffer)=>{
      size += chunk.length
      if (size > 4_000_000) stop()
      else chunks.push(chunk)
    })
    child.on('close',code=>{
      clearTimeout(timer)
      if (code !== 0) return resolve(input)
      try { resolve(mergeScan(input,data,JSON.parse(Buffer.concat(chunks).toString('utf8')))) }
      catch { resolve(input) }
    })
    child.stdin.end(data)
  })
}
