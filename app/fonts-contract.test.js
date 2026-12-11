import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const appDirectory = resolve(__dirname)

function sources(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === 'fonts' ? [] : sources(path)
    return /\.(css|jsx?|tsx?)$/.test(entry.name) && !/\.test\./.test(entry.name) ? [path] : []
  })
}

describe('Literata is self-hosted', () => {
  it('declares Literata with local woff2 files and ships the OFL license', () => {
    const css = readFileSync(join(appDirectory, 'globals.css'), 'utf8')
    expect(css).toContain("font-family: 'Literata'")
    for (const file of ['latin', 'latin-ext']) {
      for (const style of ['normal', 'italic']) {
        const name = `literata-${file}-wght-${style}.woff2`
        expect(css).toContain(`./fonts/${name}`)
        expect(existsSync(join(appDirectory, 'fonts', name))).toBe(true)
      }
    }
    expect(existsSync(join(appDirectory, 'fonts', 'OFL-Literata.txt'))).toBe(true)
  })

  it('never loads fonts from a third-party host at runtime', () => {
    const offenders = sources(appDirectory).filter((file) => /fonts\.(googleapis|gstatic)\.com/.test(readFileSync(file, 'utf8')))
    expect(offenders).toEqual([])
  })
})
