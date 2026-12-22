/** Resolve at the point of use. A leaf may have moved since setup. */
export function viewDocument(node?: Node | null): Document {
  return node?.ownerDocument ?? (typeof activeDocument === 'undefined' ? document : activeDocument)
}

export function viewWindow(node?: Node | null) {
  return viewDocument(node).defaultView ?? window
}

// Timers with no DOM target (debounced saves, polling) must be cancelled on the
// same clock even after a tab has moved or its window has closed.
export const uiTimers = {
  setTimeout: (callback: () => void, delay?: number) => window.setTimeout(callback, delay),
  clearTimeout: (id?: number) => window.clearTimeout(id),
  setInterval: (callback: () => void, delay?: number) => window.setInterval(callback, delay),
  clearInterval: (id?: number) => window.clearInterval(id),
}

/** Obsidian can adopt the same DOM into another window without a Vue remount. */
export function followViewWindow(el: HTMLElement, attach: (win: Window) => () => void) {
  let detach = attach(viewWindow(el))
  const stop = el.onWindowMigrated?.((win) => {
    detach()
    detach = attach(win)
  })
  return () => {
    stop?.()
    detach()
  }
}

// A node keeps its original realm's prototype even after adoption.
export function isDomNode(value: unknown): value is Node {
  return typeof (value as Node | null)?.nodeType === 'number'
}

export function isDomElement(value: unknown): value is Element {
  return (value as Node | null)?.nodeType === 1
}

export function isHtmlElement(value: unknown): value is HTMLElement {
  return isDomElement(value) && value.namespaceURI === 'http://www.w3.org/1999/xhtml'
}
