import { expect, it, vi } from 'vitest'
import { linkIndexReadiness } from '../e2e/helpers/linkIndexReadiness'

it('requeues only missing notes once the index is idle and still waits for their links', () => {
  const notes = [{ path: 'Sample.md' }, { path: 'Missing.md' }, { path: 'Pending.md' }]
  const metadataCache = {
    initialized: true,
    linkResolverQueue: { items: { length: 1 }, runnable: { running: false } },
    resolvedLinks: { 'Sample.md': {} },
    getFileCache: (note: { path: string }) => (note === notes[2] ? null : {}),
    queueFileForLinkResolution: vi.fn(),
    computeFileMetadataAsync: vi.fn(),
  }
  const app = {
    metadataCache,
    workspace: { layoutReady: true },
    vault: { getMarkdownFiles: () => notes },
  }
  expect(linkIndexReadiness(app, true).ready).toBe(false)
  expect(metadataCache.queueFileForLinkResolution).not.toHaveBeenCalled()
  metadataCache.linkResolverQueue.items.length = 0
  expect(linkIndexReadiness(app, true).ready).toBe(false)
  expect(metadataCache.queueFileForLinkResolution).toHaveBeenCalledExactlyOnceWith(notes[1])
  expect(metadataCache.computeFileMetadataAsync).toHaveBeenCalledExactlyOnceWith(notes[2])
  Object.assign(metadataCache.resolvedLinks, { 'Missing.md': {}, 'Pending.md': {} })
  expect(linkIndexReadiness(app, false).ready).toBe(true)
})
