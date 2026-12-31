import { expect, it, vi } from 'vitest'
import {
  TokenConnectionRegistry,
  TOKEN_REGISTRY_KEY,
  type TokenConnectionRecord,
} from '@/sync/tokenConnectionRegistry'
import { physicalCopyPath } from '@/sync/localFolderPlacement'
import { LocalOnlyCopies, LOCAL_ONLY_COPIES } from '@/sync/localOnlyCopies'

it('keeps a selected copy fenced when a later exclusion write fails', async () => {
  const values = new Map<string, unknown>()
  let fail = false
  let registryWrites = 0
  const local = {
    loadLocalStorage: (key: string) => structuredClone(values.get(key) ?? null),
    saveLocalStorage: (key: string, value: unknown) => {
      if (fail && key === TOKEN_REGISTRY_KEY && ++registryWrites === 2)
        throw new Error('Storage unavailable')
      values.set(key, structuredClone(value))
    },
  }
  const registry = TokenConnectionRegistry.open(local)
  const id = registry.add()
  registry.storage(id).saveLocalStorage('abele-sync-token-state:local-only', ['Shared/Kept.md'])
  const copies = new LocalOnlyCopies(registry)
  fail = true
  await expect(copies.releaseSelected(id, ['Shared'])).rejects.toThrow('Storage unavailable')
  expect(new LocalOnlyCopies(TokenConnectionRegistry.open(local)).has('Shared/Kept.md')).toBe(true)
})

it('keeps the in-memory fence when the final release write fails', async () => {
  const values = new Map<string, unknown>()
  let failFinal = false
  const local = {
    loadLocalStorage: (key: string) => structuredClone(values.get(key) ?? null),
    saveLocalStorage: (key: string, value: unknown) => {
      if (
        failFinal &&
        key === LOCAL_ONLY_COPIES &&
        !(value as { path: string }[]).some((copy) => copy.path === 'Shared/Kept.md')
      ) {
        failFinal = false
        throw new Error('Final storage write failed')
      }
      values.set(key, structuredClone(value))
    },
  }
  const registry = TokenConnectionRegistry.open(local)
  const id = registry.add()
  registry.storage(id).saveLocalStorage('abele-sync-token-state:local-only', ['Shared/Kept.md'])
  const copies = new LocalOnlyCopies(registry)
  local.saveLocalStorage(LOCAL_ONLY_COPIES, [
    { id: 'sample-copy', path: 'Shared/Kept.md', ledgerId: 'sample-ledger' },
  ])
  copies.refresh()
  failFinal = true
  await expect(copies.releaseSelected(id, ['Shared'])).rejects.toThrow('Final storage write failed')
  expect(copies.has('Shared/Kept.md')).toBe(true)
  await copies.assertPublishSafe(async () => true)
  expect(copies.has('Shared/Kept.md')).toBe(true)
  expect(new LocalOnlyCopies(TokenConnectionRegistry.open(local)).has('Shared/Kept.md')).toBe(true)
})

it('follows a kept identity into another shared folder and through folder renames after restart', async () => {
  const values = new Map<string, unknown>()
  const local = {
    loadLocalStorage: (key: string) => structuredClone(values.get(key) ?? null),
    saveLocalStorage: (key: string, value: unknown) => {
      values.set(key, structuredClone(value))
    },
  }
  const registry = TokenConnectionRegistry.open(local)
  const id = registry.add()
  registry.storage(id).saveLocalStorage('abele-sync-token-state:local-only', ['Old/Kept.md'])
  const copies = new LocalOnlyCopies(registry)
  copies.renamed('Old/Kept.md', 'Shared/Moved.md')
  expect(copies.has('Shared/Moved.md')).toBe(true)
  expect(copies.has('Old/Kept.md')).toBe(false)
  const saved = local.loadLocalStorage(LOCAL_ONLY_COPIES) as { id: string; path: string }[]
  const restarted = new LocalOnlyCopies(TokenConnectionRegistry.open(local))
  restarted.renamed('Shared', 'Other shared')
  expect(restarted.has('Other shared/Moved.md')).toBe(true)
  expect(restarted.has('Shared/Moved.md')).toBe(false)
  await restarted.releaseSelected(id, ['Unrelated'])
  expect(restarted.has('Other shared/Moved.md')).toBe(true)
  expect((local.loadLocalStorage(LOCAL_ONLY_COPIES) as { id: string }[])[0].id).toBe(saved[0].id)
  await expect(
    restarted.releaseSelected(id, ['Other shared'], async () => {
      throw new Error('Ledger unavailable')
    })
  ).rejects.toThrow('Ledger unavailable')
  expect(restarted.has('Other shared/Moved.md')).toBe(true)
  const retire = vi.fn(async (held: (path: string) => boolean) => {
    expect(held('Other shared/Moved.md')).toBe(true)
    expect(restarted.has('Other shared/Moved.md')).toBe(true)
  })
  await restarted.releaseSelected(id, ['Other shared'], retire)
  expect(retire).toHaveBeenCalledOnce()
  expect(
    new LocalOnlyCopies(TokenConnectionRegistry.open(local)).has('Other shared/Moved.md')
  ).toBe(false)
})

it('retires a deleted kept identity durably so restart and a later ordinary file are not fenced', async () => {
  const values = new Map<string, unknown>()
  const local = {
    loadLocalStorage: (key: string) => structuredClone(values.get(key) ?? null),
    saveLocalStorage: (key: string, value: unknown) => {
      values.set(key, structuredClone(value))
    },
  }
  const registry = TokenConnectionRegistry.open(local),
    id = registry.add()
  registry.storage(id).saveLocalStorage('abele-sync-token-state:local-only', ['Old/Kept.md'])
  const copies = new LocalOnlyCopies(registry)
  copies.renamed('Old/Kept.md', 'Shared/Kept.md')
  copies.deleted('Shared/Kept.md', () => false)
  const restarted = new LocalOnlyCopies(TokenConnectionRegistry.open(local))
  await expect(restarted.assertPublishSafe(async () => false)).resolves.toBeUndefined()
  expect(restarted.has('Shared/Kept.md')).toBe(false)
})

it.each(['Shared/note.md', 'shared'])(
  'keeps a surviving case-distinct identity when deleting %s',
  async (deleted) => {
    const values = new Map<string, unknown>()
    const local = {
      loadLocalStorage: (key: string) => structuredClone(values.get(key) ?? null),
      saveLocalStorage: (key: string, value: unknown) => {
        values.set(key, structuredClone(value))
      },
    }
    const registry = TokenConnectionRegistry.open(local),
      id = registry.add()
    registry.storage(id).saveLocalStorage('abele-sync-token-state:local-only', ['Old/Note.md'])
    registry
      .storage(id)
      .saveLocalStorage('abele-sync-token-state:local-only-pending', ['Shared/Note.md'])
    const copies = new LocalOnlyCopies(registry)
    copies.renamed('Old/Note.md', 'Shared/Note.md')
    registry.storage(id).saveLocalStorage('abele-sync-token-state:local-only', ['Shared/Note.md'])
    copies.refresh()
    const exists = vi.fn((path: string) => path === 'Shared/Note.md')
    copies.deleted(deleted, exists)
    expect(exists).toHaveBeenCalledWith('Shared/Note.md')
    const restarted = new LocalOnlyCopies(TokenConnectionRegistry.open(local))
    expect(restarted.has('Shared/Note.md')).toBe(true)
    await expect(
      restarted.assertPublishSafe(async (path) => path === 'Shared/Note.md')
    ).resolves.toBeUndefined()
  }
)

it('allows explicitly forgetting a missing copy after delete persistence failed, but refuses an existing file', async () => {
  const values = new Map<string, unknown>()
  let broken = false
  const local = {
    loadLocalStorage: (key: string) => structuredClone(values.get(key) ?? null),
    saveLocalStorage: (key: string, value: unknown) => {
      if (broken) throw new Error('Storage unavailable')
      values.set(key, structuredClone(value))
    },
  }
  const registry = TokenConnectionRegistry.open(local),
    id = registry.add()
  registry.storage(id).saveLocalStorage('abele-sync-token-state:local-only', ['Sample/Kept.md'])
  const copies = new LocalOnlyCopies(registry)
  broken = true
  expect(() => copies.deleted('Sample/Kept.md', () => false)).toThrow()
  const restarted = new LocalOnlyCopies(TokenConnectionRegistry.open(local))
  const report = vi.fn()
  await expect(restarted.assertPublishSafe(async () => false, report)).rejects.toThrow('kept-copy')
  expect(report).toHaveBeenCalledWith(['Sample/Kept.md'])
  await expect(restarted.forgetMissing('Sample/Kept.md', async () => true)).rejects.toThrow(
    'exists'
  )
  broken = false
  await restarted.forgetMissing('Sample/Kept.md', async () => false)
  await expect(
    new LocalOnlyCopies(TokenConnectionRegistry.open(local)).assertPublishSafe(async () => false)
  ).resolves.toBeUndefined()
})

it.each(['throw', 'lost-write'])(
  'keeps a moved copy fenced when identity storage has a %s failure',
  async (failure) => {
    const values = new Map<string, unknown>()
    let broken = false
    const local = {
      loadLocalStorage: (key: string) => structuredClone(values.get(key) ?? null),
      saveLocalStorage: (key: string, value: unknown) => {
        if (broken && key === LOCAL_ONLY_COPIES) {
          if (failure === 'throw') throw new Error('Storage unavailable')
          return
        }
        values.set(key, structuredClone(value))
      },
    }
    const registry = TokenConnectionRegistry.open(local)
    const id = registry.add()
    registry.storage(id).saveLocalStorage('abele-sync-token-state:local-only', ['Old/Kept.md'])
    const copies = new LocalOnlyCopies(registry)
    broken = true
    expect(() => copies.renamed('Old/Kept.md', 'Shared/Kept.md')).toThrow()
    expect(copies.has('Shared/Kept.md')).toBe(true)
    copies.refresh()
    expect(copies.has('Shared/Kept.md')).toBe(true)
    const restarted = new LocalOnlyCopies(TokenConnectionRegistry.open(local))
    await expect(
      restarted.assertPublishSafe(async (path) => path === 'Shared/Kept.md')
    ).rejects.toThrow('kept-copy')
    broken = false
    copies.renamed('Shared/Kept.md', 'Shared/Again.md')
    expect(copies.has('Shared/Again.md')).toBe(true)
    expect(new LocalOnlyCopies(TokenConnectionRegistry.open(local)).has('Shared/Again.md')).toBe(
      true
    )
    await expect(
      new LocalOnlyCopies(TokenConnectionRegistry.open(local)).assertPublishSafe(
        async (path) => path === 'Shared/Again.md'
      )
    ).resolves.toBeUndefined()
  }
)

it.each(['file', 'group'] as const)('finds persisted %s fences in the mapped folder', (kind) => {
  const record = {
    scope: { kind, id: 'sample', path: 'Shared/Selection.md' },
    scopePlacement: { server: 'Shared', local: 'Mounted' },
    state: { 'abele-sync-token-state:local-only-pending': ['Shared/Kept.md'] },
  } as unknown as TokenConnectionRecord
  const registry = { records: () => [record], localStorage: { loadLocalStorage: () => null } }
  const copies = new LocalOnlyCopies(registry as unknown as TokenConnectionRegistry)
  expect(physicalCopyPath(record, 'Shared/Kept.md')).toBe('Mounted/Kept.md')
  expect(copies.snapshot()('Mounted/Kept.md')).toBe(true)
})
