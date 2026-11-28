/** Page-side receipt for a driver-acknowledged physical gesture. */
export async function phoneGestureDelivery<T>(
  gesture: 'tap' | 'swipe' | 'longpress',
  x: number,
  y: number,
  send: () => Promise<T>,
  page: Document = document,
  pause: (ms: number) => Promise<void> = (ms) => new Promise((done) => setTimeout(done, ms))
): Promise<T> {
  const types = ['touchstart', 'pointerdown', 'mousedown', 'wheel', 'click']
  let received = false
  const record = (event: Event) => {
    if (event.isTrusted) received = true
  }
  const documents = [page]
  const hit = page.elementFromPoint(x, y)
  if (hit instanceof HTMLIFrameElement) {
    try {
      if (hit.contentDocument) documents.push(hit.contentDocument)
    } catch {
      /* Cross-origin frame. */
    }
  }
  for (const doc of documents) for (const type of types) doc.addEventListener(type, record, true)
  try {
    received = false
    for (let attempt = 0; attempt < 2; attempt++) {
      const answer = await send()
      // A native callback may precede WebKit's event dispatch by a frame.
      if (!received) await pause(150)
      if (received) return answer
      if (!attempt) {
        await pause(250)
        if (received) return answer
      }
    }
    throw new Error(
      `Phone ${gesture} not delivered to page after 2 acknowledged attempts: ${JSON.stringify({
        x,
        y,
        visibility: page.visibilityState,
        focused: page.hasFocus(),
        active: page.activeElement?.tagName,
        hit: page.elementFromPoint(x, y)?.tagName,
      })}`
    )
  } finally {
    for (const doc of documents)
      for (const type of types) doc.removeEventListener(type, record, true)
  }
}
