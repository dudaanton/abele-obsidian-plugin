import { expect, it, vi } from 'vitest'
import {
  assertNoNativeSheet,
  closeHiddenNativePreview,
  closeAttachmentShareSheet,
  dismissNativeSheet,
  withNativeSheetCleanup,
  dismissObstructingSystemAlert,
} from '../e2e/helpers/nativeSheetCleanup'

const absent = JSON.stringify({ alert: null })
const sheet = JSON.stringify({ text: ['sample archive'], buttons: ['Copy', 'Close'] })
const pause = async (_ms: number) => {}

it('dismisses only the attachment share sheet and verifies its disappearance', async () => {
  const replies = [
    "Other, identifier: 'ShareSheet.RemoteContainerView', label: 'Close'",
    JSON.stringify({ exists: true }),
    'tapped',
    "Other, identifier: 'ShareSheet.RemoteContainerView', label: 'Close'",
    absent,
    'Sample note',
    absent,
  ]
  const run = vi.fn(async (_args: string[]) => replies.shift()!)
  // The sheet geometry differs between phones: require its accessible close control.
  await closeAttachmentShareSheet(run, pause)
  expect(run.mock.calls).toEqual([
    [['source']],
    [['exists', '--label', 'Close']],
    [['tap', '--label', 'Close']],
    [['source']],
    [['alert']],
    [['source']],
    [['alert']],
  ])
})

it('leaves the page alone without positive native share-sheet evidence', async () => {
  const run = vi.fn(async () => "StaticText, label: 'AirDrop Copy Quick Look'")
  await closeAttachmentShareSheet(run, pause)
  expect(run.mock.calls).toEqual([[['source']]])
})

it('dismisses the native share popover through its own outside-dismiss control', async () => {
  const run = vi.fn(async (args: string[]) => {
    if (args[0] === 'source')
      return run.mock.calls.length === 1
        ? "Other, identifier: 'ShareSheet.RemoteContainerView'\nOther, identifier: 'PopoverDismissRegion'"
        : 'WebView, label: sample note'
    if (args[0] === 'exists')
      return JSON.stringify({ exists: args.includes('PopoverDismissRegion') })
    return absent
  })
  await closeAttachmentShareSheet(run, pause)
  expect(run.mock.calls).toContainEqual([['tap', '--id', 'PopoverDismissRegion']])
  expect(run.mock.calls).not.toContainEqual([['tap', '--label', 'Close']])
})

it('reports a share sheet that survives its close action', async () => {
  const run = vi.fn(async (args: string[]) =>
    args[0] === 'exists'
      ? JSON.stringify({ exists: true })
      : args[0] === 'alert'
        ? absent
        : "Other, identifier: 'ShareSheet.RemoteContainerView', label: 'Close'"
  )
  await expect(closeAttachmentShareSheet(run, pause)).rejects.toThrow('share sheet remains')
  expect(run.mock.calls.filter(([args]) => args[0] === 'tap')).toHaveLength(1)
})

it('reports native evidence without guessing when the sheet has no close control', async () => {
  const run = vi.fn(async (args: string[]) =>
    args[0] === 'source'
      ? "Other, identifier: 'ShareSheet.RemoteContainerView', label: 'sample sheet'"
      : JSON.stringify({ exists: false })
  )
  await expect(closeAttachmentShareSheet(run, pause)).rejects.toThrow('sample sheet')
  expect(run.mock.calls.every(([args]) => args[0] !== 'tap' && args[0] !== 'swipe')).toBe(true)
})

it('requires the native sheet query to clear as well as the accessibility tree', async () => {
  const run = vi.fn(async (args: string[]) => {
    if (args[0] === 'exists') return JSON.stringify({ exists: true })
    if (args[0] === 'alert') return JSON.stringify({ alert: 'Sample share sheet' })
    return run.mock.calls.length === 1
      ? "Other, identifier: 'ShareSheet.RemoteContainerView', label: 'Close'"
      : 'Sample note'
  })
  await expect(closeAttachmentShareSheet(run, pause)).rejects.toThrow('share sheet remains')
})

it('closes a preview only after confirmed page hiding and waits for visibility', async () => {
  const visible = vi
    .fn()
    .mockResolvedValueOnce(false)
    .mockResolvedValueOnce(false)
    .mockResolvedValue(true)
  const run = vi.fn(async (_args: string[]) => '')
  await closeHiddenNativePreview(visible, run, pause)
  expect(run.mock.calls).toEqual([[['tap', '--label', 'Close']]])
  expect(visible).toHaveBeenCalledTimes(3)
})
it('leaves visible pages alone and never guesses when the visibility probe fails', async () => {
  const run = vi.fn(async (_args: string[]) => '')
  await closeHiddenNativePreview(async () => true, run, pause)
  expect(run).not.toHaveBeenCalled()
  await expect(
    closeHiddenNativePreview(
      async () => {
        throw Error('unavailable')
      },
      run,
      pause
    )
  ).rejects.toThrow('unavailable')
  expect(run).not.toHaveBeenCalled()
})
it('fails if the preview close control does not restore the page', async () => {
  const run = vi.fn(async (_args: string[]) => '')
  await expect(closeHiddenNativePreview(async () => false, run, pause)).rejects.toThrow(
    'remains hidden'
  )
  expect(run).toHaveBeenCalledTimes(1)
})

it('requires a quiet interval before allowing a screenshot', async () => {
  const run = vi.fn(async () => absent)
  await assertNoNativeSheet(run, pause)
  expect(run.mock.calls).toEqual([[['alert']], [['alert']], [['alert']]])
})

it('fails rather than dismissing a late native sheet before a screenshot', async () => {
  const replies = [absent, sheet],
    run = vi.fn(() => replies.shift()!)
  await expect(assertNoNativeSheet(run, pause)).rejects.toThrow('Native sheet present')
  expect(run.mock.calls).toEqual([[['alert']], [['alert']]])
})

it('fails closed on an invalid or ambiguous native-sheet reply', async () => {
  for (const reply of ['invalid reply', '{}', sheet]) {
    const run = vi.fn(() => reply)
    await expect(assertNoNativeSheet(run, pause)).rejects.toThrow()
    expect(run.mock.calls).toEqual([[['alert']]])
  }
})

it('dismisses the native preview and verifies absence after the dismissal animation', async () => {
  const replies = [sheet, 'dismissed', sheet, absent, absent, absent]
  const run = vi.fn((_args: string[]) => replies.shift()!)
  await dismissNativeSheet(run, pause)
  expect(run.mock.calls).toEqual([
    [['alert']],
    [['alert', 'Close']],
    [['alert']],
    [['alert']],
    [['alert']],
    [['alert']],
  ])
})

it('still dismisses and verifies a sheet when opening the attachment fails', async () => {
  const run = vi.fn((args: string[]) => (args.length > 1 ? 'dismissed' : absent))
  run.mockReturnValueOnce(sheet)
  const failure = new Error('opening failed')
  await expect(
    withNativeSheetCleanup(
      async () => {
        throw failure
      },
      run,
      pause
    )
  ).rejects.toBe(failure)
  expect(run).toHaveBeenCalledWith(['alert', 'Close'])
  expect(run.mock.calls.at(-1)).toEqual([['alert']])
})

it('waits for a late sheet instead of accepting the first empty observation', async () => {
  const replies = [absent, sheet, 'dismissed', absent, absent, absent]
  const run = vi.fn((_args: string[]) => replies.shift()!)
  await dismissNativeSheet(run, pause)
  expect(run).toHaveBeenCalledWith(['alert', 'Close'])
  expect(replies).toEqual([])
})

it('fails if the sheet remains after its close action', async () => {
  const run = vi.fn((_args: string[]) => sheet)
  await expect(dismissNativeSheet(run, pause)).rejects.toThrow('Native sheet remains')
  expect(run.mock.calls.filter(([args]) => args.length > 1)).toHaveLength(1)
})

it('never selects a sharing action when no dismiss button is available', async () => {
  const run = vi.fn((_args: string[]) => JSON.stringify({ buttons: ['Copy', 'Save to Files'] }))
  await expect(dismissNativeSheet(run, pause)).rejects.toThrow('dismiss button')
  expect(run.mock.calls).toEqual([[['alert']]])
})

it.each(['Not Now', 'Later', 'Remind Me Later'])('dismisses a setup alert with %s', (button) => {
  const run = vi.fn((args: string[]) =>
    args.length > 1
      ? 'dismissed'
      : JSON.stringify({ alert: 'Finish Setting Up iPhone', buttons: [button, 'OK'] })
  )
  expect(dismissObstructingSystemAlert(run)).toBe(true)
  expect(run).toHaveBeenCalledWith(['alert', button])
})

it('does not dismiss a settings action or an ordinary app dialog before input', () => {
  const setting = vi.fn(() =>
    JSON.stringify({ alert: 'Finish Setting Up iPhone', buttons: ['OK', 'Open Settings'] })
  )
  expect(() => dismissObstructingSystemAlert(setting)).toThrow('no dismiss button')
  expect(setting).toHaveBeenCalledTimes(1)
  const ordinary = vi.fn(() =>
    JSON.stringify({ alert: 'Delete item?', buttons: ['Cancel', 'Delete'] })
  )
  expect(dismissObstructingSystemAlert(ordinary)).toBe(false)
  expect(ordinary).toHaveBeenCalledTimes(1)
})

it('does not treat an invalid driver reply as a dismissed sheet', async () => {
  await expect(dismissNativeSheet(() => 'invalid reply', pause)).rejects.toThrow()
})

it('preserves a successful result and verifies an already-clear screen', async () => {
  const run = vi.fn((_args: string[]) => absent)
  const value = { downloaded: true }
  expect(await withNativeSheetCleanup(async () => value, run, pause)).toBe(value)
  expect(run.mock.calls).toEqual([[['alert']], [['alert']], [['alert']]])
})

it('retains the original failure if native cleanup also fails', async () => {
  const failure = new Error('opening failed')
  const result = await withNativeSheetCleanup(
    async () => {
      throw failure
    },
    () => sheet,
    pause
  ).catch((error) => error)
  expect(result).toBeInstanceOf(AggregateError)
  expect(result.errors[0]).toBe(failure)
  expect(result.errors[1].message).toContain('Native sheet remains')
})
