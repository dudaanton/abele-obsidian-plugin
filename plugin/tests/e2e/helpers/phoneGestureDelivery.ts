/** Page-side receipt for a driver-acknowledged physical gesture. */
export async function phoneGestureDelivery<T>(
  gesture: 'tap' | 'swipe' | 'longpress' | 'pinch',
  x: number,
  y: number,
  send: () => Promise<T>,
  page: Document = document,
  pause: (ms: number) => Promise<void> = (ms) => new Promise((done) => setTimeout(done, ms)),
  requiredEvent?: 'click',
  checkAlert?: () => Promise<unknown>
): Promise<T> {
  const types = ['touchstart', 'pointerdown', 'mousedown', 'wheel', 'click']
  let received = false
  let clicked = false
  const record = (event: Event) => {
    if (!event.isTrusted) return
    received = true
    if (event.type === 'click') clicked = true
  }
  // The host can acknowledge a touch while the page is still moving or covered.
  // Resolve a stable hit before the one native action; a missing receipt must fail.
  let hit: Element | null = null
  let stable = 0
  for (let attempt = 0; attempt < 40 && stable < 3; attempt++) {
    const current = page.visibilityState === 'visible' ? page.elementFromPoint(x, y) : null
    stable = current && current === hit ? stable + 1 : 0
    hit = current
    if (stable < 3) await pause(50)
  }
  if (!hit || stable < 3)
    throw new Error(`Phone ${gesture} has no settled visible hit target at ${x},${y}`)
  const documents = [page]
  if (hit instanceof HTMLIFrameElement) {
    try {
      if (hit.contentDocument) documents.push(hit.contentDocument)
    } catch {
      /* Cross-origin frame. */
    }
  }
  // The reader's iframe is behind closed shadow roots, but its view exposes
  // the loaded documents through the renderer.
  if (hit?.tagName.startsWith('FOLIATE-VIEW')) {
    const view = hit as Element & {
      renderer?: { getContents?: () => { doc?: Document }[] }
    }
    for (const { doc } of view.renderer?.getContents?.() ?? []) {
      if (doc && !documents.includes(doc)) documents.push(doc)
    }
  }
  for (const doc of documents) for (const type of types) doc.addEventListener(type, record, true)
  try {
    if (page.elementFromPoint(x, y) !== hit || page.visibilityState !== 'visible')
      throw new Error(`Phone ${gesture} hit target moved before native input at ${x},${y}`)
    const answer = await send()
    // A native callback may precede WebKit's event dispatch by several frames.
    if (!received || (requiredEvent === 'click' && !clicked)) await pause(150)
    if (!received || (requiredEvent === 'click' && !clicked)) await pause(250)
    if (received && (requiredEvent !== 'click' || clicked)) return answer
    if (!received) await checkAlert?.()
    throw new Error(
      `Phone ${gesture} ${requiredEvent === 'click' && received ? 'click not delivered' : 'not delivered to page'} after 1 acknowledged attempt: ${JSON.stringify(
        {
          x,
          y,
          watchedDocuments: documents.length,
          visibility: page.visibilityState,
          focused: page.hasFocus(),
          active: page.activeElement?.tagName,
          hit: page.elementFromPoint(x, y)?.tagName,
          keyboardHeight: Math.max(
            0,
            (page.defaultView?.innerHeight ?? 0) -
              ((page.defaultView?.visualViewport?.offsetTop ?? 0) +
                (page.defaultView?.visualViewport?.height ?? page.defaultView?.innerHeight ?? 0)),
            parseFloat(
              page.defaultView
                ?.getComputedStyle?.(page.body)
                ?.getPropertyValue('--keyboard-height') ?? '0'
            ) || 0
          ),
        }
      )}`
    )
  } finally {
    for (const doc of documents)
      for (const type of types) doc.removeEventListener(type, record, true)
  }
}
