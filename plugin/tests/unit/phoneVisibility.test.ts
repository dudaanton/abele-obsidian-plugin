import { expect, it, vi } from 'vitest'
import { ensurePhoneVisible, phonePageReadiness } from '../e2e/helpers/phoneVisibility'

const ready = { visible: true, workspace: true, focused: true, apiReady: true, foreground: true }
const hidden = { ...ready, visible: false }

it('never backgrounds or relaunches from native file cleanup, even when the page is lost', async () => {
  const run = vi.fn(async () => '{}')
  await expect(
    ensurePhoneVisible({
      probe: async () => hidden,
      run,
      previousFile: 'sample.e2e.test.ts',
      recovery: 'preview',
      previewClose: async () => null,
      pause: async () => {},
    })
  ).rejects.toThrow('preview')
  expect(run).not.toHaveBeenCalled()
})

it('closes only the identified preview control inside a test and verifies tap focus at recovery boundaries', async () => {
  const run = vi.fn(async () => '{}')
  const focus = vi.fn(async () => {})
  await ensurePhoneVisible({
    probe: async () => (run.mock.calls.length ? ready : hidden),
    run,
    previousFile: 'sample.e2e.test.ts',
    recovery: 'preview',
    previewClose: async () => ['tap', '24', '48'],
    focus,
    pause: async () => {},
  })
  expect(run.mock.calls).toEqual([[['tap', '24', '48']]])
  expect(focus).not.toHaveBeenCalled()
  run.mockClear()
  await ensurePhoneVisible({
    probe: async () => (run.mock.calls.length ? ready : hidden),
    run,
    previousFile: 'sample.e2e.test.ts',
    focus,
    pause: async () => {},
  })
  expect(focus).toHaveBeenCalledOnce()
})

it('closes an unreported native preview and verifies the app rather than the acknowledgement', async () => {
  const run = vi.fn(async (_args: string[]) => '{}')
  const probe = vi.fn(async () =>
    run.mock.calls.some(([args]) => args[0] === 'launch') ? ready : hidden
  )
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
  // Two hidden observations authorize recovery; the close animation gets its own settle interval.
  expect(probe).toHaveBeenCalledTimes(17)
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
  const run = vi.fn(async (args: string[]) => {
    if (args[0] === 'tap') throw new Error('Close not found')
    return '{}'
  })
  const probe = vi
    .fn(async () => (run.mock.calls.some(([args]) => args[0] === 'launch') ? ready : hidden))
    .mockRejectedValueOnce(new Error('no reply'))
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
  expect(event).toHaveBeenCalledWith(
    expect.objectContaining({
      previousFile: 'sample.e2e.test.ts',
      recovered: true,
      reason: 'Error: no reply',
    })
  )
})

// A caller's cleanup hint cannot authorize a Close tap on a visible application.
it('waits for focus and the test API without touching a visible application during native cleanup', async () => {
  const run = vi.fn(async () => '{}')
  const probe = vi
    .fn()
    .mockResolvedValueOnce({ ...ready, focused: false, apiReady: false })
    .mockResolvedValueOnce({ ...ready, workspace: false })
    .mockResolvedValueOnce({ ...ready, apiReady: false })
    .mockResolvedValue(ready)
  await ensurePhoneVisible({
    probe,
    run,
    previousFile: 'sample.e2e.test.ts',
    pause: async () => {},
  })
  expect(run).not.toHaveBeenCalled()
  expect(probe).toHaveBeenCalledTimes(6)
})

it('fails an unfocused visible page without tapping Close or relaunching', async () => {
  const run = vi.fn(async () => '{}')
  await expect(
    ensurePhoneVisible({
      probe: async () => ({ ...ready, focused: false }),
      run,
      previousFile: 'sample.e2e.test.ts',
      pause: async () => {},
    })
  ).rejects.toThrow('readiness did not settle')
  expect(run).not.toHaveBeenCalled()
})

it('does not treat an unavailable native state measurement as an unresponsive page', async () => {
  const run = vi.fn(async () => '{}')
  await expect(
    ensurePhoneVisible({
      probe: async () => ({ ...ready, foreground: null }),
      run,
      previousFile: 'sample.e2e.test.ts',
      pause: async () => {},
    })
  ).rejects.toThrow('readiness did not settle')
  expect(run).not.toHaveBeenCalled()
})

it('handshakes with the test API and keeps API startup errors separate from visibility', () => {
  const syncStartup = vi.fn(() => [])
  const win = {
    document: {
      visibilityState: 'visible',
      readyState: 'complete',
      hasFocus: () => true,
      querySelector: () => ({}),
    },
    app: { workspace: { layoutReady: true }, plugins: { plugins: { abele: { _loaded: true } } } },
    __abeleTest: { syncStartup },
  }
  expect(phonePageReadiness(win)).toEqual({
    visible: true,
    focused: true,
    workspace: true,
    apiReady: true,
  })
  expect(syncStartup).toHaveBeenCalledOnce()
  syncStartup.mockImplementation(() => {
    throw new Error('API starting')
  })
  expect(phonePageReadiness(win)).toEqual({
    visible: true,
    focused: true,
    workspace: true,
    apiReady: false,
  })
})

it('does not recover after one lost readiness reply followed by a healthy page', async () => {
  const probe = vi.fn().mockRejectedValueOnce(new Error('lost reply')).mockResolvedValue(ready)
  const run = vi.fn(async () => '{}')
  await ensurePhoneVisible({
    probe,
    run,
    previousFile: 'sample.e2e.test.ts',
    pause: async () => {},
  })
  expect(run).not.toHaveBeenCalled()
})

it('finishes recovery only after native foreground, page focus and test API readiness settle', async () => {
  const probe = vi
    .fn()
    .mockResolvedValueOnce(hidden)
    .mockResolvedValueOnce(hidden)
    .mockResolvedValueOnce({ ...ready, focused: false })
    .mockResolvedValueOnce({ ...ready, apiReady: false })
    .mockResolvedValueOnce({ ...ready, foreground: false })
    .mockResolvedValue(ready)
  const run = vi.fn(async () => '{}')
  await ensurePhoneVisible({
    probe,
    run,
    previousFile: 'sample.e2e.test.ts',
    pause: async () => {},
  })
  expect(probe).toHaveBeenCalledTimes(8)
  expect(run).toHaveBeenCalledTimes(1)
})
