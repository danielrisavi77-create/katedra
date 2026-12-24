// Zaseban modul: stranica (page.jsx) smije izvoziti samo ono što Next poznaje, inače gradnja pada na provjeri tipova.
const RUN_STATUS_LABELS = {
  pending: 'Na čekanju',
  running: 'U tijeku',
  retrying: 'Ponovni pokušaj',
  paused: 'Pauzirano',
  cancelled: 'Otkazano',
  verified: 'Provjereno',
  completed: 'Dovršeno',
  blocked: 'Zaustavljeno',
  needs_revision: 'Treba doradu',
  failed: 'Neuspjelo',
}

const RUN_MODE_LABELS = {
  guided: 'Vođeni tijek',
  autonomous: 'Samostalni tijek',
}

export function runStatusLabel(status) {
  if (!status) return 'Nepoznato'
  return RUN_STATUS_LABELS[status] || String(status)
}

export function runModeLabel(mode) {
  if (!mode) return 'Tijek izrade'
  return RUN_MODE_LABELS[mode] || String(mode)
}
