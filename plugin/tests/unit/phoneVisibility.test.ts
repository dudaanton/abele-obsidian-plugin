import { expect, it, vi } from 'vitest'
import { ensurePhoneVisible } from '../e2e/helpers/phoneVisibility'

const ready = { visible: true, workspace: true }
const hidden = { visible: false, workspace: true }

it('closes an unreported native preview and verifies the app rather than the acknowledgement', async () => {
  const probe = vi
    .fn()
    .mockResolvedValueOnce(hidden)
    .mockResolvedValueOnce(hidden)
    .mockResolvedValue(ready)
  const run = vi.fn(async () => '{}')
  const event = vi.fn()
  await ensurePhoneVisible({
    probe,
    run,
    event,
    previousFile: 'sample.e2e.test.ts',
    pause: async () => {},
  })
  expect(run.mock.calls).toEqual([
    [['tap', '--label', 'Close']],
    [['press', 'home']],
    [['launch', 'md.obsidian']],
  ])
  expect(probe).toHaveBeenCalledTimes(5)
  expect(event).toHaveBeenCalledWith(
    expect.objectContaining({ previousFile: 'sample.e2e.test.ts', recovered: true })
  )
})

it('recovers a non-answering page and refuses a native acknowledgement without a visible workspace', async () => {
  const probe = vi.fn().mockRejectedValue(new Error('no reply'))
  const run = vi.fn(async () => '{}')
  const event = vi.fn()
  await expect(
    ensurePhoneVisible({
      probe,
      run,
      event,
      previousFile: 'sample.e2e.test.ts',
      pause: async () => {},
    })
  ).rejects.toThrow('visible workspace')
  expect(run).toHaveBeenCalledWith(['launch', 'md.obsidian'])
  expect(event).toHaveBeenCalledWith(
    expect.objectContaining({ recovered: false, previousFile: 'sample.e2e.test.ts' })
  )
})

it('does not drive a healthy phone', async () => {
  const run = vi.fn(async () => '{}')
  await ensurePhoneVisible({
    probe: async () => ready,
    run,
    previousFile: 'sample.e2e.test.ts',
    pause: async () => {},
  })
  expect(run).not.toHaveBeenCalled()
})

it('recovers a timed-out page when the native close control is unavailable', async () => {
  const probe = vi
    .fn()
    .mockRejectedValueOnce(new Error('no reply'))
    .mockResolvedValueOnce(hidden)
    .mockResolvedValue(ready)
  const run = vi.fn(async (args: string[]) => {
    if (args[0] === 'tap') throw new Error('Close not found')
    return '{}'
  })
  const event = vi.fn()
  await ensurePhoneVisible({
    probe,
    run,
    event,
    previousFile: 'sample.e2e.test.ts',
    pause: async () => {},
  })
  expect(run).toHaveBeenCalledWith(['press', 'home'])
  expect(run).toHaveBeenCalledWith(['launch', 'md.obsidian'])
  expect(event).toHaveBeenCalledWith({
    previousFile: 'sample.e2e.test.ts',
    recovered: true,
    reason: 'Error: no reply',
  })
})

it('closes a preview opened by the caller even while the covered page still reports visible', async () => {
  const run = vi.fn(async () => '{}')
  await ensurePhoneVisible({
    probe: async () => ready,
    run,
    closePreview: true,
    previousFile: 'sample.e2e.test.ts',
    pause: async () => {},
  })
  expect(run.mock.calls).toEqual([[['tap', '--label', 'Close']]])
})
