import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { sha256 } from '@abele/sync-sdk/core'
import { ObsidianFileSystem } from '@/sync/ObsidianFileSystem'
import { BoundedVaultIo } from '@/sync/boundedVaultIo'
import { CHECKED_LEASE_MS } from '@/sync/vaultPathLinks'
import { buildFakeVault } from '../helpers/fakeVault'

const MIB = 1024 * 1024
const incoming = new TextEncoder().encode('incoming sample')

/** A checked host that needs longer than the lease to hash the file moved aside. */
async function slowVictim(
  app: ReturnType<typeof buildFakeVault>,
  size: number,
  moved?: (path: string) => Promise<void>
) {
  const old = new Uint8Array(size).fill(41)
  await app.vault.adapter.writeBinary('sample.bin', old.buffer, { mtime: 1000 })
  const read = app.vault.adapter.readBinary.bind(app.vault.adapter)
  // A phone with range reads verifies a large file in full; the fake adapter has no ranges.
  vi.spyOn(BoundedVaultIo.prototype, 'fingerprint').mockImplementation(async (path) => {
    if (path.endsWith('/victim') && size > MIB)
      await new Promise((resolve) => setTimeout(resolve, CHECKED_LEASE_MS + 500))
    const bytes = new Uint8Array(await read(path))
    const mtime = (await app.vault.adapter.stat(path))!.mtime
    return { size: bytes.length, mtime, sha: await sha256(bytes) } as never
  })
  const rename = app.vault.adapter.rename.bind(app.vault.adapter)
  app.vault.adapter.rename = async (from: string, to: string) => {
    await rename(from, to)
    if (from === 'sample.bin') await moved?.(to)
  }
  const disk = new ObsidianFileSystem(app as never)
  const replace = disk.conditionalFile({
    path: 'sample.bin',
    expected: { size, mtime: 1000, sha: await sha256(old) },
    effect: { kind: 'write', bytes: incoming, mtime: 2000 },
  })
  return { replace, read }
}
beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it('replaces a large file whose old bytes hash slower than the lease lasts', async () => {
  const loud = vi.spyOn(console, 'error').mockImplementation(() => {})
  const app = buildFakeVault([])
  const { replace } = await slowVictim(app, 9 * MIB)
  await vi.advanceTimersByTimeAsync(20_000)
  expect(await replace).toBe(true)
  expect(await app.vault.adapter.read('sample.bin')).toBe('incoming sample')
  expect((await app.vault.adapter.list('')).files).toEqual(['sample.bin'])
  expect(loud).not.toHaveBeenCalled()
})

it('still verifies a small file before the new one takes its place', async () => {
  const app = buildFakeVault([])
  const edited = new Uint8Array(64).fill(42)
  const { replace, read } = await slowVictim(app, 64, async (victim) => {
    await app.vault.adapter.writeBinary(victim, edited.buffer, { mtime: 1000 })
  })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  await vi.advanceTimersByTimeAsync(20_000)
  expect(await replace).toBe(false)
  expect(new Uint8Array(await read('sample.bin'))).toEqual(edited)
})

it('keeps a last edit that size and date did not show as a visible copy', async () => {
  const edited = new Uint8Array(9 * MIB).fill(42)
  const app = buildFakeVault([])
  const { replace, read } = await slowVictim(app, 9 * MIB, async (victim) => {
    await app.vault.adapter.writeBinary(victim, edited.buffer, { mtime: 1000 })
  })
  await vi.advanceTimersByTimeAsync(20_000)
  expect(await replace).toBe(true)
  expect(await app.vault.adapter.read('sample.bin')).toBe('incoming sample')
  const copy = (await app.vault.adapter.list('')).files.find((path) => path !== 'sample.bin')!
  expect(copy).toContain('Conflicted copy')
  const kept = new Uint8Array(await read(copy))
  expect(await sha256(kept)).toBe(await sha256(edited))
})
