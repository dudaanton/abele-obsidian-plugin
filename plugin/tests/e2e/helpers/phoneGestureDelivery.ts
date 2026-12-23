/** Recompute for each gesture. A drawer can adopt its leaves after the host was installed. */
export function phonePages(main: Document = document): Document[] {
  type Pane = { containerEl?: HTMLElement; collapsed?: boolean }
  const win = main.defaultView
  const app = (win?.opener?.app ?? win?.app) as
    | {
        workspace?: {
          leftSplit?: Pane
          rightSplit?: Pane
          iterateAllLeaves?: (visit: (leaf: { view?: Pane; getRoot?: () => Pane }) => void) => void
        }
        setting?: Pane & { activeTab?: Pane }
      }
    | undefined
  const ws = app?.workspace
  const pages = new Set<Document>()
  const front = new Set<Document>()
  const add = (pane?: Pane, visible = false) => {
    const doc = pane?.containerEl?.ownerDocument
    if (!doc || doc.defaultView?.closed) return
    pages.add(doc)
    if (visible && doc !== main) front.add(doc)
  }
  add(app?.setting?.activeTab, true)
  add(app?.setting, true)
  for (const split of [ws?.leftSplit, ws?.rightSplit]) add(split, split?.collapsed === false)
  ws?.iterateAllLeaves?.((leaf) => {
    add(leaf.view, leaf.getRoot?.()?.collapsed === false)
  })
  return [...new Set([...front, main, ...pages])]
}

/** Page-side receipt for a driver-acknowledged physical gesture. */
export async function phoneGestureDelivery<T>(
  gesture: 'tap' | 'swipe' | 'longpress' | 'pinch',
  x: number,
  y: number,
  send: () => Promise<T>,
  pages: Document | Document[] = document,
  pause: (ms: number) => Promise<void> = (ms) => new Promise((done) => setTimeout(done, ms)),
  requiredEvent?: 'click',
  checkAlert?: () => Promise<unknown>
): Promise<T> {
  const documents = Array.isArray(pages) ? [...pages] : [pages]
  const visibleHit = (doc: Document) =>
    doc.visibilityState === 'visible' ? doc.elementFromPoint(x, y) : null
  let page = documents[0]
  const hits = new Map<Document, Element | null>()
  const types = ['touchstart', 'pointerdown', 'mousedown', 'wheel', 'click']
  let received = false
  let clicked = false
  let receipt: Document | undefined
  const listeners = new Map<Document, (event: Event) => void>()
  const listen = (doc: Document) => {
    const record = (event: Event) => {
      if (!event.isTrusted) return
      const target = hits.get(doc)
      if (
        hits.has(doc) &&
        (!target ||
          (event.target && event.target !== target && !target.contains?.(event.target as Node)))
      )
        return
      if (receipt && receipt !== doc) return
      receipt = doc
      received = true
      if (event.type === 'click') clicked = true
    }
    listeners.set(doc, record)
    for (const type of types) doc.addEventListener(type, record, true)
  }
  // The host can acknowledge a touch while the page is still moving or covered.
  // Resolve a stable hit before the one native action; a missing receipt must fail.
  let hit: Element | null = null
  let stable = 0
  const geometry = () => {
    const viewport = page.defaultView?.visualViewport
    const rect = page.elementFromPoint(x, y)?.getBoundingClientRect?.()
    return JSON.stringify([
      viewport?.offsetLeft,
      viewport?.offsetTop,
      viewport?.width,
      viewport?.height,
      viewport?.scale,
      rect?.x,
      rect?.y,
      rect?.width,
      rect?.height,
      page.defaultView?.getComputedStyle?.(page.body)?.getPropertyValue('--keyboard-height'),
    ])
  }
  let previousGeometry = ''
  for (let attempt = 0; attempt < 40 && stable < 3; attempt++) {
    page = documents.find((doc) => visibleHit(doc)) ?? documents[0]
    const current = visibleHit(page)
    const currentGeometry = geometry()
    stable = current && current === hit && currentGeometry === previousGeometry ? stable + 1 : 0
    previousGeometry = currentGeometry
    hit = current
    if (stable < 3) await pause(50)
  }
  if (!hit || stable < 3)
    throw new Error(`Phone ${gesture} has no settled visible hit target at ${x},${y}`)
  for (const doc of [...documents]) {
    const hit = visibleHit(doc)
    hits.set(doc, hit)
    if (hit?.tagName === 'IFRAME') {
      try {
        const frame = (hit as HTMLIFrameElement).contentDocument
        if (frame && !documents.includes(frame)) documents.push(frame)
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
  }
  for (const doc of documents) listen(doc)
  try {
    if (
      page.elementFromPoint(x, y) !== hit ||
      page.visibilityState !== 'visible' ||
      geometry() !== previousGeometry
    )
      throw new Error(`Phone ${gesture} hit target moved before native input at ${x},${y}`)
    const answer = await send()
    // A native callback may precede WebKit's event dispatch by several frames.
    if (!received || (requiredEvent === 'click' && !clicked)) await pause(150)
    if (!received || (requiredEvent === 'click' && !clicked)) await pause(250)
    if (received && (requiredEvent !== 'click' || clicked)) return answer
    if (!received) await checkAlert?.()
    page = receipt ?? page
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
    for (const [doc, record] of listeners)
      for (const type of types) doc.removeEventListener(type, record, true)
  }
}
