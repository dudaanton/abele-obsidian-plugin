import { expect, it, vi } from 'vitest'
import { waitForPhoneUpload } from '../e2e/helpers/phoneUploadProgress'

it('renews the stall deadline only when another part is accepted', async () => {
  vi.useFakeTimers()
  try {
    let parts = 0
    const waiting = expect(
      waitForPhoneUpload(
        () => ({ parts, bytes: parts * 1024, committed: false }),
        Date.now() + 5000,
        1000
      )
    ).rejects.toThrow(/stalled.*1 accepted part/)
    await vi.advanceTimersByTimeAsync(750)
    parts = 1
    await vi.advanceTimersByTimeAsync(750)
    await vi.advanceTimersByTimeAsync(500)
    await waiting
  } finally {
    vi.useRealTimers()
  }
})

it('enforces the total deadline even when parts keep arriving', async () => {
  vi.useFakeTimers()
  try {
    let parts = 0
    const waiting = expect(
      waitForPhoneUpload(
        () => ({ parts: ++parts, bytes: parts * 1024, committed: false }),
        Date.now() + 500,
        1000
      )
    ).rejects.toThrow(/case deadline/)
    await vi.advanceTimersByTimeAsync(500)
    await waiting
  } finally {
    vi.useRealTimers()
  }
})
