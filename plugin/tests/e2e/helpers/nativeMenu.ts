type Driver = (args: string[], timeoutMs: number) => Promise<string>

const bounds = /\{\{(-?[\d.]+),\s*(-?[\d.]+)\},\s*\{([\d.]+),\s*([\d.]+)\}\}/

export function nativeActionRows(source: string, legacy = false) {
  const ancestry: { depth: number; kind: string; menuFrame?: number[]; menuId?: number }[] = []
  const counts = new Map<string, number>()
  let window: number[] | undefined
  return source
    .split(/\nPath to element:/)[0]
    .split('\n')
    .flatMap((line, lineIndex) => {
      const row = /^(\s*)(\w+)[, (]/.exec(line)
      if (!row) return []
      const [, indent, kind] = row
      const depth = indent.length
      while (ancestry.length && ancestry.at(-1)!.depth >= depth) ancestry.pop()
      const inPage = ancestry.some((parent) => parent.kind === 'WebView')
      const menu = ancestry.findLast((parent) => parent.menuId !== undefined)
      const frame = line.match(bounds)?.slice(1).map(Number)
      ancestry.push({
        depth,
        kind,
        ...(/Menu|Popover/.test(kind) && kind !== 'MenuItem'
          ? { menuFrame: frame, menuId: lineIndex }
          : {}),
      })
      if (kind === 'Window' && frame && !window) window = frame
      const label = line.match(/\blabel: '(.*?)'(?=, (?:\w+:|[A-Z])|$)/)?.[1]
      if (!label || kind === 'Application' || kind === 'Window') return []
      const index = counts.get(label) ?? 0
      counts.set(label, index + 1)
      if (!frame || !window || kind === 'WebView') return []
      if ((!legacy || menu) && (inPage || !/^(Button|MenuItem)$/.test(kind))) return []
      const [x, y, w, h] = frame
      const [left, top, width, height] = window
      if (
        !w ||
        !h ||
        x + w / 2 <= left ||
        y + h / 2 <= top ||
        x + w / 2 >= left + width ||
        y + h / 2 >= top + height
      )
        return []
      const center = { x: Math.round(x + w / 2), y: Math.round(y + h / 2) }
      if (menu?.menuFrame) {
        const [mx, my, mw, mh] = menu.menuFrame
        if (center.x <= mx || center.x >= mx + mw || center.y <= my || center.y >= my + mh)
          return []
      }
      return [
        {
          label,
          index,
          inMenu: !!menu || kind === 'MenuItem',
          menuId: menu?.menuId,
          frame,
          ...center,
        },
      ]
    })
}

type NativeRow = ReturnType<typeof nativeActionRows>[number]

function describeRows(rows: NativeRow[]): string {
  return (
    rows.map(({ label, index, frame }) => `${label}#${index} [${frame.join(',')}]`).join(', ') ||
    '(none)'
  )
}

const sameColumn = (row: NativeRow, anchor: NativeRow) =>
  Math.abs(row.frame[0] - anchor.frame[0]) <= 4 &&
  Math.abs(row.frame[0] + row.frame[2] - anchor.frame[0] - anchor.frame[2]) <= 4

/** Some native dumps flatten the menu into sibling buttons. A duplicate shared
 * with the header can be resolved when only one occurrence is in the row stack. */
function flattenedMenuAnchor(
  rows: NativeRow[],
  menuLabels: readonly string[]
): NativeRow | undefined {
  for (const label of new Set(menuLabels)) {
    if (menuLabels.indexOf(label) !== menuLabels.lastIndexOf(label)) continue
    const matches = rows.filter((row) => row.label === label)
    if (matches.length < 2) continue
    const inStack = matches.filter((row) =>
      rows.some((other) => other.label !== label && sameColumn(other, row))
    )
    if (inStack.length === 1) return inStack[0]
    throw new Error(
      'Cannot distinguish the flattened native menu from the header: ' + describeRows(rows)
    )
  }
}

export function frontNativeMenu(rows: NativeRow[]): NativeRow[] {
  const front = rows.findLast((row) => row.inMenu)
  return front ? rows.filter((row) => row.inMenu && row.menuId === front.menuId) : []
}

export function nativeLabelTapArgs(source: string, label: string): string[] {
  const menu = frontNativeMenu(nativeActionRows(source))
  if (!menu.length) return ['tap', '--label', label]
  const matches = menu.filter((row) => row.label === label)
  if (matches.length !== 1)
    throw Error(
      'Native menu does not have one visible "' +
        label +
        '" row. Visible labels: ' +
        menu.map((row) => row.label).join(', ')
    )
  return indexedTap(matches[0])
}

function indexedTap({ label, index }: NativeRow): string[] {
  return ['call', '/tap', JSON.stringify({ label, index })]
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
  const swipeDetails: string[] = []
  let lastRows: NativeRow[] = []
  const target = ['--label', title]
  const targetIndex = menuLabels.indexOf(title)
  let swipes = 0
  let beforeSwipe = ''
  let direction: 'up' | 'down' = 'up'
  let hasMenuScope = false
  let flattenedAnchor: NativeRow | undefined
  let closed = false
  for (let observation = 0; observation < 12; observation++) {
    const all = nativeActionRows(await run(['source'], 5_000), true)
    const menu = frontNativeMenu(all)
    hasMenuScope ||= menu.length > 0
    const candidates = (hasMenuScope ? menu : all)
      .filter((row) => labels.has(row.label))
      .sort((a, b) => a.y - b.y)
    if (!hasMenuScope) flattenedAnchor ??= flattenedMenuAnchor(candidates, menuLabels)
    const rows =
      !hasMenuScope && flattenedAnchor
        ? candidates.filter((row) => sameColumn(row, flattenedAnchor!))
        : candidates
    const scopedLookup = hasMenuScope || !!flattenedAnchor
    lastRows = rows
    const snapshot = rows.map((row) => row.label).join(', ') || '(none)'
    if (views.length <= swipes && (rows.length || swipes)) {
      views.push(swipes ? `after swipe ${swipes} (${direction}): ${snapshot}` : snapshot)
    }
    // A row activation can dismiss the menu. Never continue swiping on the exposed page.
    if (swipes && (hasMenuScope ? !menu.length : !rows.length)) {
      closed = true
      break
    }
    const matches = rows.filter((row) => row.label === title)
    if (scopedLookup && matches.length > 1)
      throw Error('Native menu has multiple visible "' + title + '" rows: ' + snapshot)
    if (matches.length) {
      // Scrolling cannot help the driver resolve a row already in the viewport.
      if (!scopedLookup) {
        let exists: boolean
        try {
          exists = JSON.parse(await run(['exists', ...target], 5_000)).exists
        } catch (error) {
          throw new Error(
            `Native menu lookup failed for "${title}". Visible labels: ${views.join(' | ')}`,
            { cause: error }
          )
        }
        if (!exists) {
          if (observation < 11) await pause()
          continue
        }
      }
      try {
        await run(scopedLookup ? indexedTap(matches[0]) : ['tap', ...target], 5_000)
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
      // A long stroke between the outer row centers can enter platform edge regions.
      // Keep that gesture inside the row stack, including when its ancestry is flattened.
      const distance = end.y - start.y
      const inset = Math.abs(distance) >= 400
      const startY = inset ? Math.round(start.y + distance * 0.35) : start.y
      const endY = inset ? Math.round(start.y + distance * 0.7) : end.y
      swipeDetails.push(
        `${hasMenuScope ? 'scoped' : 'ancestry-free'} swipe ${swipes + 1} (${start.x},${startY} -> ${start.x},${endY}): ${describeRows(rows)}`
      )
      await run(['swipe', String(start.x), String(startY), String(start.x), String(endY)], 5_000)
      beforeSwipe = current
      swipes++
    }
    if (observation < 11) await pause()
  }
  const details = swipeDetails.length
    ? `; ${swipeDetails.join('; ')}; final rows: ${describeRows(lastRows)}`
    : ''
  throw new Error(
    `Native menu item "${title}" was not reachable after ${swipes} swipes. Visible labels: ${views.join(' | ') || '(none)'}${closed ? '; menu closed after swipe ' + swipes : ''}${details}`
  )
}

const registeredNativeMenus = `[...(window.app?.nativeChrome?.menus?.menus?.values() ?? [])].filter(entry=>entry.menu.nativeHandle)`

/** Browser mirror used by tests that have both page menus and native actions. */
export const phoneMenuElements = `(window.__e2eHost?.surfaces.menus() ?? [...${registeredNativeMenus}.map(entry=>entry.menu.dom), ...document.querySelectorAll('.menu')])`
export const phoneMenuItem = (title: string) =>
  `${phoneMenuElements}.flatMap(menu=>[...menu.querySelectorAll('.menu-item')]).find(item=>item.querySelector('.menu-item-title')?.textContent.trim()===${JSON.stringify(title)})`

type MenuPage = {
  run<T>(body: string): T
  press(expression: string): Promise<void>
  until(expression: string): Promise<void>
}

/** Menu operations shared by phone tests and the phone host's label transport. */
export function phoneMenu(driver: Driver, page?: MenuPage) {
  const waitOpen = async () => {
    await page?.until(`${phoneMenuElements}.length`)
  }
  const chooseLabel = async (title: string) =>
    driver(nativeLabelTapArgs(await driver(['source'], 5_000), title), 5_000)
  return {
    chooseLabel,
    tapVisible: (row: NativeRow) => driver(indexedTap(row), 5_000),
    async open(action: () => Promise<void>) {
      await action()
      await waitOpen()
    },
    async choose(title: string, knownLabels?: readonly string[]) {
      if (knownLabels?.includes(title)) return tapNativeMenuItem(driver, title, knownLabels)
      if (!page) return chooseLabel(title)
      await waitOpen()
      const labels = page.run<string[] | null>(
        `const title = ${JSON.stringify(title)}
        const surfaces = window.__e2eHost?.surfaces
        if (surfaces) return surfaces.nativeMenuLabels(title) ?? null
        return ${registeredNativeMenus}.map(({menu}) =>
          [...menu.dom.querySelectorAll('.menu-item-title')].map(item => item.textContent?.trim())
        ).findLast(labels => labels.includes(title)) ?? null`
      )
      if (labels?.length) return tapNativeMenuItem(driver, title, labels)
      const item = phoneMenuItem(title)
      await page.until(item)
      return page.press(item)
    },
    dismiss() {
      return page?.run(`
        const surfaces = window.__e2eHost?.surfaces
        if (surfaces) await surfaces.hideMenus()
        else for (const {menu} of ${registeredNativeMenus}) menu.hide?.()
        return true
      `)
    },
  }
}
