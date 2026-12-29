/** Resolve live editor DOM on every frame: cursor updates can replace an embed. */
export async function tapDrawingPhoneTarget(
  resolve: () => Element | null | undefined,
  send: (x: number, y: number) => Promise<unknown>,
  pause: (ms: number) => Promise<void>
): Promise<void> {
  let previous: Element | null | undefined
  let geometry: number[] | undefined
  let scrollGeometry: string | undefined
  let stable = 0
  let observed: unknown
  for (let frame = 0; frame < 100; frame++) {
    const target = resolve()
    const rect = target?.getBoundingClientRect()
    const next = rect ? [rect.left, rect.top, rect.width, rect.height] : undefined
    const viewport = target?.ownerDocument.defaultView?.visualViewport
    const scroll: (number | undefined)[] = [
      viewport?.pageLeft,
      viewport?.pageTop,
      viewport?.width,
      viewport?.height,
      viewport?.scale,
    ]
    for (let parent = target?.parentElement; parent; parent = parent.parentElement)
      scroll.push(parent.scrollLeft, parent.scrollTop)
    const nextScroll = JSON.stringify(scroll)
    // Fractional viewport movement need not stop completely: the native tap must still hit
    // the current target. Keep the mounted-node check, with a one-CSS-pixel layout tolerance.
    stable =
      target &&
      target === previous &&
      next &&
      geometry &&
      nextScroll === scrollGeometry &&
      next.every((value, i) => Math.abs(value - geometry![i]) < 1)
        ? stable + 1
        : 0
    previous = target
    geometry = next
    scrollGeometry = nextScroll
    observed = {
      target: target?.tagName,
      classes: target?.getAttribute('class'),
      rect: next,
      scroll,
      stable,
    }
    if (rect && rect.width > 0 && rect.height > 0 && stable >= 3) {
      const x = rect.left + rect.width / 2,
        y = rect.top + rect.height / 2
      const hit = target!.ownerDocument.elementFromPoint(x, y)
      observed = {
        ...(observed as object),
        point: [x, y],
        hit: hit?.tagName,
        hitClasses: hit?.getAttribute('class'),
      }
      if (hit && target!.contains(hit)) {
        try {
          await send(x, y)
        } catch (error) {
          throw new Error(String(error) + '; drawing target: ' + JSON.stringify(observed), {
            cause: error,
          })
        }
        return
      }
    }
    await pause(100)
  }
  throw new Error('Drawing phone target did not settle: ' + JSON.stringify(observed))
}
