export interface PhoneUploadProgress {
  parts: number
  bytes: number
  committed: boolean
}

export async function waitForPhoneUpload(
  read: () => PhoneUploadProgress | Promise<PhoneUploadProgress>,
  deadline: number,
  stallMs: number
): Promise<PhoneUploadProgress> {
  let lastParts = 0
  let lastAccepted = Date.now()
  for (;;) {
    const progress = await read()
    const now = Date.now()
    if (now >= deadline) throw Error('Phone upload exceeded the case deadline')
    if (progress.committed) return progress
    if (progress.parts > lastParts) {
      lastParts = progress.parts
      lastAccepted = now
    }
    const stalledAt = lastAccepted + stallMs
    if (now >= stalledAt) throw Error(`Phone upload stalled after ${lastParts} accepted parts`)
    await new Promise((resolve) =>
      setTimeout(resolve, Math.min(250, deadline - now, stalledAt - now))
    )
  }
}
