import { openViewActionMenu } from '../e2e/helpers/canvasChrome'
import { afterEach, expect, it, vi } from 'vitest'
import {
  pressViewAction,
  submitNativeRename,
  typeNativeSearch,
} from '../e2e/helpers/phoneHostControls'

const driver = vi.hoisted(() => vi.fn(async (_args: string[], _timeout?: number) => 'ok'))
vi.mock('../e2e/helpers/phone', () => ({ driverAsync: driver }))

const nativeExport = (y: number) => `Window, {{0, 0}, {400, 800}}
  Button, {{0, ${y}}, {90, 40}}, label: 'Export'`

it('preserves the page hit test unless the host has a native header', async () => {
  const page = vi.fn()
  const run = vi.fn().mockReturnValueOnce(false).mockReturnValue(true)
  await pressViewAction(run, page, 'Export')
  expect(page).toHaveBeenCalledOnce()
  expect(driver).not.toHaveBeenCalled()
  driver.mockResolvedValueOnce(nativeExport(40))
  driver.mockResolvedValueOnce(nativeExport(80))
  driver.mockResolvedValueOnce(nativeExport(80))
  await pressViewAction(run, page, 'Export')
  expect(driver.mock.calls.filter(([args]) => args[0] === 'source')).toHaveLength(3)
  expect(driver).toHaveBeenCalledWith(
    ['call', '/tap', JSON.stringify({ label: 'Export', index: 0 })],
    5000
  )
  expect(page).toHaveBeenCalledOnce()
})

it('types once using the focused native search field and verifies its page echo', async () => {
  driver.mockClear()
  const run = vi.fn().mockReturnValueOnce(false).mockReturnValue(true)
  expect(await typeNativeSearch(run, 'sample')).toBe(false)
  expect(driver).not.toHaveBeenCalled()
  expect(await typeNativeSearch(run, 'sample')).toBe(true)
  expect(driver).toHaveBeenCalledExactlyOnceWith(['type', 'sample', '--via', 'keys'])
  expect(run.mock.calls.at(-1)?.[0]).toContain('"sample"')
})

it('waits for native focus and verifies the value mirrored to the hidden prompt', async () => {
  const inputEl = document.createElement('input')
  inputEl.className = 'prompt-input'
  const prompt = { inputEl, hasFocus: false }
  const searchField = {
    searches: [prompt],
    focus: vi.fn(() => {
      prompt.hasFocus = true
    }),
  }
  const run = vi.fn((body: string) =>
    new Function('window', 'app', 'return (async()=>{' + body + '})()')(
      { __e2eHost: {} },
      { nativeChrome: { searchField } }
    )
  )
  driver.mockImplementationOnce(async () => {
    expect(prompt.hasFocus).toBe(true)
    inputEl.value = 'Sample'
    return 'ok'
  })
  expect(await typeNativeSearch(run, 'Sample')).toBe(true)
  expect(searchField.focus).toHaveBeenCalledWith(inputEl, { select: true })
})

it('types into the native rename alert and checks the submitted field value', async () => {
  driver.mockClear()
  const run = vi
    .fn()
    .mockReturnValueOnce(null)
    .mockReturnValueOnce('Save')
    .mockReturnValueOnce('sample')
  expect(await submitNativeRename(run, 'sample')).toBe(false)
  expect(driver).not.toHaveBeenCalled()
  expect(await submitNativeRename(run, 'sample')).toBe(true)
  expect(driver.mock.calls).toEqual([
    [['type', 'sample', '--via', 'focus']],
    [['tap', '--label', 'Save']],
  ])
})

it('waits for header actions to return after closing native search and taps once', async () => {
  driver.mockClear()
  driver
    .mockResolvedValueOnce('Window, {{0, 0}, {400, 800}}')
    .mockResolvedValueOnce(nativeExport(40))
    .mockResolvedValueOnce(nativeExport(40))
  await pressViewAction(vi.fn().mockReturnValue(true), vi.fn(), 'Export')
  expect(driver.mock.calls.map(([args]) => args)).toEqual([
    ['source'],
    ['source'],
    ['source'],
    ['call', '/tap', JSON.stringify({ label: 'Export', index: 0 })],
  ])
})

it('bounds each native key sequence and verifies its cumulative echo before continuing', async () => {
  driver.mockClear()
  const run = vi.fn().mockReturnValue(true)
  const text = 'sample-note-123456789012345678901234567890123456'
  expect(await typeNativeSearch(run, text)).toBe(true)
  const calls = driver.mock.calls
  expect(calls.length).toBeGreaterThan(1)
  let prefix = ''
  for (const [i, [args]] of calls.entries()) {
    expect(args).toEqual(['type', expect.any(String), '--via', 'keys'])
    expect(args[1].length).toBeLessThanOrEqual(12)
    prefix += args[1]
    expect(run.mock.calls[i + 2][0]).toContain(JSON.stringify(prefix))
  }
  expect(prefix).toBe(text)
})

afterEach(() => {
  driver.mockReset()
  vi.useRealTimers()
})

it.each([false, true])(
  'targets the overflow row and recovers a confirmed wrong submenu (%s)',
  async (wrong) => {
    vi.useFakeTimers()
    const bar = `Window, {{0, 0}, {400, 800}}
    WebView, {{0, 0}, {400, 800}}
      Button, {{0, 40}, {40, 40}}, label: 'Export'
    Button, {{350, 40}, {40, 40}}, label: 'More'`
    const overflow =
      bar +
      `
    Menu, {{200, 80}, {180, 240}}
      Button, {{200, 80}, {180, 40}}, label: 'More options'
      Button, {{200, 120}, {180, 40}}, label: 'Export'`
    const wrongMenu =
      overflow +
      `
    Menu, {{200, 80}, {180, 300}}
      Button, {{200, 80}, {180, 40}}, label: 'More options'
      Button, {{200, 120}, {180, 40}}, label: 'Rename...'
      Button, {{200, 160}, {180, 40}}, label: 'Move file to...'`
    let current = bar
    let taps = 0
    driver.mockImplementation(async (args) => {
      if (args[0] === 'source') return current
      if (args[0] === 'exists') return JSON.stringify({ exists: args[2] === 'More' })
      if (args[0] === 'call' && args[1] === '/tap') {
        const target = JSON.parse(args[2])
        if (['More', 'More options'].includes(target.label)) current = overflow
        else {
          expect(target).toEqual({ label: 'Export', index: 1 })
          current = wrong && ++taps === 1 ? wrongMenu : bar
        }
      }
      return 'ok'
    })
    const action = pressViewAction(vi.fn().mockReturnValue(true), vi.fn(), 'Export')
    const success = expect(action).resolves.toBe(true)
    await vi.runAllTimersAsync()
    await success
    const targets = driver.mock.calls.flatMap(([args]) =>
      args[0] === 'call' && JSON.parse(args[2]).label !== 'More' ? [JSON.parse(args[2]).label] : []
    )
    expect(targets).toEqual(wrong ? ['Export', 'More options', 'Export'] : ['Export'])
  }
)

it('fails a missing destination after a normal action without pressing it again', async () => {
  vi.useFakeTimers()
  let activated = false
  driver.mockImplementation(async ([command]) => {
    if (command === 'source')
      return activated ? nativeExport(40).replace('Export', 'Attach to chat') : nativeExport(40)
    if (command === 'exists') return '{"exists":false}'
    activated = true
    return 'ok'
  })
  const run = vi.fn((body: string) => body.includes('has-native-chrome')) as never
  const opening = openViewActionMenu(
    { run, press: vi.fn(), until: vi.fn(), phone: true },
    'Export',
    'button',
    'Export PDF'
  )
  const failure = expect(opening).rejects.toThrow(/Export PDF.*Attach to chat/)
  await vi.runAllTimersAsync()
  await failure
  expect(driver.mock.calls.filter(([args]) => args[0] === 'call')).toHaveLength(1)
})

it('confirms a visible header action when its first source reply uses the lookup window', async () => {
  vi.useFakeTimers()
  driver
    .mockImplementationOnce(async () => {
      await new Promise((resolve) => setTimeout(resolve, 4900))
      return nativeExport(40)
    })
    .mockResolvedValueOnce(nativeExport(40))
  const action = pressViewAction(vi.fn().mockReturnValue(true), vi.fn(), 'Export')
  const result = expect(action).resolves.toBe(true)
  await vi.runAllTimersAsync()
  await result
  expect(driver.mock.calls.filter(([args]) => args[0] === 'call')).toHaveLength(1)
})

it('waits for the requested view to own the native header before reading its actions', async () => {
  vi.useFakeTimers()
  let ready = false
  const until = vi.fn(async () => {
    ready = true
  })
  let opened = false
  const action = 'Export diagram picture'
  driver.mockImplementation(async ([command]) => {
    if (command === 'source') {
      expect(ready).toBe(true)
      return nativeExport(40).replace('Export', opened ? 'Export PDF' : action)
    }
    opened = true
    return 'ok'
  })
  const run = vi.fn().mockReturnValue(true)
  const opening = openViewActionMenu(
    { run, press: vi.fn(), until, phone: true },
    action,
    'button',
    'Export PDF',
    'view()?.leaf === app.workspace.activeLeaf'
  )
  const result = expect(opening).resolves.toBeTypeOf('function')
  await vi.runAllTimersAsync()
  await result
  expect(until).toHaveBeenCalledWith('view()?.leaf === app.workspace.activeLeaf')
})
