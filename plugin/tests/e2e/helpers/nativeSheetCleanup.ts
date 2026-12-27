export type NativeSheetDriver = (args: string[]) => string
const pauseFor = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** The attachment activity sheet keeps the page visible and is absent from alert inventory.
 * Call only from the step that opened it. Use its accessible dismissal control;
 * never choose a sharing action or recover the app at a later test boundary.
 */
export async function closeAttachmentShareSheet(
  run: (args: string[]) => Promise<string>,
  pause = pauseFor
): Promise<void> {
  const isShareSheet = (source: string) =>
    /identifier: '(?:ShareSheet\.RemoteContainerView|ActivityListView)'/.test(source)
  const source = await run(['source'])
  if (!isShareSheet(source)) return
  let control = ['--label', 'Close']
  if (JSON.parse(await run(['exists', ...control])).exists !== true) {
    // Compact activity popovers expose their outside-dismiss region instead of Close.
    control = ['--id', 'PopoverDismissRegion']
    if (JSON.parse(await run(['exists', ...control])).exists !== true)
      throw new Error('Attachment share sheet has no accessible close control: ' + source)
  }
  await run(['tap', ...control])
  let observed = ''
  for (let attempt = 0; attempt < 25; attempt++) {
    const remaining = await run(['source'])
    const state = JSON.parse(await run(['alert'])) as { alert?: unknown }
    observed = JSON.stringify({ source: remaining, sheet: state })
    if (!isShareSheet(remaining) && state.alert === null) return
    await pause(200)
  }
  throw new Error('Attachment share sheet remains after dismissal: ' + observed)
}

/** Only the attachment-opening case calls this; an unreadable page is not evidence of a preview. */
export async function closeHiddenNativePreview(
  visible: () => Promise<boolean>,
  run: (args: string[]) => Promise<string>,
  pause = pauseFor
): Promise<void> {
  if (await visible()) return
  await run(['tap', '--label', 'Close'])
  for (let attempt = 0; attempt < 25; attempt++) {
    if (await visible()) return
    await pause(200)
  }
  throw new Error('Attachment preview closed but Obsidian remains hidden')
}
const dismissButton = (buttons: string[] = []): string | undefined =>
  buttons.find((one) => /^(close|cancel|done|not now|later|remind me later)$/i.test(one))

function obstructingAlertButton(response: string): string | undefined {
  const state = JSON.parse(response) as {
    alert?: unknown
    text?: string[]
    buttons?: string[]
  }
  if (state.alert === null) return
  const description = [state.alert, ...(state.text ?? [])].join(' ')
  if (!/finish setting up iphone/i.test(description)) return
  const button = state.buttons?.find((one) =>
    /^(close|cancel|not now|later|remind me later)$/i.test(one)
  )
  if (!button) throw new Error('System alert has no dismiss button: ' + JSON.stringify(state))
  return button
}

/** A known iOS setup prompt can cover the page without appearing in WebView hit tests. */
export function dismissObstructingSystemAlert(run: NativeSheetDriver): boolean {
  const button = obstructingAlertButton(run(['alert']))
  if (!button) return false
  run(['alert', button])
  return true
}

export async function dismissObstructingSystemAlertAsync(
  run: (args: string[]) => Promise<string>
): Promise<boolean> {
  const button = obstructingAlertButton(await run(['alert']))
  if (!button) return false
  await run(['alert', button])
  return true
}

/** Screenshot precondition: report an obstructing native sheet without interacting with it. */
export async function assertNoNativeSheet(
  run: (args: string[]) => string | Promise<string>,
  pause = pauseFor
): Promise<void> {
  for (let observation = 0; observation < 3; observation++) {
    const state = JSON.parse(await run(['alert'])) as { alert?: unknown }
    if (state.alert !== null) throw new Error('Native sheet present before screenshot')
    if (observation < 2) await pause(200)
  }
}

/** Native previews block WebView evaluation, so cleanup uses only the system driver. */
export async function dismissNativeSheet(run: NativeSheetDriver, pause = pauseFor): Promise<void> {
  let empty = 0
  let requested = false
  let last: { alert?: unknown; text?: string[]; buttons?: string[] } | undefined
  for (let attempt = 0; attempt < 25; attempt++) {
    last = JSON.parse(run(['alert'])) as typeof last
    if (last?.alert === null) {
      // A preview can appear just after download completion; require a quiet interval.
      if (++empty === 3) return
      requested = false
    } else {
      empty = 0
      if (!requested) {
        const button = dismissButton(last?.buttons)
        if (!button) throw new Error('Native sheet has no dismiss button: ' + JSON.stringify(last))
        run(['alert', button])
        requested = true
      }
    }
    await pause(200)
  }
  throw new Error('Native sheet remains after dismissal: ' + JSON.stringify(last))
}

export async function withNativeSheetCleanup<T>(
  work: () => Promise<T>,
  run: NativeSheetDriver,
  pause = pauseFor
): Promise<T> {
  const failures: unknown[] = []
  let value!: T
  try {
    value = await work()
  } catch (error) {
    failures.push(error)
  } finally {
    try {
      await dismissNativeSheet(run, pause)
    } catch (cleanup) {
      failures.push(cleanup)
    }
  }
  if (failures.length > 1)
    throw new AggregateError(failures, 'Attachment step and native sheet cleanup failed')
  if (failures.length) throw failures[0]
  return value
}
