import { expect, it, vi } from 'vitest'
import { previewHostRewind } from '@/ai/rewind/hostRewind'

it('reads every preview page and never restores a file while planning', async () => {
  const page = { path: '/sample/file', can_restore: true, offset: 1 }
  const call = vi
    .fn()
    .mockResolvedValueOnce({ ...page, text: 'old\n', next: 2 })
    .mockResolvedValueOnce({ ...page, offset: 2, text: 'body' })
    .mockResolvedValueOnce({ ...page, text: 'new\nbody', can_restore: false })
  await expect(
    previewHostRewind({ client: { call }, check: vi.fn() }, 'sample-chat', 'sample-change')
  ).resolves.toEqual({
    path: '/sample/file',
    before: 'old\nbody',
    current: 'new\nbody',
    canRestore: false,
  })
  expect(call.mock.calls.map(([method, args]) => [method, args.side, args.offset])).toEqual([
    ['host.v1.preview', 'before', 1],
    ['host.v1.preview', 'before', 2],
    ['host.v1.preview', 'current', 1],
  ])
})
