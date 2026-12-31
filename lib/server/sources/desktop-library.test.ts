import { expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { desktopText, localCroatian } from './shared-library'

it('pretražuje lokalne hrvatske članke s DOI-jem i bez njega te provjerava licencu',()=>{
  const dir=mkdtempSync(join(tmpdir(),'clanci-'))
  const env={PUBLIC_LIBRARY_DB:join(dir,'test.sqlite')}
  const db=new DatabaseSync(env.PUBLIC_LIBRARY_DB)
  try {
    db.exec(`CREATE TABLE works(id INTEGER PRIMARY KEY,repo TEXT,filename TEXT,hash TEXT,title TEXT,authors TEXT,license TEXT,body TEXT,url TEXT,lang TEXT);
      CREATE TABLE desktop_receipts(hash TEXT PRIMARY KEY,received INTEGER,pdf_url TEXT);
      CREATE VIRTUAL TABLE work_fts USING fts5(title,body,authors);
      INSERT INTO works VALUES(1,'Hrčak - Portal hrvatskih znanstvenih i stručnih časopisa','10.1234/abc','a','Studija','Ime Prezime','https://creativecommons.org/licenses/by/4.0/','Hrvatska hidrologija','https://hrcak.srce.hr/1','hr'),
      (2,'Dabar/repozitorij.ijf.hr','ijf:1','b','Porezi','Ime Prezime','https://creativecommons.org/licenses/by/4.0/','Hrvatska hidrologija','https://repozitorij.ijf.hr/object/ijf:1','hr');
      INSERT INTO work_fts(rowid,title,body,authors) SELECT id,title,body,authors FROM works;
      INSERT INTO desktop_receipts SELECT hash,unixepoch(),url||'/FILE0' FROM works;`)
    const rows=localCroatian('hidrologija',new Date(),env)
    expect(rows.flatMap(r=>r.provider).sort()).toEqual(['dabar','hrcak'])
    expect(localCroatian('10.1234/abc',new Date(),env)[0].doi).toBe('10.1234/abc')
    expect(desktopText(null,'https://repozitorij.ijf.hr/object/ijf:1/FILE0',env)?.body).toContain('hidrologija')
    db.exec("UPDATE works SET license='restricted'")
    expect(localCroatian('hidrologija',new Date(),env)).toEqual([])
    expect(desktopText('10.1234/abc',null,env)).toBeNull()
  } finally { db.close();rmSync(dir,{recursive:true,force:true}) }
})
