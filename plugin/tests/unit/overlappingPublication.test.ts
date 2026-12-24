import { expect, it } from 'vitest'
import { ObsidianFileSystem } from '@/sync/ObsidianFileSystem'
import { buildFakeVault } from '../helpers/fakeVault'

const bytes = (value: string) => new TextEncoder().encode(value)

/** Somebody else puts a file at `path` at the very moment this operation publishes there. */
async function overtaken(path: string, theirs: string) {
  const app = buildFakeVault([])
  const adapter = app.vault.adapter
  const rename = adapter.rename,
    write = adapter.writeBinary.bind(adapter)
  let once = true
  adapter.rename = async function (...args) {
    if (args[1] === path && once) {
      once = false
      await write(path, bytes(theirs).buffer)
      throw Object.assign(new Error('occupied'), { code: 'EEXIST' })
    }
    await rename.apply(this, args)
  }
  const disk = new ObsidianFileSystem(app as never)
  const effect = { kind: 'write' as const, bytes: bytes('incoming'), mtime: 1000 }
  await disk
    .conditionalFile({ path, expected: null, effect: { ...effect, receipt: 'overtaken' } })
    .catch(() => false)
  const shown = (await adapter.list('')).files
  return { shown, read: () => adapter.read(path) }
}

it('makes no copy of incoming bytes that another connection has just put there', async () => {
  const { shown, read } = await overtaken('sample.bin', 'incoming')
  expect(shown).toEqual(['sample.bin'])
  expect(await read()).toBe('incoming')
})

it('still keeps both when what was put there is something else', async () => {
  const { shown, read } = await overtaken('sample.bin', 'my own words')
  expect(shown).toHaveLength(2)
  expect(await read()).toBe('my own words')
})
