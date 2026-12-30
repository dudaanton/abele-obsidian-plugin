import { expect, it, vi } from 'vitest'
import { hostFileSave } from '@/node/hostFileEdit'

it('saves against the displayed canonical path and exact file version', async () => {
  const file = { cwd: '/sample', path: '/sample/file.txt', version: 'sample-version', offset: 1 }
  const call = vi.fn().mockResolvedValue({ ...file, change_id: 'sample-change' })
  const check = vi.fn()
  const save = hostFileSave({ client: { call }, check }, 'sample-chat', file)
  expect(call).not.toHaveBeenCalled()
  await save?.('new text')
  expect(call).toHaveBeenCalledExactlyOnceWith('host.v1.write', {
    chat_id: 'sample-chat',
    cwd: '/sample',
    path: '/sample/file.txt',
    if_version: 'sample-version',
    text: 'new text',
    op_id: expect.any(String),
  })
  expect(check).toHaveBeenCalledTimes(2)
  expect(
    hostFileSave({ client: { call }, check }, 'sample-chat', { ...file, next: 2 })
  ).toBeUndefined()
})

it('uses the confirmed version for each subsequent save in the same tab', async () => {
  const file = { cwd: '/sample', path: '/sample/file.ts', version: 'before', offset: 1 }
  const call = vi
    .fn()
    .mockResolvedValueOnce({ change_id: 'sample-change-1', version: 'after-first' })
    .mockResolvedValueOnce({ change_id: 'sample-change-2', version: 'after-second' })
  const save = hostFileSave({ client: { call }, check() {} }, 'sample-chat', file)!
  await save('first text')
  await save('second text')
  expect(call).toHaveBeenNthCalledWith(
    2,
    'host.v1.write',
    expect.objectContaining({
      if_version: 'after-first',
      text: 'second text',
    })
  )
  expect(call.mock.calls[0][1].op_id).not.toBe(call.mock.calls[1][1].op_id)
})
