export interface PhoneVisibility {
  visible: boolean
  workspace: boolean
  focused: boolean
  apiReady: boolean
  foreground: boolean | null
}

/** Serialized into the phone page; the API call is read-only and carries no fixture mutations. */
export function phonePageReadiness(win: {
  document: {
    visibilityState: string
    readyState: string
    hasFocus(): boolean
    querySelector(selector: string): unknown
  }
  app?: {
    workspace?: { layoutReady?: boolean }
    plugins?: { loadingPluginId?: string; plugins?: { abele?: { _loaded?: boolean } } }
  }
  __abeleTest?: { syncStartup?: () => unknown }
}): Omit<PhoneVisibility, 'foreground'> {
  const app = win.app
  let apiReady = false
  try {
    apiReady =
      !!app?.plugins?.plugins?.abele?._loaded &&
      !app.plugins.loadingPluginId &&
      typeof win.__abeleTest?.syncStartup === 'function' &&
      Array.isArray(win.__abeleTest.syncStartup())
  } catch {
    /* An API still starting is pending, not an unresponsive page. */
  }
  return {
    visible: win.document.visibilityState === 'visible',
    focused: win.document.hasFocus(),
    workspace:
      win.document.readyState === 'complete' &&
      !!win.document.querySelector('.workspace') &&
      !!app?.workspace?.layoutReady,
    apiReady,
  }
}

/** Native previews can be absent from the driver's alert inventory. Verify the page itself. */
export async function ensurePhoneVisible(options: {
  probe(): Promise<PhoneVisibility>
  run(args: string[]): Promise<string>
  previousFile: string
  recovery?: 'preview' | 'boundary' | 'verify'
  previewClose?: () => Promise<string[] | null>
  focus?: () => Promise<void>
  pause?: (ms: number) => Promise<void>
  event?: (event: {
    previousFile: string
    recovered: boolean
    reason: string
    actions: string[][]
    page?: PhoneVisibility
  }) => void
}): Promise<PhoneVisibility> {
  const pause = options.pause ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
  let reason = 'phone readiness unavailable'
  let page: PhoneVisibility | undefined
  const actions: string[][] = []
  const observe = async (confirmHidden: boolean): Promise<'ready' | 'hidden' | 'pending'> => {
    let stable = 0
    let hidden = 0
    let firstHidden: string | undefined
    for (let i = 0; i < 12; i++) {
      try {
        page = await options.probe()
        if (page.visible && page.foreground !== false) {
          hidden = 0
          firstHidden = undefined
          if (page.foreground === true && page.workspace && page.focused && page.apiReady) {
            if (++stable === 3) return 'ready'
          } else stable = 0
        } else {
          stable = 0
          hidden++
          firstHidden ??= JSON.stringify(page)
        }
        reason = JSON.stringify(page)
      } catch (error) {
        stable = 0
        hidden++
        firstHidden ??= String(error)
        reason = String(error)
      }
      if (confirmHidden && hidden >= 2) {
        reason = firstHidden!
        return 'hidden'
      }
      await pause(200)
    }
    return hidden >= 2 ? 'hidden' : 'pending'
  }
  const initial = await observe(true)
  if (initial === 'ready') return page!
  if (options.recovery === 'verify')
    throw new Error(
      'Phone infrastructure: preview closed but page readiness did not settle: ' + reason
    )
  if (initial === 'pending' && options.recovery !== 'preview')
    throw new Error('Phone infrastructure: visible workspace readiness did not settle: ' + reason)
  const initialReason = reason
  let recovered = false
  const run = async (args: string[]) => {
    actions.push(args)
    await options.run(args)
  }
  try {
    // Inside a test only an identified preview's own control may be touched.
    const close = options.previewClose
      ? await options.previewClose()
      : options.recovery === 'preview'
        ? null
        : ['tap', '--label', 'Close']
    if (options.recovery === 'preview' && !close)
      throw new Error('Phone infrastructure: no native preview control identified: ' + reason)
    try {
      if (close) await run(close)
    } catch {
      /* Try foreground recovery. */
    }
    const closed = await observe(false)
    recovered = closed === 'ready'
    // Missing focus or a loading test API on a visible page does not authorize Home/relaunch.
    if (closed === 'hidden' && options.recovery !== 'preview') {
      await run(['press', 'home'])
      await run(['launch', 'md.obsidian'])
      recovered = (await observe(false)) === 'ready'
    }
    if (recovered && options.recovery !== 'preview' && options.focus) {
      recovered = false
      await options.focus()
      recovered = (await observe(false)) === 'ready'
    }
  } finally {
    options.event?.({
      previousFile: options.previousFile,
      recovered,
      reason: initialReason,
      actions,
      page,
    })
  }
  if (!recovered)
    throw new Error('Phone infrastructure: recovery did not restore a visible workspace: ' + reason)
  return page!
}
