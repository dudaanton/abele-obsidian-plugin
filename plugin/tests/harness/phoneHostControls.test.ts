import { expect, it, vi } from 'vitest'
import {
  pressViewAction,
  submitNativeRename,
  typeNativeSearch,
} from '../e2e/helpers/phoneHostControls'

const driver = vi.hoisted(() => vi.fn(async (_args: string[]) => 'ok'))
vi.mock('../e2e/helpers/phone', () => ({ driverAsync: driver }))

it('preserves the page hit test unless the host has a native header', async () => {
  const page = vi.fn()
  const run = vi.fn().mockReturnValueOnce(false).mockReturnValue(true)
  await pressViewAction(run, page, 'Export')
  expect(page).toHaveBeenCalledOnce()
  expect(driver).not.toHaveBeenCalled()
  // Still moving, then standing: only the second place is tapped.
  driver.mockResolvedValueOnce('{"exists":true,"frame":[0,40,90,40]}')
  driver.mockResolvedValueOnce('{"exists":true,"frame":[0,80,90,40]}')
  driver.mockResolvedValueOnce('{"exists":true,"frame":[0,80,90,40]}')
  await pressViewAction(run, page, 'Export')
  expect(driver.mock.calls.filter(([args]) => args[0] === 'exists')).toHaveLength(3)
  expect(driver).toHaveBeenCalledWith(['tap', '--label', 'Export'])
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
    .mockResolvedValueOnce('{"exists":false}')
    .mockResolvedValueOnce('{"exists":true,"frame":[0,0,40,40]}')
    .mockResolvedValueOnce('{"exists":true,"frame":[0,0,40,40]}')
  await pressViewAction(vi.fn().mockReturnValue(true), vi.fn(), 'Export')
  expect(driver.mock.calls).toEqual([
    [['exists', '--label', 'Export']],
    [['exists', '--label', 'Export']],
    [['exists', '--label', 'Export']],
    [['tap', '--label', 'Export']],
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
