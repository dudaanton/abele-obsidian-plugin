import { expect, it, vi } from 'vitest'
import { followFolderRun } from '@/node/followFolderRun'

it('drains terminal hook output even when the authoritative receipt arrives first', async () => {
  const page = (next: number, text: string) => ({
    run_id: 'sample-operation',
    state: 'exited',
    next,
    chunks: text ? [{ stream: 'stderr', text }] : [],
  })
  let release!: () => void
  const delayed = new Promise<void>((resolve) => {
    release = resolve
  })
  const call = vi
    .fn()
    .mockImplementationOnce(async () => {
      await delayed
      return page(1, 'checking\n')
    })
    .mockResolvedValueOnce(page(2, 'hook failed\n'))
    .mockResolvedValueOnce(page(2, ''))
  const publish = vi.fn()
  const receipt = { state: 'exited', exit_code: 3 }
  const observed = followFolderRun(
    Promise.resolve(receipt),
    { call },
    'sample-chat',
    'sample-operation',
    vi.fn(),
    publish
  )
  await Promise.resolve()
  release()
  await expect(observed).resolves.toEqual(receipt)
  expect(publish).toHaveBeenLastCalledWith('checking\nhook failed\n', undefined)
  expect(call).toHaveBeenCalledTimes(3)
})

it('publishes the hook output and cancels its exact operation while the commit is pending', async () => {
  let settle!: (value: string) => void
  const pending = new Promise<string>((resolve) => {
    settle = resolve
  })
  const call = vi.fn().mockResolvedValue({
    run_id: 'sample-operation',
    state: 'running',
    next: 1,
    chunks: [{ stream: 'stderr', text: 'sample hook' }],
  })
  const onProgress = vi.fn(async (_output, stop) => {
    if (stop) {
      await stop()
      settle('commit receipt')
    }
  })
  await expect(
    followFolderRun(pending, { call }, 'sample-chat', 'sample-operation', vi.fn(), onProgress)
  ).resolves.toBe('commit receipt')
  expect(onProgress).toHaveBeenCalledWith('sample hook', expect.any(Function))
  expect(call).toHaveBeenCalledWith('host.v1.cancel', {
    chat_id: 'sample-chat',
    run_id: 'sample-operation',
  })
})
