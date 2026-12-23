type Driver = (args: string[], timeoutMs: number) => Promise<string>

const frame = /\{\{(-?[\d.]+),\s*(-?[\d.]+)\},\s*\{([\d.]+),\s*([\d.]+)\}\}/

function visibleRows(source: string, labels: ReadonlySet<string>) {
  const lines = source.split('\n')
  const windowFrame = lines.find((line) => /^\s*Window\b/.test(line))?.match(frame)
  if (!windowFrame) return []
  const [, left, top, width, height] = windowFrame.map(Number)
  return lines
    .flatMap((line) => {
      const label = line.match(/\blabel: '(.*?)'(?=, \w+:|$)/)?.[1]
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
  const shown = new Set<string>()
  const target = ['--label', title]
  let swipes = 0
  let foundMenu = false
  for (let observation = 0; observation < 12; observation++) {
    const rows = visibleRows(await run(['source'], 5_000), labels)
    for (const row of rows) shown.add(row.label)
    if (foundMenu && !rows.length) break
    foundMenu ||= rows.length > 0
    if (
      rows.some((row) => row.label === title) &&
      JSON.parse(await run(['exists', ...target], 5_000)).exists
    ) {
      try {
        await run(['tap', ...target], 5_000)
      } catch (error) {
        throw new Error(
          `Native menu tap failed for "${title}". Visible labels: ${[...shown].join(', ')}`,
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
      await run(
        ['swipe', String(bottom.x), String(bottom.y), String(bottom.x), String(top.y)],
        5_000
      )
      swipes++
    }
    if (observation < 11) await pause()
  }
  throw new Error(
    `Native menu item "${title}" was not reachable after ${swipes} swipes. Visible labels: ${[...shown].join(', ') || '(none)'}`
  )
}
