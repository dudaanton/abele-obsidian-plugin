export interface PhoneVisibility {
  visible: boolean
  workspace: boolean
}

/** Native previews can be absent from the driver's alert inventory. Verify the page itself. */
export async function ensurePhoneVisible(options: {
  probe(): Promise<PhoneVisibility>
  run(args: string[]): Promise<string>
  previousFile: string
  closePreview?: boolean
  pause?: (ms: number) => Promise<void>
  event?: (event: { previousFile: string; recovered: boolean; reason: string }) => void
}): Promise<void> {
  const pause = options.pause ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
  let reason = 'page hidden or workspace unavailable'
  const visible = async (attempts: number) => {
    let stable = 0
    for (let i = 0; i < attempts; i++) {
      try {
        const page = await options.probe()
        if (page.visible && page.workspace) {
          if (++stable === 3) return true
        } else {
          stable = 0
          reason = JSON.stringify(page)
        }
      } catch (error) {
        stable = 0
        reason = String(error)
      }
      if (!stable && attempts === 3) return false
      await pause(200)
    }
    return false
  }
  if (!options.closePreview && (await visible(3))) return
  const initialReason = options.closePreview ? 'native preview cleanup requested' : reason
  let recovered = false
  try {
    // Close only a labelled native control, never a guessed coordinate or sharing action.
    try {
      await options.run(['tap', '--label', 'Close'])
    } catch {
      /* Try foreground recovery. */
    }
    recovered = await visible(3)
    if (!recovered) {
      await options.run(['press', 'home'])
      await options.run(['launch', 'md.obsidian'])
      recovered = await visible(8)
    }
  } finally {
    options.event?.({ previousFile: options.previousFile, recovered, reason: initialReason })
  }
  if (!recovered)
    throw new Error('Phone infrastructure: recovery did not restore a visible workspace: ' + reason)
}
