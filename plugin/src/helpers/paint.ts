export class PaintTimeout extends Error {}

/** Let queued layout/canvas work paint before reading native window pixels. */
export function waitForPaint(win: Window, signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted()
  return new Promise((resolve, reject) => {
    let frame: number
    const abort = () => {
      win.cancelAnimationFrame(frame)
      win.clearTimeout(timer)
      reject(
        signal?.reason instanceof Error
          ? signal.reason
          : new DOMException('Paint cancelled', 'AbortError')
      )
    }
    const timer = win.setTimeout(() => {
      win.cancelAnimationFrame(frame)
      signal?.removeEventListener('abort', abort)
      reject(new PaintTimeout('Screenshot window is not painting'))
    }, 3000)
    signal?.addEventListener('abort', abort, { once: true })
    frame = win.requestAnimationFrame(() => {
      frame = win.requestAnimationFrame(() => {
        win.clearTimeout(timer)
        signal?.removeEventListener('abort', abort)
        resolve()
      })
    })
  })
}
