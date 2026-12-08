/** Serialized into the calendar probe; measure callback work separately from frame admission. */
export function measureAnimationWork(
  view: Pick<Window, 'requestAnimationFrame'>,
  now: () => number
): { stop(): { frames: number; maxMs: number } } {
  const original = view.requestAnimationFrame
  let frames = 0
  let maxMs = 0
  view.requestAnimationFrame = (callback) =>
    original.call(view, (time) => {
      const start = now()
      try {
        callback(time)
      } finally {
        frames++
        maxMs = Math.max(maxMs, now() - start)
      }
    })
  return {
    stop() {
      view.requestAnimationFrame = original
      return { frames, maxMs }
    },
  }
}
