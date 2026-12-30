/** Resolve the live control after scrolling and keyboard reflow, before one native tap. */
export async function phoneTapTarget(
  resolve: () => HTMLElement | null,
  wait: (ms: number) => Promise<void>,
  timeoutMs = 10000,
  visibleInset = 0
): Promise<{ x: number; y: number }> {
  const deadline = Date.now() + timeoutMs
  let previous = '',
    stable = 0,
    obstruction = ''
  let positioned: HTMLElement | null = null
  while (Date.now() < deadline) {
    const el = resolve()
    if (el?.isConnected && el.ownerDocument.defaultView) {
      const doc = el.ownerDocument,
        win = doc.defaultView!
      const r = el.getBoundingClientRect(),
        viewport = win.visualViewport
      if (
        r.width <= 0 ||
        r.height <= 0 ||
        (viewport?.width ?? win.innerWidth) <= 0 ||
        (viewport?.height ?? win.innerHeight) <= 0
      ) {
        positioned = null
        previous = ''
        stable = 0
        obstruction = 'Target or its document viewport has no layout'
        await wait(100)
        continue
      }
      if (positioned !== el) {
        positioned = el
        previous = ''
        stable = 0
        el.scrollIntoView({ block: 'center', behavior: 'instant' })
        await wait(100)
        continue
      }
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
      let x = Math.round(visibleInset ? (usable.left + usable.right) / 2 : r.left + r.width / 2)
      let y = Math.round(visibleInset ? (usable.top + usable.bottom) / 2 : r.top + r.height / 2)
      let hit = doc.elementFromPoint(x, y)
      const hitsDrawing = (node: Element | null) =>
        (node === el || el.contains(node)) &&
        (!visibleInset || !node?.closest('button, .clickable-icon'))
      if (
        visibleInset &&
        usable.right > usable.left &&
        usable.bottom > usable.top &&
        !hitsDrawing(hit)
      ) {
        outer: for (const row of [0.25, 0.75, 0.5, 0.1, 0.9]) {
          for (const column of [0.5, 0.25, 0.75, 0.1, 0.9]) {
            const px = Math.round(usable.left + (usable.right - usable.left) * column)
            const py = Math.round(usable.top + (usable.bottom - usable.top) * row)
            const candidate = doc.elementFromPoint(px, py)
            if (!hitsDrawing(candidate)) continue
            x = px
            y = py
            hit = candidate
            break outer
          }
        }
      }
      obstruction = JSON.stringify({
        x,
        y,
        hit: hit?.tagName,
        classes: hit?.getAttribute?.('class'),
        keyboard,
        usable,
      })
      const signature = JSON.stringify([
        x,
        y,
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
        hitsDrawing(hit)
      stable = visible && signature === previous ? stable + 1 : 0
      previous = visible ? signature : ''
      if (stable >= 6) return { x, y }
    } else {
      positioned = null
      previous = ''
      stable = 0
    }
    await wait(100)
  }
  throw new Error('Phone tap target did not settle above the keyboard: ' + obstruction)
}
