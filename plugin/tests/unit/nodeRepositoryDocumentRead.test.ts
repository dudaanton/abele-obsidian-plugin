import { expect, it, vi } from 'vitest'
import type { NodeClient } from '@abele/node-client'
import { NodeDocumentSource } from '@/node/NodeFilesModel'

it.each([false, true])(
  'refreshes a live repository read once after an observation expires (persistent: %s)',
  async (persistent) => {
    const stale = Object.assign(new Error('stale_revision'), { code: 'stale_revision' })
    const observe = vi
      .fn()
      .mockResolvedValueOnce({ revision: { kind: 'working', id: 'first' } })
      .mockResolvedValue({ revision: { kind: 'working', id: 'fresh' } })
    const blob = vi.fn().mockRejectedValueOnce(stale)
    if (persistent) blob.mockRejectedValue(stale)
    else
      blob.mockResolvedValue({
        content_id: 'a'.repeat(64),
        size: 6,
        binary: false,
        requires_larger_load: false,
        too_large: false,
      })
    const content = vi.fn().mockResolvedValue({ offset: 0, total: 6, base64: btoa('sample') })
    const source = new NodeDocumentSource(
      { repository: { observe, blob, content } } as unknown as NodeClient,
      'sample-worktree',
      true
    )
    if (persistent)
      await expect(source.read('sample.ts')).rejects.toMatchObject({ code: 'stale_revision' })
    else
      expect(await source.read('sample.ts')).toMatchObject({
        text: 'sample',
        contentId: 'a'.repeat(64),
      })
    expect(observe).toHaveBeenCalledTimes(2)
    expect(blob).toHaveBeenCalledTimes(2)
    expect(blob.mock.calls[1][0].revision).toEqual({ kind: 'working', id: 'fresh' })
  }
)
