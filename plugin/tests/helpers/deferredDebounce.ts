/**
 * Obsidian's `debounce` as documented, for the suites that need its timing: the shared mock runs
 * the call at once. The wait starts anew only when `resetTimer` asks for it.
 */
export function deferredDebounce(
  fn: (...args: unknown[]) => void,
  delay: number,
  resetTimer = false
) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let latest: unknown[] = []
  const cancel = () => {
    clearTimeout(timer)
    timer = undefined
  }
  const run = () => {
    cancel()
    fn(...latest)
  }
  return Object.assign(
    (...args: unknown[]) => {
      latest = args
      if (resetTimer) cancel()
      if (timer === undefined) timer = setTimeout(run, delay)
    },
    { cancel, run }
  )
}
