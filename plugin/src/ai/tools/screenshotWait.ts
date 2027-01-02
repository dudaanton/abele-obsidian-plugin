/** Stop waiting promptly even when the host operation has no cancellation API. */
export async function abortable<T>(operation: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return operation
  let abort!: () => void
  const cancelled = new Promise<never>((_, reject) => {
    abort = () =>
      reject(
        signal.reason instanceof Error
          ? signal.reason
          : new DOMException('Screenshot cancelled', 'AbortError')
      )
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) abort()
  })
  try {
    return await Promise.race([operation, cancelled])
  } finally {
    signal.removeEventListener('abort', abort)
  }
}

export function shownImages(
  el: HTMLElement,
  rect: { x: number; y: number; width: number; height: number }
) {
  const win = el.ownerDocument.defaultView
  if (!win) return []
  return Array.from(el.querySelectorAll('img')).filter((img) => {
    const box = img.getBoundingClientRect()
    let left = Math.max(box.left, rect.x)
    let top = Math.max(box.top, rect.y)
    let right = Math.min(box.right, rect.x + rect.width)
    let bottom = Math.min(box.bottom, rect.y + rect.height)
    if (win.getComputedStyle(img).visibility !== 'visible') return false
    for (let parent = img.parentElement; parent; parent = parent.parentElement) {
      const css = win.getComputedStyle(parent)
      if (css.opacity === '0') return false
      const bounds = parent.getBoundingClientRect()
      if (css.overflowX && css.overflowX !== 'visible') {
        left = Math.max(left, bounds.left + parent.clientLeft)
        right = Math.min(right, bounds.left + parent.clientLeft + parent.clientWidth)
      }
      if (css.overflowY && css.overflowY !== 'visible') {
        top = Math.max(top, bounds.top + parent.clientTop)
        bottom = Math.min(bottom, bounds.top + parent.clientTop + parent.clientHeight)
      }
    }
    return right > left && bottom > top
  })
}

export async function waitForImages(
  el: HTMLElement,
  rect: Parameters<typeof shownImages>[1],
  signal?: AbortSignal
) {
  signal?.throwIfAborted()
  const pending = shownImages(el, rect).filter((img) => !img.complete)
  if (!pending.length) return
  const listeners = new AbortController()
  const win = el.ownerDocument.defaultView ?? window
  let timer: number | undefined
  try {
    await abortable(
      Promise.race([
        new Promise<void>((resolve) => {
          timer = win.setTimeout(resolve, 2000)
        }),
        Promise.all(
          pending.map(
            (img) =>
              new Promise<void>((resolve) => {
                for (const event of ['load', 'error']) {
                  img.addEventListener(event, () => resolve(), {
                    once: true,
                    signal: listeners.signal,
                  })
                }
              })
          )
        ),
      ]),
      signal
    )
  } finally {
    win.clearTimeout(timer)
    listeners.abort()
  }
}

/** Newly shown views may add embeds after their first paint. */
export async function waitForSettledContent(
  el: HTMLElement,
  visible: () => Parameters<typeof shownImages>[1] | null,
  signal?: AbortSignal
) {
  const win = el.ownerDocument.defaultView ?? window
  const started = Date.now()
  let changed = started
  const observer = new MutationObserver(() => {
    changed = Date.now()
  })
  observer.observe(el, { attributes: true, childList: true, characterData: true, subtree: true })
  let timer: number | undefined
  try {
    await abortable(
      new Promise<void>((resolve) => {
        const check = () => {
          const now = Date.now()
          const rect = visible()
          if (
            now - started >= 4000 ||
            (now - started >= 500 &&
              now - changed >= 250 &&
              rect &&
              shownImages(el, rect).every((image) => image.complete))
          ) {
            resolve()
          } else {
            timer = win.setTimeout(check, 50)
          }
        }
        check()
      }),
      signal
    )
  } finally {
    observer.disconnect()
    win.clearTimeout(timer)
  }
}
