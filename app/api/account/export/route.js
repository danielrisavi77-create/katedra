import { createClient } from '@/lib/supabase/server'
import {
  KATEDRA_PASS_PRODUCT_IDS,
  KATEDRA_PASS_WORK_TYPES,
  katedraPassAccountFilter,
} from '@/lib/katedra-pass-catalog.js'
import { privateJson } from '@/lib/observability/private-response.js'
import { exportSyncedManuscripts, readExportedManuscript } from '@/lib/manuscript/cloud-sync-server'

// Popis uz datoteku: što je u izvozu, a što nije. Mora ostati istinit kad se izvoz mijenja.
const NOT_INCLUDED = [
  'Rukopisi, lokalne verzije, mentorove upute, izvori i postavke koji su samo u pregledniku na tvom uređaju (izvozi ih u radnom prostoru: Word ili lokalni backup).',
  'Starije verzije rukopisa spremljenog na račun (na računu se čuva samo zadnja).',
  'Privremene kopije materijala i AI zadataka (brišu se najkasnije nakon 72 sata) te tekst AI upita.',
  'Lozinka i podaci o kartici (Katedra ih nema u čitljivom obliku).',
]

export async function GET(request) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return privateJson({ error: 'Prijavi se.' }, { status: 401 })

  const single = request ? new URL(request.url).searchParams.get('rukopis') : null
  if (single !== null) return downloadManuscript(supabase, user, single)

  const [projects, passes, usage, stored] = await Promise.all([
    safeQuery(() => supabase.from('katedra_projects').select('project_id, guest_project_id, topic, unit_id, profile_id, work_type, work_type_canonical, deadline, lekta_score, lekta_checked_at, updated_at').eq('user_id', user.id)),
    safeQuery(() => supabase.from('entitlements').select('id, academic_project_id, product_id, work_type, status, purchase_expires_at, created_at').eq('user_id', user.id).eq('provider', 'stripe').or(katedraPassAccountFilter()).order('created_at', { ascending: false })),
    safeQuery(() => supabase.from('katedra_usage').select('input_tokens, output_tokens, charged, created_at').eq('user_id', user.id).order('created_at', { ascending: false }).limit(500)),
    exportSyncedManuscripts(supabase, user.id).catch(() => ({ ok: false })),
  ])

  if (projects.error) return privateJson({ error: 'Izvoz trenutačno nije dostupan.' }, { status: 503 })

  const manuscripts = stored.ok ? stored.manuscripts.map(withDownload) : null
  const separate = manuscripts?.filter((item) => item.manuscript === null).length || 0

  return privateJson({
    exportedAt: new Date().toISOString(),
    included: [
      'Identifikator i e-mail računa.',
      'Podaci o projektima (tema, rok, vrsta rada, status Lekta provjere).',
      ...(passes.error ? [] : ['Passovi.']),
      ...(usage.error ? [] : ['Zbroj AI potrošnje (zadnjih 500 zahtjeva).']),
      ...(manuscripts ? [`Rukopisi spremljeni na račun: ${manuscripts.length}${separate ? `, od toga ${separate} bez teksta u ovoj datoteci (preuzmi svaki zasebno preko polja "download" ili na stranici Moj račun)` : ', s cijelim tekstom'}.`] : []),
    ],
    notIncluded: NOT_INCLUDED,
    user: { id: user.id, email: user.email || null },
    projects: projects.data || [],
    passes: passes.error ? null : normalizePasses(passes.data || []),
    usage: usage.error ? null : summarizeUsage(usage.data || []),
    manuscripts,
    warnings: [
      ...(passes.error ? ['Status Passova trenutačno nije dostupan.'] : []),
      ...(usage.error ? ['AI potrošnja trenutačno nije dostupna.'] : []),
      ...(!stored.ok ? ['Rukopisi spremljeni na račun trenutačno nisu dostupni, pa NISU u ovoj datoteci. Preuzmi je ponovno kasnije.'] : []),
      ...(stored.ok && stored.truncated ? [`U izvozu je zadnjih ${stored.manuscripts.length} rukopisa s računa; starijih može biti još.`] : []),
      ...(stored.ok && stored.contentFailed ? ['Tekst dijela rukopisa trenutačno nije učitan. Preuzmi te radove zasebno ili ponovi izvoz.'] : []),
    ],
  }, { headers: { 'content-disposition': 'attachment; filename="katedra-podaci.json"' } })
}

function withDownload(item) {
  return { ...item, download: `/api/account/export?rukopis=${encodeURIComponent(item.projectKey)}` }
}

async function downloadManuscript(supabase, user, projectKey) {
  const result = await readExportedManuscript(supabase, user.id, projectKey)
    .catch(() => ({ status: 503, body: { error: 'Rukopis trenutačno nije moguće preuzeti. Pokušaj ponovno.' } }))
  // Ključ je provjeren obrascem [A-Za-z0-9_-] prije nego što uđe u naziv datoteke.
  const headers = result.status === 200 ? { 'content-disposition': `attachment; filename="rukopis-${projectKey}.json"` } : undefined
  return privateJson(result.body, { status: result.status, headers })
}

function normalizePasses(rows) {
  return rows.filter(isKatedraPassRow).map((row) => {
    if (row?.status !== 'active') return row
    const expiresAt = Date.parse(row.purchase_expires_at || '')
    return Number.isFinite(expiresAt) && expiresAt > Date.now() ? row : { ...row, status: 'expired' }
  })
}

function isKatedraPassRow(row) {
  return KATEDRA_PASS_PRODUCT_IDS.includes(row?.product_id)
    || (row?.product_id == null && KATEDRA_PASS_WORK_TYPES.includes(row?.work_type))
}

function summarizeUsage(rows) {
  return rows.reduce((summary, row) => ({
    requests: summary.requests + 1,
    inputTokens: summary.inputTokens + Number(row.input_tokens || 0),
    outputTokens: summary.outputTokens + Number(row.output_tokens || 0),
    charged: summary.charged + Number(row.charged || 0),
  }), { requests: 0, inputTokens: 0, outputTokens: 0, charged: 0 })
}

async function safeQuery(run) {
  try {
    const result = await run()
    return { data: result.data || [], error: result.error || null }
  } catch (error) {
    return { data: [], error }
  }
}
