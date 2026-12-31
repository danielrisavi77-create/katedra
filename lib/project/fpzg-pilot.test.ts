import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { aiRuleFor, ruleDate } from '../academic/ai-rules'
import { primaryProcessFactForUnit, type ProcessFactPack } from '../academic-suite/process-facts'
import { hasProductCapability } from '../product/capabilities'
import { createCompletionScan } from './completion-scan'

const read = (file: string) => JSON.parse(readFileSync('public/' + file + '.json', 'utf8'))

it('FPZG razlikuje provjeren profil, smjernice o AI-ju i podatke o postupku predaje', () => {
  const profiles = Object.values(read('katedra-pack').profiles) as {id:string,unitId:string}[]
  const profile = profiles.find(p => p.id === 'fpzg-politologija-zavrsni')!
  expect(profile).toMatchObject({unitId:'fpzg',status:'verified',workTypes:['final'],wordMin:5000,wordMax:6000})
  const rules = read('katedra-ai-rules')
  const result = aiRuleFor(rules, profile.unitId, 'z')
  expect(result.state).toBe('known')
  if (result.state !== 'known') throw new Error('Nedostaju smjernice FPZG-a')
  expect(new URL(result.rule.source.url).hostname).toBe('www.fpzg.unizg.hr')
  expect(ruleDate(result.rule.source.adoptedOn)).toBe('21. 5. 2026.')
  expect(result.rule.actions.generate_submission_text).toMatchObject({answer:'not-allowed',where:'čl. 8. st. 4.'})
  expect(aiRuleFor(rules, 'nepoznata-ustanova', 'z').state).toBe('unknown')
  const facts: ProcessFactPack = read('katedra-process-facts')
  expect(primaryProcessFactForUnit(facts, 'nepoznata-ustanova')).toBeNull()
  // Izdvojeni prijedlog za ljudsku potvrdu. Ne dodaje se javnim pravilima fakulteta.
  const pilot: ProcessFactPack = { ...facts, entries:[{
    id:'fpzg-politologija-2026-27', unitId:profile.unitId, scope:'program',
    scopeLabel:'Prijediplomska Politologija, 2026./27.', aiPolicy:'unspecified',
    label:'Prijava obrane na intranetu najmanje tri radna dana prije dogovorenog termina',
    status:'unverified', source:{
      t:'Odluka o rokovima obrana završnih radova, 22. listopada 2026., točke I i III',
      u:'https://www.fpzg.unizg.hr/_download/repository/Odluka_rokovi%20prijave%20i%20obrane%20zavr%C5%A1nih%20radova%202026-27.pdf',
    },
  }] }
  expect(primaryProcessFactForUnit(pilot, profile.unitId)).toMatchObject({status:'unverified',scope:'program'})
  expect(primaryProcessFactForUnit(pilot, 'druga-ustanova')).toBeNull()
  expect(hasProductCapability('zavrsni','completion_scan')).toBe(true)
  const scan = createCompletionScan({ startMode:'new', currentState:'topic', title:'Javne politike',
    mentor:'', deadline:'', materials:[], importedText:'' })
  expect(scan.missing).toContain('mentor')
  expect(scan.nextActions).toHaveLength(3)
})
