import { afterEach, expect, it, vi } from 'vitest'
import { createHistoryFixture } from '../e2e/helpers/historyFixture'

afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
})

it('publishes each native note before another write can overtake its indexing', async () => {
  vi.useFakeTimers()
  const files = new Map<string, { path: string }>()
  const metadata = new Set<string>()
  const create = vi.fn(async (path: string) => {
    // Model a host index update overtaken by the next native write.
    for (const pending of files.keys()) if (!metadata.has(pending)) files.delete(pending)
    const file = { path }
    files.set(path, file)
    setTimeout(() => metadata.add(path), 100)
    return file
  })
  const injected = new Function(
    `return (${createHistoryFixture.toString()})`
  )() as typeof createHistoryFixture
  const result = injected(
    {
      vault: { create, getAbstractFileByPath: (path) => files.get(path) ?? null },
      metadataCache: {
        getFileCache: (file) => (metadata.has(file.path) ? { frontmatter: {} } : null),
      },
    },
    { 'sample-a.md': 'sample', 'sample-b.md': 'sample' }
  )
  await vi.advanceTimersByTimeAsync(500)
  await result
  expect([...files.keys()]).toEqual(['sample-a.md', 'sample-b.md'])
  expect(create).toHaveBeenCalledTimes(2)
})

it('reports a missing publication without replaying the native create', async () => {
  vi.useFakeTimers()
  const create = vi.fn(async (path: string) => ({ path }))
  const result = createHistoryFixture(
    {
      vault: { create, getAbstractFileByPath: () => null },
      metadataCache: { getFileCache: () => null },
    },
    { 'sample-missing.md': 'sample' }
  ).catch((error: unknown) => error)
  await vi.advanceTimersByTimeAsync(30_100)
  expect(await result).toBeInstanceOf(Error)
  expect(String(await result)).toContain('sample-missing.md')
  expect(create).toHaveBeenCalledOnce()
})
