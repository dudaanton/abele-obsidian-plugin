type Driver = (args: string[], timeoutMs: number) => Promise<string>

const frame = /\{\{(-?[\d.]+),\s*(-?[\d.]+)\},\s*\{([\d.]+),\s*([\d.]+)\}\}/

function visibleRows(source: string, labels: ReadonlySet<string>) {
  const lines = source.split('\n')
  const windowFrame = lines.find((line) => /^\s*Window\b/.test(line))?.match(frame)
  if (!windowFrame) return []
  const [, left, top, width, height] = windowFrame.map(Number)
  return lines
    .flatMap((line) => {
      // A checked row ends in a bare trait: label: 'Sample', Selected
      const label = line.match(/\blabel: '(.*?)'(?=, (?:\w+:|[A-Z])|$)/)?.[1]
      const bounds = line.match(frame)
      if (!label || !labels.has(label) || !bounds || /\bWebView,/.test(line)) return []
      const [, x, y, w, h] = bounds.map(Number)
      const center = { label, x: Math.round(x + w / 2), y: Math.round(y + h / 2) }
      return w > 0 &&
        h > 0 &&
        center.x > left &&
        center.x < left + width &&
        center.y > top &&
        center.y < top + height
        ? [center]
        : []
    })
    .sort((a, b) => a.y - b.y)
}

/** Search the native viewport using the opened menu's labels from its page mirror. */
export async function tapNativeMenuItem(
  run: Driver,
  title: string,
  menuLabels: readonly string[],
  pause = () => new Promise((resolve) => setTimeout(resolve, 200))
) {
  const labels = new Set(menuLabels)
  const views: string[] = []
  const target = ['--label', title]
  const targetIndex = menuLabels.indexOf(title)
  let swipes = 0
  let beforeSwipe = ''
  let direction: 'up' | 'down' = 'up'
  for (let observation = 0; observation < 12; observation++) {
    const rows = visibleRows(await run(['source'], 5_000), labels)
    const snapshot = rows.map((row) => row.label).join(', ') || '(none)'
    if (views.length <= swipes && (rows.length || swipes)) {
      views.push(swipes ? `after swipe ${swipes} (${direction}): ${snapshot}` : snapshot)
    }
    // A row activation can dismiss the menu. Never continue swiping on the exposed page.
    if (swipes && !rows.length) break
    if (rows.some((row) => row.label === title)) {
      // Scrolling cannot help the driver resolve a row already in the viewport.
      if (!JSON.parse(await run(['exists', ...target], 5_000)).exists) {
        if (observation < 11) await pause()
        continue
      }
      try {
        await run(['tap', ...target], 5_000)
      } catch (error) {
        throw new Error(
          `Native menu tap failed for "${title}". Visible labels: ${views.join(' | ')}`,
          { cause: error }
        )
      }
      return
    }
    const anchors = rows.filter((row) => row.label !== title)
    const top = anchors[0],
      bottom = anchors.at(-1)
    // Start on a visible row. A screen-relative swipe can hit the canvas outside the popover.
    if (top && bottom && bottom.y - top.y >= 40 && swipes < 5) {
      const topIndex = menuLabels.indexOf(top.label)
      const bottomIndex = menuLabels.indexOf(bottom.label)
      const current = JSON.stringify(rows)
      if (current === beforeSwipe) {
        direction = direction === 'up' ? 'down' : 'up'
      } else if (targetIndex >= 0) {
        // The finger moves down to expose rows above the first visible row.
        const above = topIndex < bottomIndex ? targetIndex < topIndex : targetIndex > topIndex
        direction = above ? 'down' : 'up'
      }
      const [start, end] = direction === 'up' ? [bottom, top] : [top, bottom]
      await run(['swipe', String(start.x), String(start.y), String(start.x), String(end.y)], 5_000)
      beforeSwipe = current
      swipes++
    }
    if (observation < 11) await pause()
  }
  throw new Error(
    `Native menu item "${title}" was not reachable after ${swipes} swipes. Visible labels: ${views.join(' | ') || '(none)'}`
  )
}
