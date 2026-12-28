import { expect, it, vi } from 'vitest'
import { shrinkOriginals } from '@/media/shrinkOriginals'
import { publishShrunkPicture } from '@/media/shrinkBatch'
import { equalMediaBytes } from '@/helpers/mediaDeduplication'
import { GlobalStore } from '@/stores/GlobalStore'
import { buildFakeVault } from '../helpers/fakeVault'

const root =
  '.trash/shrink-pictures-v2-2030-01-02T03-04-05.000Z-12345678-1234-1234-1234-123456789abc'
const original = Uint8Array.of(10, 20, 30).buffer
const written = Uint8Array.of(11, 12).buffer
const path = 'sample.jpg'
const copy = root + '/' + path
const methods = [
  'stat',
  'list',
  'read',
  'readBinary',
  'exists',
  'mkdir',
  'write',
  'writeBinary',
  'remove',
  'rmdir',
] as const
const phases = ['shrink', 'restore', 'recreate', 'delete'] as const
type Phase = (typeof phases)[number]
type Fault = 'before' | 'after' | 'partial' | 'stop'

async function exercise(phase: Phase, keep: boolean, at: number, fault: Fault) {
  const app = buildFakeVault(phase === 'recreate' ? [] : [{ path }])
  const { vault } = app
  const adapter = vault.adapter
  Object.assign(GlobalStore.getInstance(), { _app: app })
  const store = shrinkOriginals(app as never)
  let removedCopy = false
  let verifiedSmall = false
  if (phase === 'shrink') await vault.modifyBinary(vault.getFileByPath(path)!, original)
  else {
    await store.backup(root, path, original, written, () => {})
    await store.confirm(root, path)
    if (phase !== 'recreate') await vault.modifyBinary(vault.getFileByPath(path)!, written)
    await store.finish()
  }
  const items = await store.collect()

  let calls = 0
  let stopped = false
  const error = Object.assign(new Error('Injected storage failure'), { code: 'EIO' })
  const spies = methods.map((method) => {
    const operation = adapter[method].bind(adapter) as (...args: unknown[]) => Promise<unknown>
    return vi.spyOn(adapter, method).mockImplementation((async (...args: unknown[]) => {
      const hit = ++calls === at
      if (hit && fault === 'stop') stopped = true
      if (hit && fault === 'before') throw error
      if (hit && fault === 'partial' && method === 'writeBinary') {
        await operation(args[0], (args[1] as ArrayBuffer).slice(0, 1))
        throw error
      }
      const result = await operation(...args)
      if (method === 'remove' && args[0] === copy) removedCopy = true
      if (hit && (fault === 'after' || fault === 'partial')) throw error
      if (method === 'readBinary' && args[0] === path && result instanceof ArrayBuffer)
        verifiedSmall ||= equalMediaBytes(result, written)
      return result
    }) as (typeof adapter)[typeof method])
  })

  try {
    if (phase === 'restore' || phase === 'recreate') await store.restore(items, () => stopped)
    else if (phase === 'delete') await store.remove(items, () => stopped)
    else {
      try {
        await publishShrunkPicture(
          {
            backup: () => store.backup(root, path, original, written, () => {}),
            async replace() {
              if (stopped) return false
              await vault.modifyBinary(vault.getFileByPath(path)!, written)
              return true
            },
            readBack: () => adapter.readBinary(path),
            confirm: () => store.confirm(root, path),
            discard: () => store.discard(root, path),
          },
          written,
          keep
        )
      } finally {
        await store.finish()
      }
    }
  } catch (reason) {
    if (reason !== error) throw reason
  } finally {
    for (const spy of spies) spy.mockRestore()
  }

  const current = (await adapter.stat(path)) && (await adapter.readBinary(path))
  const archived = (await adapter.stat(copy)) && (await adapter.readBinary(copy))
  const wholeAtPath = current !== null && equalMediaBytes(current, original)
  const smallAtPath = current !== null && equalMediaBytes(current, written)
  const wholeInArchive = archived !== null && equalMediaBytes(archived, original)
  const scenario = `${phase}, keep=${keep}, ${fault} at storage call ${at}`
  const intentionalDisposal = phase === 'delete' || (phase === 'shrink' && !keep)
  expect(
    wholeAtPath ||
      wholeInArchive ||
      (smallAtPath && removedCopy && verifiedSmall && intentionalDisposal),
    scenario
  ).toBe(true)
  const reopened = shrinkOriginals(app as never)
  const retained = await reopened.collect()
  if (phase === 'shrink' && keep && smallAtPath) expect(wholeInArchive, scenario).toBe(true)
  const member = expect.objectContaining({ root, path })
  if (!wholeAtPath && wholeInArchive) expect(retained, scenario).toContainEqual(member)
  if (!wholeAtPath && !smallAtPath) {
    expect(retained, scenario).toContainEqual(member)
    expect(await reopened.remove(retained), scenario).toBeGreaterThan(0)
    expect(await adapter.readBinary(copy), scenario).toEqual(original)
  }
  if (retained.some((item) => item.root === root && item.path === path)) {
    let remaining = await shrinkOriginals(app as never).collect()
    // Reopen between attempts and fail on a permanent recovery dead end.
    for (let attempt = 0; remaining.length && attempt < 3; attempt++) {
      const retry = shrinkOriginals(app as never)
      await retry.restore(remaining)
      remaining = await shrinkOriginals(app as never).collect()
    }
    expect(remaining, scenario).toEqual([])
    expect(await adapter.readBinary(path), scenario).toEqual(original)
  }
  return calls
}

it('retains a whole picture and protects the only original after interruptions at storage boundaries', async ({
  onTestFinished,
}) => {
  const debug = vi.spyOn(console, 'debug').mockImplementation(() => {})
  onTestFinished(() => debug.mockRestore())
  let seed = 0x194a45
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 2 ** 32
  }
  for (const phase of phases) {
    for (const keep of phase === 'shrink' ? [false, true] : [true]) {
      const calls = await exercise(phase, keep, Infinity, 'before')
      const boundaries = Array.from({ length: calls }, (_, index) => index + 1)
      while (boundaries.length) {
        const [at] = boundaries.splice(Math.floor(random() * boundaries.length), 1)
        const faults: Fault[] = ['before', 'after', 'partial', 'stop']
        const offset = Math.floor(random() * faults.length)
        for (const fault of [...faults.slice(offset), ...faults.slice(0, offset)])
          await exercise(phase, keep, at, fault)
      }
    }
  }
}, 60_000)
