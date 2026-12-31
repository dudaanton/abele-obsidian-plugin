/** Install before native input; release acknowledgement alone is not scroll completion. */
export function scrollCompletion(el: HTMLElement) {
  const win = el.ownerDocument.defaultView!
  const initiallyScrollable = el.scrollHeight > el.clientHeight
  let released = false
  let ended = false
  let moved = false
  let awaitingMovement = false
  let movedUp = false
  let previousTop = el.scrollTop
  let resolve: (() => void) | undefined
  let timer: number | undefined
  const onScroll = () => {
    const top = el.scrollTop
    if (top !== previousTop) {
      moved = true
      awaitingMovement = false
    }
    if (top < previousTop) movedUp = true
    previousTop = top
    ended = false
  }
  const onEnd = () => {
    if (awaitingMovement) return
    // The last native movement can finish while the mouse is still held. A
    // later movement invalidates it; release itself need not cause a new event.
    if (!released && !moved) return
    ended = true
    resolve?.()
  }
  el.addEventListener('scroll', onScroll)
  el.addEventListener('scrollend', onEnd)
  return {
    starting() {
      // A prior wheel step may have ended before the next CDP command arrives.
      ended = false
      awaitingMovement = true
    },
    get movedUp() {
      return movedUp
    },
    releasing() {
      released = true
    },
    async wait() {
      // A viewport without a scroll range cannot emit scrollend for a no-op drag.
      if (ended || (!initiallyScrollable && el.scrollHeight <= el.clientHeight)) return
      await new Promise<void>((done, reject) => {
        resolve = done
        timer = win.setTimeout(() => reject(Error('Native scrollbar drag did not complete')), 1000)
      }).finally(() => {
        win.clearTimeout(timer)
        resolve = undefined
      })
    },
    stop() {
      el.removeEventListener('scroll', onScroll)
      el.removeEventListener('scrollend', onEnd)
      win.clearTimeout(timer)
    },
  }
}
/** Wait through a delayed wheel animation without trusting a rebase's scrollend.
 * 250 ms quiet covers the native wheel animation plus scheduling headroom.
 * Continuous motion gets at most 750 ms from receipt, below the old 1 s wait.
 * Return the last in-budget sample so a late arrival cannot repair the result.
 */
export async function settleScrollPosition<T extends { top: number; moved: number }>(
  receivedAt: number,
  atReceipt: T,
  read: () => T,
  complete: (sample: T) => boolean,
  now: () => number = () => performance.now(),
  pause: (ms: number) => Promise<unknown> = (ms) =>
    new Promise((resolve) => setTimeout(resolve, ms))
) {
  let sample = atReceipt
  let elapsedMs = Math.max(0, now() - receivedAt)
  let quietUntil = 250
  // The wheel listener can see completed travel before CDP acknowledges dispatch.
  if (elapsedMs < 750 && complete(atReceipt))
    return { reason: 'distance', elapsedMs, sample } as const
  for (;;) {
    if (elapsedMs >= 750) return { reason: 'deadline', elapsedMs, sample } as const
    if (elapsedMs >= quietUntil) return { reason: 'quiet', elapsedMs, sample } as const
    const next = read()
    if (next.top !== sample.top || next.moved !== sample.moved) quietUntil = elapsedMs + 250
    sample = next
    if (complete(sample)) return { reason: 'distance', elapsedMs, sample } as const
    await pause(Math.min(16, quietUntil - elapsedMs, 750 - elapsedMs))
    elapsedMs = Math.max(0, now() - receivedAt)
  }
}
