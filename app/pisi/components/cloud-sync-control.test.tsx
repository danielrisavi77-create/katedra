// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { resolvePostAuthRedirect } from '../../../lib/auth/post-auth-redirect'
import { CloudSyncConflictDialog, CloudSyncControl, RemoteProjectsList } from './cloud-sync-control'

afterEach(cleanup)

describe('CloudSyncControl', () => {
  it('uključivanje traži izričit pristanak', () => {
    const onEnable = vi.fn()
    render(<CloudSyncControl status="off" lastSyncedAt="" loggedIn onEnable={onEnable} onDisable={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: /Samo na ovom uređaju/ }))
    const enable = screen.getByRole('button', { name: 'Uključi spremanje na račun' })
    expect((enable as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(enable)
    expect(onEnable).toHaveBeenCalledTimes(1)
  })

  it('prijava vraća u radni prostor parametrom koji prijava stvarno čita, uz istu zaštitu od tuđih adresa', () => {
    render(<CloudSyncControl status="unavailable" lastSyncedAt="" loggedIn={false} onEnable={vi.fn()} onDisable={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: /Samo na ovom uređaju/ }))
    const params = new URL(screen.getByRole('link', { name: 'Prijavi se' }).getAttribute('href') || '', 'https://katedra.test').searchParams
    expect([...params.keys()]).toEqual(['redirect'])
    // Zapamćeni projekt bi inače odlučio umjesto poveznice; ovako je odredište izričito.
    expect(resolvePostAuthRedirect(params.get('redirect'), { getItem: () => '{"projectId":"drugi"}' })).toBe('/pisi')
    // Negativna kontrola: tuđa adresa u istom parametru ne prolazi.
    expect(resolvePostAuthRedirect('https://tudja.example/pisi')).toBe('/pisi')
    expect(resolvePostAuthRedirect('//tudja.example')).toBe('/pisi')
  })

  it('isključivanje s brisanjem traži potvrdu', () => {
    const onDisable = vi.fn()
    vi.spyOn(window, 'confirm').mockReturnValueOnce(false)
    render(<CloudSyncControl status="synced" lastSyncedAt="" loggedIn onEnable={vi.fn()} onDisable={onDisable} />)
    fireEvent.click(screen.getByRole('button', { name: /Spremanje na račun uključeno/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Isključi i obriši s računa' }))
    expect(onDisable).not.toHaveBeenCalled()
  })
})

describe('CloudSyncConflictDialog i popis', () => {
  it('nudi oba izbora i ništa ne radi sam', () => {
    const onResolve = vi.fn()
    const remote = { projectKey: 'p1', title: 'T', revision: 2, hash: 'a'.repeat(64), updatedAt: '2026-12-11T10:00:00Z', bytes: 1, manuscript: {} as never }
    render(<CloudSyncConflictDialog conflict={{ remote }} onResolve={onResolve} />)
    expect(onResolve).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Zadrži verziju s ovog uređaja' }))
    expect(onResolve).toHaveBeenCalledWith('local')
  })

  it('popis ne prikazuje projekt koji je već otvoren', () => {
    render(<RemoteProjectsList localProjectIds={['p1']} projects={[{ projectKey: 'p1', title: 'Ovaj', revision: 1, hash: '', updatedAt: '', bytes: 1 }, { projectKey: 'p2', title: 'Drugi rad', revision: 1, hash: '', updatedAt: '', bytes: 1 }]} />)
    expect(screen.queryByText('Ovaj')).toBeNull()
    expect(screen.getByRole('link', { name: /Drugi rad/ }).getAttribute('href')).toBe('/pisi?projectId=p2')
  })
})
