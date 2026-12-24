import { debounce } from 'obsidian'

/**
 * Work put off for a moment that must not be put off past the app leaving the screen: a phone may
 * end an app in the background for good, and its timers never run.
 */
const waiting = new Set<() => void>()

const onHide = () => {
  if (document.visibilityState === 'hidden') runWaiting()
}
const runWaiting = () => {
  const due = [...waiting]
  waiting.clear()
  unwatch()
  for (const run of due) {
    try {
      run()
    } catch (error) {
      console.error('[Abele] could not save before the app was hidden', error)
    }
  }
}
const unwatch = () => {
  document.removeEventListener('visibilitychange', onHide)
  window.removeEventListener('pagehide', runWaiting)
}

/** Runs `run` when the app is hidden, once, unless the returned function was called first. */
export function beforeHidden(run: () => void): () => void {
  // Its own entry, so that one caller's cancel never drops another's.
  const entry = () => run()
  if (!waiting.size) {
    document.addEventListener('visibilitychange', onHide)
    window.addEventListener('pagehide', runWaiting)
  }
  waiting.add(entry)
  return () => {
    if (waiting.delete(entry) && !waiting.size) unwatch()
  }
}

/** Obsidian's `debounce` for a save: what is still waiting is written when the app is hidden. */
export function debounceSave<A extends unknown[]>(
  save: (...args: A) => unknown,
  delay: number,
  resetTimer = false
): ((...args: A) => void) & { cancel(): void; flush(): void } {
  let forget: (() => void) | null = null
  const settled = () => {
    forget?.()
    forget = null
  }
  const later = debounce(
    (...args: A) => {
      settled()
      return save(...args)
    },
    delay,
    resetTimer
  )
  return Object.assign(
    (...args: A) => {
      forget ??= beforeHidden(() => later.run())
      later(...args)
    },
    {
      cancel: () => {
        settled()
        later.cancel()
      },
      /** Saves now what is waiting, if anything is. */
      flush: () => {
        if (forget) later.run()
      },
    }
  )
}
