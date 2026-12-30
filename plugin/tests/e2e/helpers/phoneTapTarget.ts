/** Resolve the live control after scrolling and keyboard reflow, before one native tap. */
export async function phoneTapTarget(
  resolve: () => HTMLElement | null,
  wait: (ms: number) => Promise<void>,
  timeoutMs = 10000,
  visibleInset = 0
): Promise<{ x: number; y: number }> {
  const deadline = Date.now() + timeoutMs
  let previous = '',
    stable = 0
  resolve()?.scrollIntoView({ block: 'center', behavior: 'instant' })
  while (Date.now() < deadline) {
    const el = resolve()
    if (el?.isConnected) {
      const doc = el.ownerDocument,
        win = doc.defaultView!
      const r = el.getBoundingClientRect(),
        viewport = win.visualViewport
      const keyboard = Math.max(
        0,
        ...[doc.body, doc.documentElement].map(
          (one) => parseFloat(win.getComputedStyle(one).getPropertyValue('--keyboard-height')) || 0
        )
      )
      const bottom = Math.min(
        win.innerHeight - keyboard,
        viewport ? viewport.offsetTop + viewport.height : win.innerHeight
      )
      const top = viewport?.offsetTop ?? 0
      const left = viewport?.offsetLeft ?? 0
      const right = left + (viewport?.width ?? win.innerWidth)
      const usable = {
        left: Math.max(r.left, left + visibleInset),
        top: Math.max(r.top, top + visibleInset),
        right: Math.min(r.right, right - visibleInset),
        bottom: Math.min(r.bottom, bottom - visibleInset),
      }
      const x = Math.round(visibleInset ? (usable.left + usable.right) / 2 : r.left + r.width / 2)
      const y = Math.round(visibleInset ? (usable.top + usable.bottom) / 2 : r.top + r.height / 2)
      const hit = doc.elementFromPoint(x, y)
      const signature = JSON.stringify([
        r.left,
        r.top,
        r.width,
        r.height,
        viewport?.offsetTop,
        viewport?.height,
        bottom,
      ])
      const visible =
        r.width > 0 &&
        r.height > 0 &&
        (visibleInset
          ? usable.right > usable.left && usable.bottom > usable.top
          : r.top >= top && r.bottom <= bottom) &&
        (hit === el || el.contains(hit))
      stable = visible && signature === previous ? stable + 1 : 0
      previous = visible ? signature : ''
      if (stable >= 6) return { x, y }
    } else stable = 0
    await wait(100)
  }
  throw new Error('Phone tap target did not settle above the keyboard')
}
