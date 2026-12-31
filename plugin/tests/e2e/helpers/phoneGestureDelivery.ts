/** Recompute for each gesture. A drawer can adopt its leaves after the host was installed. */
export function phonePages(main: Document = document): Document[] {
  type Pane = { containerEl?: HTMLElement; collapsed?: boolean }
  const win = main.defaultView as (Window & { app?: unknown }) | null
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
  send: (offsetY: number) => Promise<T>,
  pages: Document | Document[] = document,
  pause: (ms: number) => Promise<void> = (ms) => new Promise((done) => setTimeout(done, ms)),
  requiredEvent?: 'click',
  checkAlert?: () => Promise<unknown>,
  currentPages?: () => Document[]
): Promise<T> {
  const documents = Array.isArray(pages) ? [...pages] : [pages]
  const visibleHit = (doc: Document) =>
    doc.visibilityState === 'visible' ? doc.elementFromPoint(x, y) : null
  let page = documents[0]
  const eligible = new Set<Document>()
  const receiptTypes = ['touchstart', 'pointerdown', 'mousedown', 'wheel', 'click']
  const types = [
    ...receiptTypes,
    'touchend',
    'touchcancel',
    'pointerup',
    'pointercancel',
    'mouseup',
  ]
  let observed = false
  let received = false
  let clicked = false
  let receipt: Document | undefined
  const listeners = new Map<Document, (event: Event) => void>()
  const listen = (doc: Document) => {
    const record = (event: Event) => {
      if (!event.isTrusted) return
      observed = true
      if (!eligible.has(doc) || !receiptTypes.includes(event.type)) return
      if (doc === page && event.target !== hit && !hit?.contains?.(event.target as Node)) return
      if (receipt && receipt !== doc) return
      receipt = doc
      received = true
      if (event.type === 'click') clicked = true
    }
    listeners.set(doc, record)
    for (const type of types) doc.addEventListener(type, record, true)
  }
  // The host can acknowledge a touch while the page is still moving or covered.
  // Resolve a stable hit before native input.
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
  // Only the settled surface and its embedded content can acknowledge the gesture.
  eligible.add(page)
  const includeFrame = (frame?: Document | null) => {
    if (!frame) return
    eligible.add(frame)
    if (!documents.includes(frame)) documents.push(frame)
  }
  if (hit.tagName === 'IFRAME') {
    try {
      includeFrame((hit as HTMLIFrameElement).contentDocument)
    } catch {
      /* Cross-origin frame. */
    }
  }
  // The reader exposes its documents through a closed shadow root.
  if (hit.tagName.startsWith('FOLIATE-VIEW')) {
    const view = hit as Element & {
      renderer?: { getContents?: () => { doc?: Document }[] }
    }
    for (const { doc } of view.renderer?.getContents?.() ?? []) includeFrame(doc)
  }
  for (const doc of documents) listen(doc)
  try {
    const sameTarget = () => visibleHit(page) === hit && geometry() === previousGeometry
    if (!sameTarget())
      throw new Error(`Phone ${gesture} hit target moved before native input at ${x},${y}`)
    // A native sheet owns a bottom-aligned WebView. Hit testing and receipt stay
    // in client coordinates. Only the physical gesture uses screen coordinates.
    const win = page.defaultView
    const offsetY =
      win && page.body?.classList.contains('is-native-sheet')
        ? Math.max(0, win.screen.height - win.innerHeight)
        : 0
    const sameSurfaces = () => {
      const current = currentPages?.()
      return (
        current?.length === documents.length &&
        current.every(
          (doc, i) => doc === documents[i] && !doc.querySelector?.('iframe, frame, foliate-view')
        )
      )
    }
    // Embedded content can receive input outside the watched document set.
    const canReplay = gesture === 'tap' && eligible.size === 1 && sameSurfaces()
    let attempts = 0
    do {
      attempts++
      const answer = await send(offsetY)
      // The native callback may precede WebKit event dispatch by several frames.
      if (!received || (requiredEvent === 'click' && !clicked)) await pause(150)
      if (!received || (requiredEvent === 'click' && !clicked)) await pause(250)
      if (received && (requiredEvent !== 'click' || clicked)) return answer
      if (!observed) await checkAlert?.()
      if (received && (requiredEvent !== 'click' || clicked)) return answer
    } while (attempts === 1 && canReplay && !observed && sameSurfaces() && sameTarget())
    page = receipt ?? page
    throw new Error(
      `Phone ${gesture} ${requiredEvent === 'click' && received ? 'click not delivered' : 'not delivered to page'} after ${attempts} acknowledged attempt${attempts === 1 ? '' : 's'}: ${JSON.stringify(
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

/** Serialized with the phone host. Native menus keep their items in a detached menu root. */
export function phoneSurfaces(
  pages: () => Document[],
  app: {
    nativeChrome?: {
      isShown?: () => boolean
      menus?: {
        menus?: Map<
          number,
          {
            doc: Document
            menu: {
              nativeHandle?: unknown
              dom: HTMLElement
              hide?: () => void
              setUseNativeMenu?: (native: boolean) => void
              showAtPosition?: (point: { x: number; y: number }, doc: Document) => void
            }
          }
        >
      }
    }
  }
) {
  const all = (selector: string) =>
    pages().flatMap((doc) => Array.from(doc.querySelectorAll<HTMLElement>(selector)))
  const native = () =>
    Array.from(app?.nativeChrome?.menus?.menus?.values() ?? []).filter(
      (entry) => entry.menu.nativeHandle && pages().includes(entry.doc)
    )
  const menus = () => [...new Set([...native().map((entry) => entry.menu.dom), ...all('.menu')])]
  return {
    assertUnobstructed: (target: Element) => {
      const obstruction = all('.modal, .mod-native-sheet').find(
        (el) =>
          el.ownerDocument !== target.ownerDocument &&
          el.isConnected &&
          el.ownerDocument.visibilityState === 'visible' &&
          el.getClientRects().length > 0
      )
      if (obstruction)
        throw Error(
          'Phone gesture obstructed by a modal in another document: ' +
            (obstruction.getAttribute('data-abele-fixture') ?? obstruction.className)
        )
    },
    pages,
    querySelectorAll: all,
    querySelector: (selector: string) => all(selector)[0] ?? null,
    all,
    query: (selector: string) => all(selector)[0],
    menus,
    nativeMenuLabels: (title: string) => {
      const menu = native().at(-1)?.menu.dom
      const labels = Array.from(menu?.querySelectorAll('.menu-item-title') ?? []).map((item) =>
        (item.textContent ?? '').trim()
      )
      return labels.includes(title) ? labels : undefined
    },
    // A view can register its own actions alongside the menu opened by a tap.
    openedMenu: (before: HTMLElement[]) =>
      menus()
        .filter((menu) => !before.includes(menu) && menu.querySelector('.menu-item'))
        .at(-1),
    menuItems: (selector = '.menu-item') =>
      menus().flatMap((menu) => Array.from(menu.querySelectorAll<HTMLElement>(selector))),
    // Native controls have no CSS boxes. Keep the same actions for the separate
    // theme/layout audit, asking the host to render them in the page.
    showMenuForMeasurement: (target?: HTMLElement, expected?: string[], pageOnly = false) => {
      const current = target ? native().find((entry) => entry.menu.dom === target) : native().at(-1)
      if (expected) {
        if (
          !target ||
          (!current && (!target.isConnected || (!pageOnly && app?.nativeChrome?.isShown?.())))
        )
          throw Error('Expected the opened menu to be registered before measuring it')
        const titles = Array.from(target.querySelectorAll('.menu-item'), (item) =>
          item.querySelector('.menu-item-title')?.textContent?.trim()
        )
        if (titles.length !== expected.length || titles.some((title, i) => title !== expected[i]))
          throw Error('Unexpected menu items before measurement: ' + JSON.stringify(titles))
      }
      if (!current) return
      const { menu, doc } = current
      menu.hide?.()
      menu.setUseNativeMenu?.(false)
      menu.showAtPosition?.({ x: 0, y: 0 }, doc)
    },
    hideMenus: async () => {
      const entries = native()
      const sheets = all('.menu')
      for (const entry of entries) entry.menu.hide?.()
      // A page menu listens for a press outside it. HTMLElement.hide() only
      // changes display and leaves the host's dismissal listeners installed.
      for (const menu of sheets) {
        if (!menu.isConnected) continue
        const doc = menu.ownerDocument
        const sibling = menu.classList.contains('mod-sheet')
          ? menu.previousElementSibling
          : menu.nextElementSibling
        const backdrop = sibling?.classList.contains('suggestion-bg')
          ? (sibling as HTMLElement)
          : menu.parentElement?.querySelector<HTMLElement>(
              ':scope > .menu-bg, :scope.modal-container > .modal-bg'
            )
        const Mouse = doc.defaultView?.MouseEvent ?? MouseEvent
        const outside = backdrop ?? doc.body
        outside.dispatchEvent(new Mouse('mousedown', { bubbles: true, cancelable: true }))
        if (menu.isConnected) backdrop?.click()
      }
      for (let i = 0; i < 80; i++) {
        if (!sheets.some((menu) => menu.isConnected) && !native().length) return
        await new Promise((resolve) => setTimeout(resolve, 50))
      }
      throw Error(
        'Phone menu did not close: ' +
          JSON.stringify({
            native: native().length,
            sheets: sheets
              .filter((menu) => menu.isConnected)
              .map((menu) => ({
                classes: menu.className,
                previous: menu.previousElementSibling?.className,
                next: menu.nextElementSibling?.className,
                bounds: menu.getBoundingClientRect().toJSON(),
              })),
          })
      )
    },
  }
}
