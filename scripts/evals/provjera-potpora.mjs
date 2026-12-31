#!/usr/bin/env node
// Local operator CLI. Never run user-provided executables from a manuscript.
import { build } from 'esbuild'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, writeFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'

const root = fileURLToPath(new URL('../..', import.meta.url))
const { values: opt } = parseArgs({ options: Object.fromEntries(
  ['manuscripts','pdf-dir','documents','out','crossref','narodne-novine','python','scripts','model','retriever','receipts','profile','second-model','discovery','public-cache','discovery-dir','catalog','oa-dir','pdf-hosts','pdf-dir-out','oa-docs','pdf-docs','merged-docs','article-hosts','catalog-links','repairs','croatian','croatian-search','hrcak-index','mods','linked-out','address-links','book-links','resolutions','library','library-search','library-targets','open-docs','open-dir','open-targets','open-candidates'].map(k => [k, { type: 'string' }])) })
if (!!opt.manuscripts === !!opt['pdf-dir'] || !opt.documents || !opt.out) {
  throw Error('Required: (--manuscripts DIR or --pdf-dir DIR) --documents FILE --out NEW_FILE')
}
const read = f => JSON.parse(readFileSync(f, 'utf8'))
const temp = mkdtempSync(join(tmpdir(), 'katedra-potpora-'))
try {
  const scripts = opt.scripts || resolve(root, '../katedra-pkg/katedra-lite/scripts')
  let importStats
  if (opt['pdf-dir']) {
    opt.manuscripts = join(temp, 'imported')
    const imported = spawnSync(opt.python || 'python3', [join(scripts,'fpzg_manuscript.py'),opt['pdf-dir'],opt.manuscripts],
      { encoding: 'utf8', timeout: 3600000 })
    if (imported.error) throw imported.error
    if (imported.status !== 0) throw Error('PDF extraction failed. Inspect the PDF files with fpzg_manuscript.py and check pdftotext.')
    importStats = read(opt.manuscripts+'-stats.json')
  }
  if (opt['public-cache'] || opt.catalog || opt['discovery-dir']) {
    const dir = opt['discovery-dir']
    if (opt.discovery || !dir || !(opt.catalog || opt['public-cache'])) {
      throw Error('Use --discovery-dir NEW_DIR with --catalog FILE and/or --public-cache DIR, or --discovery FILE alone')
    }
    const search = spawnSync(opt.python || 'python3', [
      join(scripts, 'literature_discovery.py'), opt.manuscripts, dir,
      ...(opt.catalog ? [opt.catalog] : []),
      ...(opt.crossref ? ['--baseline', opt.crossref] : []),
      ...(opt['public-cache'] ? ['--public-cache', opt['public-cache']] : []),
    ], { stdio: 'inherit' })
    if (search.error) throw search.error
    if (search.status !== 0) throw Error('Literature discovery failed')
    opt.discovery = join(dir, 'discovery.json')
    opt.crossref = join(dir, 'registry.json')
  }
  const bundle = join(temp, 'lib.mjs')
  await build({ entryPoints: [join(root, 'lib/quality/obranjeni/index.ts')], bundle: true, platform: 'node',
    format: 'esm', packages: 'external', outfile: bundle, logLevel: 'silent', tsconfig: join(root,'tsconfig.json') })
  const lib = await import(pathToFileURL(bundle).href)
  const baseline = read(opt.documents)
  const records = opt.crossref ? read(opt.crossref) : {}
  if (opt['croatian-search']) {
    if (opt.croatian) throw Error('Use either --croatian DIR or --croatian-search DIR')
    opt.croatian = opt['croatian-search']
    collect('discover_croatian.py', ['--manuscripts', opt.manuscripts, '--out', opt.croatian,
      '--snapshots', opt.documents, ...['hrcak-index','mods'].flatMap(k => opt[k] ? ['--' + k, opt[k]] : [])])
  }
  const national = opt.croatian ? read(join(opt.croatian,'hr.json')) : []
  const snapshots = opt.croatian ? read(join(opt.croatian,'hr-docs.json')) : {}
  const addresses = ['address-links','book-links'].flatMap(k => opt[k] ? read(opt[k]) : [])
  const conflictFile = opt.croatian && join(opt.croatian, 'hr-conflicts.json')
  const conflicts = conflictFile && existsSync(conflictFile) ? read(conflictFile) : []
  const resolutions = opt.resolutions ? read(opt.resolutions) : []
  if (opt['library-search'] || opt['library-targets']) {
    if (opt.library || !opt['library-search'] || !opt['library-targets']) {
      throw Error('Use --library FILE or --library-search DIR with --library-targets FILE')
    }
    collect('discover_nsk.py', [opt['library-targets'], opt['library-search']])
    opt.library = join(opt['library-search'], 'library.json')
  }
  const library = opt.library ? read(opt.library) : []
  const nationalDocs = {}
  const repairs = opt.repairs ? lib.discoveryIndex(read(opt.repairs)) : null
  const acts = opt['narodne-novine'] ? read(opt['narodne-novine']) : {}
  if (opt.croatian) {
    for (const [url, record] of Object.entries(read(join(opt.croatian,'hr-nn.json')))) {
      if (acts[url] && ['title','authority','eli'].some(key => acts[url][key] !== record[key])) {
        throw Error('Conflicting Narodne novine records')
      }
      acts[url] ??= record
    }
  }
  // Operator supplied only. A manuscript cannot supply or override a receipt.
  const receipts = new Map()
  for (const receipt of opt.receipts ? read(opt.receipts) : []) {
    const key = JSON.stringify([receipt.work, receipt.id])
    if (receipts.has(key)) throw Error('Duplicate source review')
    receipts.set(key, receipt)
  }
  if (opt['public-cache'] && !opt['catalog-links']) {
    opt['catalog-links'] = join(opt['discovery-dir'], 'catalog-links.json')
    const books = join(opt['public-cache'], 'book-cache')
    collect('book_editions.py', [opt.discovery, books])
    collect('catalog_links.py', [opt.discovery, opt['public-cache'], opt['catalog-links'],
      '--manuscripts', opt.manuscripts, '--editions', join(books, 'editions.json')])
  }
  const suggestions = opt.discovery ? lib.discoveryIndex(read(opt.discovery)) : null
  if (opt['catalog-links'] && !suggestions) throw Error('--catalog-links requires discovery results')
  const catalogLinks = opt['catalog-links'] ? lib.discoveryIndex(read(opt['catalog-links'])) : undefined
  if (opt['linked-out']) mkdirSync(opt['linked-out'], { mode: 0o700 })
  const inputs = await Promise.all(readdirSync(opt.manuscripts).filter(f => f.endsWith('.json')).sort().map(async name => {
    const ms = read(join(opt.manuscripts, name))
    const lines = lib.passageInventory(ms)
    if (!lines.length || !ms.sources.length) throw Error('Empty manuscript or sources: ' + name)
    const linked = suggestions ? await lib.resolveLiterature(name, ms.sources, suggestions, records, catalogLinks) : null
    const initial = linked?.sources ?? ms.sources
    const amended = repairs ? await lib.applyReferenceRepairs(name, initial, repairs, records) : null
    const resolved = await lib.applyReferenceResolutions(name, amended?.sources ?? initial, resolutions, records)
    const regional = lib.resolveCroatianSources(name, resolved.sources, national, acts, snapshots)
    Object.assign(nationalDocs, regional.documents)
    const additional = lib.addCatalogAddresses(name, regional.sources, addresses)
    const catalogued = lib.applyLibraryLinks(name, additional.sources, library)
    const sources = catalogued.sources
    const actions = [...(amended?.decisions ?? []), ...regional.decisions, ...additional.decisions, ...resolved.decisions, ...catalogued.decisions]
    const disputes = conflicts.filter(c => c.work === name && c.linked &&
      sources.some(s => s.id === c.id && (s.urlOrDoi || s.url) === c.url))
    return { name, lines, sources, discovery: linked?.decisions, actions, disputes }
  }))
  if (!inputs.length) throw Error('No manuscripts')
  const batches = opt.croatian ? [nationalDocs] : []
  function collect(script, args) {
    const run = spawnSync(opt.python || 'python3', [join(scripts, script), ...args], { stdio: 'inherit' })
    if (run.error) throw run.error
    if (run.status !== 0) throw Error('Document collection failed: ' + script)
  }
  if (opt['oa-dir']) {
    if (opt['oa-docs']) throw Error('Choose either --oa-dir or --oa-docs')
    collect('oa_documents.py', ['--manuscripts', opt.manuscripts, '--out', opt['oa-dir'],
      ...(opt.discovery ? ['--discovery', opt.discovery] : []),
      ...(opt.crossref ? ['--crossref', opt.crossref] : []),
      ...(opt['public-cache'] ? ['--crossref', join(opt['public-cache'], 'crossref.json')] : [])])
    opt['oa-docs'] = join(opt['oa-dir'], 'oa-docs.json')
  }
  if (opt['pdf-hosts'] || opt['pdf-dir-out'] || opt['article-hosts']) {
    if (!opt['pdf-hosts'] || !opt['pdf-dir-out'] || opt['pdf-docs']) throw Error('Use --pdf-hosts FILE and --pdf-dir-out NEW_DIR together')
    collect('public_pdfs.py', [opt.manuscripts, opt['pdf-dir-out'], opt['pdf-hosts'], '--skip', opt.documents,
      ...(opt['article-hosts'] ? ['--article-hosts', opt['article-hosts']] : [])])
    opt['pdf-docs'] = join(opt['pdf-dir-out'], 'docs.json')
  }
  for (const k of ['oa-docs', 'pdf-docs']) if (opt[k]) batches.push(read(opt[k]))
  if (opt['open-dir']) {
    if (opt['open-docs']) throw Error('Use --open-dir or --open-docs')
    const linked = join(temp, 'open-linked')
    mkdirSync(linked, { mode: 0o700 })
    for (const { name, sources } of inputs) {
      writeFileSync(join(linked, name), JSON.stringify({ sources }), { flag: 'wx', mode: 0o600 })
    }
    const skip = join(temp, 'skip.json')
    writeFileSync(skip, JSON.stringify(lib.mergeFullText(baseline, batches, inputs.flatMap(m => m.sources))), { flag: 'wx', mode: 0o600 })
    collect('open_fulltext.py', ['--manuscripts', linked, '--out', opt['open-dir'], '--skip', skip,
      ...(opt['open-targets'] ? ['--targets', opt['open-targets']] : []),
      ...(opt['open-candidates'] ? ['--candidates', opt['open-candidates']] : []),
      ...(opt['hrcak-index'] ? ['--hrcak-index', opt['hrcak-index']] : [])])
    opt['open-docs'] = join(opt['open-dir'], 'docs.json')
  } else if (opt['open-targets'] || opt['open-candidates']) throw Error('Missing --open-dir')
  const importedOpen = opt['open-docs'] ? read(opt['open-docs']) : undefined
  if (importedOpen) {
    for (const item of inputs) {
      item.sources = item.sources.map(source => {
        const linked = lib.archiveAddress(source, importedOpen)
        if (!linked) return source
        item.actions.push({ id: source.id, provider: 'archive', url: linked.urlOrDoi, status: 'catalog_only', original: source })
        return linked
      })
    }
  }
  const allSources = inputs.flatMap(m => m.sources)
  if (importedOpen) batches.push(lib.validateOpenFullText(importedOpen, allSources))
  const docs = lib.mergeFullText(baseline, batches, allSources)
  if (opt['linked-out']) {
    for (const { name, sources } of inputs) {
      const ms = read(join(opt.manuscripts, name))
      writeFileSync(join(opt['linked-out'], name), JSON.stringify({ ...ms, sources }), { flag: 'wx', mode: 0o600 })
    }
  }
  if (batches.length || opt['merged-docs']) {
    opt.documents = opt['merged-docs'] || join(temp, 'documents.json')
    writeFileSync(opt.documents, JSON.stringify(docs), { flag: 'wx', mode: 0o600 })
  }
  const script = join(scripts, 'manuscript_audit.py')
  const run = spawnSync(opt.python || 'python3', [script, '--documents', opt.documents, ...(opt.model ? ['--model',opt.model] : []), ...['retriever','receipts','profile','second-model'].flatMap(k => opt[k] ? ['--' + k, opt[k]] : [])],
    { input: JSON.stringify(inputs), encoding: 'utf8', maxBuffer: 128 * 1024 * 1024, timeout: 3600000 })
  if (run.error) throw run.error
  if (run.status !== 0) throw Error('Local document audit failed. Check dependencies, data and model configuration.')
  const reviews = JSON.parse(run.stdout)
  const results = []
  for (const { name, sources, lines, discovery, actions, disputes } of inputs) {
    const local = reviews.find(r => r.name === name)
    const registry = await lib.auditSources(sources, records, acts)
    const audited = await lib.auditSources(sources, records, acts, docs)
    const work = name.slice(0, -5)
    const receiptChecks = sources.map(s => {
      const receipt = receipts.get(JSON.stringify([work, s.id]))
      if (!receipt) return undefined
      const result = lib.reviewedSource({ ...s, work }, docs[s.urlOrDoi || s.url], receipt)
      const other = local.receipts?.[s.id]
      if (!other || other.status !== result.status) return { status: 'invalid', reasons: ['validator_disagreement'] }
      return result
    })
    const identities = audited.map((a, i) => ({
      reviewedEvidence: receiptChecks[i],
      ...a, registryVerified: registry[i].verified, packageIdentity: local.identities[a.id],
      // Don't let a document-only discrepancy between implementations pass silently.
      agreed: !disputes.some(c => c.id === a.id) && a.verified && (registry[i].verified || local.identities[a.id]?.status === 'verified')
        && local.identities[a.id]?.status !== 'conflict' && a.documentAudit?.status !== 'blocked',
    }))
    const byId = new Map(sources.filter(s => docs[s.urlOrDoi || s.url]).map(s => [s.id, docs[s.urlOrDoi || s.url]]))
    const queue = lib.reviewQueue(lines, local.checks, byId)
    // A semantic candidate must still be bound to the exact document and paragraph.
    const bound = new Set(queue.flatMap(q => q.claim.support.map(s => JSON.stringify([q.p,s.citationId]))))
    const coverage = {
      sources: sources.length,
      verified: identities.filter(x => x.agreed).length,
      withLocator: sources.filter(s => s.urlOrDoi || s.doi || s.url).length,
      links: local.checks.length,
      unmatchedParagraphs: lines.filter(l => l.unmatched.length).length,
      excerpts: bound.size,
      withDocument: byId.size,
      searchLeads: queue.reduce((total, q) => total + q.searchLeadIds.length, 0),
      dualEvaluations: local.checks.filter(r => ['entailment','contradiction','neutral','uncertain'].includes(r.inference?.label) &&
        ['entailment','contradiction','neutral','uncertain'].includes(r.secondInference?.label)).length,
      uniquePairs: new Set(local.checks.filter(r => bound.has(JSON.stringify([r.p,r.id])))
        .map(r => JSON.stringify([r.paragraphHash,r.excerptHash]))).size,
      supportCandidates: local.checks.filter(r => r.triage?.label === 'support_candidate' &&
        bound.has(JSON.stringify([r.p,r.id]))).length,
    }
    const libraryReview = opt.library ? sources.filter(s => !s.urlOrDoi && !s.doi && !s.url).map(s => ({ id:s.id, manualSearch:lib.unionCatalogueSearch(s.title || '') })) : undefined
    results.push({ name, libraryReview, coverage, discovery, actions, disputes, readiness: lib.sourceReadiness(identities, queue), identities, checks: local.checks, uncitedReview: local.uncitedReview, queue })
    console.log(name, 'registry', registry.filter(x => x.verified).length, 'with documents', audited.filter(x => x.verified).length,
      'combined', identities.filter(x => x.agreed).length, 'of', sources.length, 'passages',
      queue.reduce((n, q) => n + q.claim.support.length, 0), 'of', local.checks.length)
  }
  writeFileSync(opt.out, JSON.stringify({ schemaVersion: 1, independentVerification: false, importStats, results }, null, 2),
    { mode: 0o600, flag: 'wx' })
} finally { rmSync(temp, { recursive: true, force: true }) }
