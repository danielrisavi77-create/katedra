// Mali paket u obliku /katedra-pack.json (units + profiles) za testove demo stranice.
export const DEMO_PACK_FIXTURE = {
  meta: { version: 'test' },
  units: [
    { id: 'fpzg', name: 'Fakultet političkih znanosti', inst: 'Sveučilište u Zagrebu', profiles: ['fpzg-politologija-zavrsni', 'fpzg-politologija-diplomski'] },
    { id: 'efzg', name: 'Ekonomski fakultet', inst: 'Sveučilište u Zagrebu', profiles: [] },
  ],
  profiles: [
    { id: 'fpzg-politologija-zavrsni', unitId: 'fpzg', label: 'Fakultet političkih znanosti · Politologija · Završni rad', workTypes: ['final'], status: 'verified' },
    { id: 'fpzg-politologija-diplomski', unitId: 'fpzg', label: 'Fakultet političkih znanosti · Diplomski studij politologije · Diplomski rad', workTypes: ['graduate'], status: 'partial' },
  ],
}
