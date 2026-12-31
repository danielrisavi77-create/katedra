import {createHash} from 'node:crypto'
import {it,expect} from 'vitest'
import {mergeScan} from './scan-ocr'
const sha = (s:string) => createHash('sha256').update(s).digest('hex')
const text = 'Kvaliteta skeniranog izvora mora biti dovoljna za čitanje teksta na drugoj stranici rada.'
const row = {page:2,accepted:true,confidence:94,text,textSha256:sha(text)}
const input = {pages:[[{str:'Prva stranica'}],[]],labels:['7','8']}
const result = {pageCount:2,sha256:sha('pdf'),pages:[row]}
it('binds OCR to the PDF and physical page, retaining printed labels and native text',()=>{
  const parsed = mergeScan(input,Buffer.from('pdf'),result)
  expect(parsed.pages[0]).toBe(input.pages[0])
  expect(parsed.pages[1][0].str).toBe(text)
  expect(parsed.labels).toEqual(['7','8'])
  for (const change of [{page:1},{page:3},{confidence:52},{text:text+' changed'},{accepted:false}]) {
    expect(mergeScan(input,Buffer.from('pdf'),{...result,pages:[{...row,...change}]})).toEqual(input)
  }
  expect(mergeScan(input,Buffer.from('other'),result)).toEqual(input)
})
it('requires a complete visible number sequence for alternating OCR margins',()=>{
  const read=(lines:string[])=>mergeScan({pages:lines.map(()=>[]),labels:null},Buffer.from('pdf'),{
    ...result,pageCount:lines.length,pages:lines.map((s,i)=>({...row,page:i+1,text:s,textSha256:sha(s)})),
  }).labels
  expect(read([text+'\n34','35\n'+text,text+'\n36'])).toEqual(['34','35','36'])
  expect(read([text+'\n34',text,text+'\n36'])).toBeNull()
})
