import { expect, it, vi } from 'vitest'
import { followFolderRun } from '@/node/followFolderRun'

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
