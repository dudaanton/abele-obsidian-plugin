/** Simulate host adoption without remounting the component. */
export function trackMigration() {
  const prior = HTMLElement.prototype.onWindowMigrated
  const listeners = new Map<HTMLElement, Set<(win: Window) => void>>()
  HTMLElement.prototype.onWindowMigrated = function (listener) {
    const set = listeners.get(this) ?? new Set()
    listeners.set(this, set)
    set.add(listener)
    return () => set.delete(listener)
  }
  return {
    move(root: HTMLElement, win: Window) {
      win.document.body.append(root)
      for (const [el, set] of listeners)
        if (root.contains(el)) for (const listener of set) listener(win)
    },
    restore() {
      HTMLElement.prototype.onWindowMigrated = prior
    },
  }
}
