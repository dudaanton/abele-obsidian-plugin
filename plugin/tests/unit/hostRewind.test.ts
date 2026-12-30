import { expect, it, vi } from 'vitest'
import { prepareHostRestore, previewHostRewind } from '@/ai/rewind/hostRewind'

it('sends restore only when the prepared action is invoked', async () => {
  const page = { path: '/sample/file', can_restore: true, offset: 1, text: 'sample' }
  const call = vi
    .fn()
    .mockResolvedValueOnce(page)
    .mockResolvedValueOnce(page)
    .mockResolvedValueOnce({ change_id: 'sample-change', path: page.path })
  const prepared = await prepareHostRestore(
    { client: { call }, check: vi.fn() },
    'sample-chat',
    'sample-change'
  )
  expect(call).toHaveBeenCalledTimes(2)
  await prepared.restore()
  await prepared.restore()
  expect(call).toHaveBeenCalledTimes(3)
  expect(call).toHaveBeenLastCalledWith('host.v1.restore', {
    chat_id: 'sample-chat',
    change_id: 'sample-change',
    op_id: expect.any(String),
  })
})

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
