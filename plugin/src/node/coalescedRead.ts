/**
 * Runs `read` once for a burst of `request` calls, never two at a time. A call made while one is
 * under way asks for exactly one more afterwards, so the last answer is never older than it.
 */
export function coalescedRead(
  read: () => Promise<void>,
  delay = 250
): { request: () => void; stop: () => void } {
  let timer: number | undefined
  let reading = false
  let again = false
  let stopped = false
  const request = () => {
    if (stopped || timer !== undefined) return
    if (reading) {
      again = true
      return
    }
    timer = window.setTimeout(() => {
      timer = undefined
      reading = true
      void read()
        .catch(() => {})
        .finally(() => {
          reading = false
          if (!again) return
          again = false
          request()
        })
    }, delay)
  }
  return {
    request,
    stop: () => {
      stopped = true
      window.clearTimeout(timer)
    },
  }
}
