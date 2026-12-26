import { isPrintMode } from './printMode'
import { t } from '@/i18n'

const jobs = new WeakMap<Document, Set<Promise<unknown>>>()
const PRINT_TIMEOUT_MS = 15_000
const EXTERNAL_PREVIEW_TIMEOUT_MS = 1000

/** Give each export phase a finite wait, even when a renderer never settles. */
export async function waitForPrintWork(
  el: HTMLElement,
  work: Promise<unknown>,
  timeout = PRINT_TIMEOUT_MS,
  signal?: AbortSignal
): Promise<void> {
  const win = el.ownerDocument.defaultView ?? window
  let timer: number | undefined
  let stop = () => {}
  try {
    await Promise.race([
      work,
      new Promise<void>((resolve) => {
        timer = win.setTimeout(resolve, timeout)
        stop = resolve
        win.addEventListener('pagehide', stop, { once: true })
        if (signal?.aborted) resolve()
        else signal?.addEventListener('abort', stop, { once: true })
      }),
    ])
  } finally {
    win.clearTimeout(timer)
    win.removeEventListener('pagehide', stop)
    signal?.removeEventListener('abort', stop)
  }
}

/** Work started by a render child must finish before the host's PDF promise resolves. */
export function trackPrintTask(el: HTMLElement, task: Promise<unknown>): void {
  if (!isPrintMode(el)) return
  let pending = jobs.get(el.ownerDocument)
  if (!pending) jobs.set(el.ownerDocument, (pending = new Set()))
  pending.add(Promise.allSettled([task]))
}

export function settlePrintProcessor(
  el: HTMLElement,
  work: Promise<unknown>,
  timeout?: number
): Promise<void> {
  return waitForPrintWork(
    el,
    work.catch((error) => {
      console.debug('Abele: PDF processor failed', error)
    }),
    timeout
  )
}

async function waitForExternalPreviews(el: HTMLElement): Promise<void> {
  const cards = '.abele-external-embed_card'
  if (!el.querySelector(cards)) return
  const win = el.ownerDocument.defaultView ?? window
  let settle = () => {}
  const ready = new Promise<void>((resolve) => {
    settle = resolve
  })
  const observer = new win.MutationObserver(() => {
    if (!el.querySelector(cards)) settle()
  })
  try {
    observer.observe(el, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class'],
    })
    await waitForPrintWork(el, ready, EXTERNAL_PREVIEW_TIMEOUT_MS)
  } finally {
    observer.disconnect()
  }
}

export async function printReady(el: HTMLElement): Promise<void> {
  // Markdown children start their first render in a mount microtask.
  await Promise.resolve()
  const pending = jobs.get(el.ownerDocument)
  const deadline = Date.now() + PRINT_TIMEOUT_MS
  while (pending?.size && Date.now() < deadline) {
    const batch = Array.from(pending)
    batch.forEach((task) => pending.delete(task))
    await waitForPrintWork(el, Promise.all(batch), Math.max(0, deadline - Date.now()))
  }
  const fonts = el.ownerDocument.fonts
  if (fonts) await waitForPrintWork(el, Promise.allSettled([fonts.ready]))
  await waitForExternalPreviews(el)
  const images = Array.from(el.querySelectorAll('img'))
  const decodeDeadline = Date.now() + PRINT_TIMEOUT_MS
  for (const image of images) image.loading = 'eager'
  for (let start = 0; start < images.length; start += 4) {
    if (Date.now() >= decodeDeadline) break
    await Promise.all(
      images.slice(start, start + 4).map(async (image) => {
        if (!image.decode) return
        const win = el.ownerDocument.defaultView ?? window
        let timer: number | undefined
        try {
          await Promise.race([
            image.decode(),
            new Promise((_, reject) => {
              timer = win.setTimeout(
                () => reject(new Error('Image timeout')),
                Math.max(0, decodeDeadline - Date.now())
              )
            }),
          ])
        } catch {
          const fallback = el.ownerDocument.win.createSpan({ cls: 'abele-print-missing-image' })
          fallback.textContent = `${t('kit.imageMissing')}: ${image.alt || image.getAttribute('src') || ''}`
          image.replaceWith(fallback)
        } finally {
          win.clearTimeout(timer)
        }
      })
    )
  }
}
