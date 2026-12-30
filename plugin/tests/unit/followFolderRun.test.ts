import { expect, it, vi } from 'vitest'
import { followFolderRun } from '@/node/followFolderRun'

it.each([false, true])(
  'drains after the terminal receipt even if the outstanding page is empty (%s)',
  async (empty) => {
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
        return empty ? { ...page(0, ''), state: 'running' } : page(1, 'checking\n')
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
    expect(publish).toHaveBeenLastCalledWith(
      empty ? 'hook failed\n' : 'checking\nhook failed\n',
      undefined
    )
    expect(call).toHaveBeenCalledTimes(3)
    expect(call).toHaveBeenNthCalledWith(2, 'host.v1.status', {
      chat_id: 'sample-chat',
      run_id: 'sample-operation',
      cursor: empty ? 0 : 1,
      wait_ms: 0,
    })
  }
)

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

it('publishes no duplicate progress during sixty quiet polls', async () => {
  let complete!: () => void
  const pending = new Promise<void>((resolve) => {
    complete = resolve
  })
  let polls = 0
  const call = vi.fn(async () => {
    if (++polls === 60) complete()
    return { run_id: 'sample-run', next: 0, chunks: [], state: polls < 60 ? 'running' : 'exited' }
  })
  const publish = vi.fn()
  await followFolderRun(pending, { call }, 'sample-chat', 'sample-run', vi.fn(), publish)
  expect(call).toHaveBeenCalledTimes(61)
  expect(publish).toHaveBeenCalledTimes(2)
})
