import { expect, it } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import { MemoryStateStore, sha256 } from '@abele/sync-sdk/core'
import { ObsidianFileSystem } from '@/sync/ObsidianFileSystem'
import { requireExternalLifecycleSafety } from '@/sync/external/pluginSafety'
import { buildFakeVault } from '../helpers/fakeVault'
import { withDesktopFs } from '../helpers/fakeDesktopFs'

const root = '.obsidian/plugins/abele/sync-conditional'
const bytes = (text: string) => new TextEncoder().encode(text)

/** A device on which the app was killed while files were being received. */
async function stuck(desktop: boolean) {
  const app = buildFakeVault(
    [
      { path: 'Notes/kept.md', content: 'old kept', mtime: 10 },
      { path: 'Notes/gone.md', content: 'old gone', mtime: 10 },
    ],
    { movesFolders: true }
  )
  if (desktop) withDesktopFs(app, { root: '/abandoned-receipts/' })
  const state = new MemoryStateStore()
  const disk = app.vault.adapter
  const before = new ObsidianFileSystem(app as never)
  const replace = async (path: string, was: string, now: string, receipt: string) =>
    expect(
      await before.conditionalFile({
        path,
        expected: { size: was.length, mtime: 10, sha: await sha256(bytes(was)) },
        effect: { kind: 'write', bytes: bytes(now), mtime: 20, receipt },
      })
    ).toBe(true)
  await replace('Notes/kept.md', 'old kept', 'new kept', 'sample-named')
  await replace('Notes/gone.md', 'old gone', 'new gone', 'sample-forgotten')
  for (const receipt of ['sample-named-new', 'sample-forgotten-new'])
    await before.conditionalFile({
      path: `Notes/${receipt}.md`,
      expected: null,
      effect: { kind: 'write', bytes: bytes(receipt), mtime: 20, receipt },
    })
  await state.setMeta('pull-write:one', JSON.stringify({ receiptId: 'sample-named' }))
  await state.setMeta(
    'pull-cleanup:two',
    JSON.stringify({ pending: { receiptId: 'sample-named-new' } })
  )
  const start = async (fs = new ObsidianFileSystem(app as never)) => {
    await fs.recover()
    await fs.settleAbandonedReceipts(state)
    return fs
  }
  const check = (starting: boolean) =>
    requireExternalLifecycleSafety(
      app as never,
      new IDBFactory(),
      ...([undefined, true, undefined, () => {}, {}] as const),
      ...([false, false, false, true, starting] as const)
    )
  const inside = async (area: string) => {
    if (!(await disk.stat(`${root}/${area}`))) return []
    const { files, folders } = await disk.list(`${root}/${area}`)
    return [...files, ...folders].map((path) => path.slice(path.lastIndexOf('/') + 1)).sort()
  }
  return { app, disk, state, start, check, inside }
}

it.each([false, true])(
  'starts whatever a killed app left of its downloads, and keeps what the ledger names (computer=%s)',
  async (desktop) => {
    const s = await stuck(desktop)
    const fs = await s.start()
    await expect(s.check(true)).resolves.toBeUndefined()
    expect(await s.inside('completed')).toEqual(['sample-named.json'])
    expect(await s.inside('objects')).toEqual(['sample-named'])
    // The replaced file stays in private retention.
    expect(await s.disk.read(`${root}/trash/sample-forgotten/victim`)).toBe('old gone')
    expect(await s.disk.read('Notes/gone.md')).toBe('new gone')
    expect(await s.disk.read('Notes/sample-forgotten-new.md')).toBe('sample-forgotten-new')

    // A connection that leaves still has to be settled completely.
    await expect(s.check(false)).rejects.toThrow('recovery is unfinished')
    await fs.discardInstallation('sample-named')
    await fs.discardInstallation('sample-named-new')
    await expect(s.check(false)).resolves.toBeUndefined()
  }
)

it.each([false, true])(
  'never deletes bytes that an interrupted operation still holds (computer=%s)',
  async (desktop) => {
    const s = await stuck(desktop)
    const intent = (kind: string, id: string) =>
      JSON.stringify({
        ...{ path: 'Notes/kept.md', destination: 'Notes/kept.md', kind, checked: true },
        ...{ expected: null, data: `${root}/objects/${id}/data` },
      })
    for (const folder of ['objects', 'review', 'objects/held', 'objects/empty', 'objects/broken'])
      if (!(await s.disk.stat(`${root}/${folder}`))) await s.disk.mkdir(`${root}/${folder}`)
    const write = (path: string, text: string) =>
      s.disk.writeBinary(`${root}/${path}`, bytes(text).buffer)
    await write('objects/held/intent.json', intent('write', 'held'))
    await write('objects/held/data', 'only copy')
    await write('review/held.json', intent('write', 'held'))
    await write('objects/empty/intent.json', '{"pa')
    await write('objects/broken/victim', 'displaced file')
    await write('objects/broken/unknown', 'something else')
    await s.start()
    await s.start()
    await expect(s.check(true)).resolves.toBeUndefined()
    expect(await s.inside('objects')).toEqual(['sample-named'])
    expect(await s.inside('review')).toEqual([])
    expect(await s.inside('retiring')).toEqual([])
    const kept: string[] = []
    for (const id of await s.inside('recovered'))
      for (const path of (await s.disk.list(`${root}/recovered/${id}`)).files)
        kept.push(await s.disk.read(path))
    expect(kept).toEqual(expect.arrayContaining(['only copy', 'displaced file', 'something else']))
  }
)

it.each([false, true])(
  'forgets an operation that was refused before its folder existed (computer=%s)',
  async (desktop) => {
    const s = await stuck(desktop)
    const folders = ['review', 'objects/begun', 'objects/begun/restore-plans']
    for (const folder of folders) await s.disk.mkdir(`${root}/${folder}`)
    const intent = { path: 'Nowhere/yet.md', destination: 'Nowhere/yet.md', kind: 'write' }
    const record = bytes(JSON.stringify({ ...intent, expected: null, data: 'none' })).buffer
    for (const path of [
      'objects/begun/intent.json',
      'review/begun.json',
      'objects/begun/data-restored',
    ])
      await s.disk.writeBinary(`${root}/${path}`, record)
    await s.start()
    await s.start()
    expect(await s.inside('objects')).toEqual(['sample-named'])
    expect([await s.inside('review'), await s.inside('retiring')]).toEqual([[], []])
  }
)

it('touches nothing while the ledger cannot say what it still needs', async () => {
  const s = await stuck(false)
  s.state.metadataKeys = async () => {
    throw new Error('Sample ledger failure')
  }
  await expect(s.start()).rejects.toThrow('Sample ledger failure')
  expect(await s.inside('completed')).toEqual(['sample-forgotten.json', 'sample-named.json'])
})
