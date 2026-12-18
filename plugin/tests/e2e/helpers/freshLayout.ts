/** Set the pane used by a geometry probe and verify the renderer actually drew it. */
type Split = {
  size?: number
  collapsed: boolean
  setSize?(size: number): void
  collapse(): void
  expand(): void
  containerEl?: { style?: PaneStyle }
}

type PaneStyle = {
  getPropertyValue(name: string): string
  getPropertyPriority(name: string): string
  setProperty(name: string, value: string, priority?: string): void
}

type Workspace = {
  leftSplit: Split
  rightSplit: Split
  activeLeaf: unknown
  setActiveLeaf(leaf: unknown, options: { focus: boolean }): void
}

type Leaf = {
  containerEl: {
    getBoundingClientRect(): { width: number; height: number; left?: number; right?: number }
    style?: PaneStyle
  }
}

export type MeasuredLayoutOptions = {
  mode: 'desktop' | 'phone'
  leaf: Leaf
  sidebar?: 'left' | 'right'
  width?: number
  minWidth?: number
  minHeight?: number
  tolerance?: number
  attempts?: number
  observe?: () => { mobile: boolean; width: number; height: number }
  pause?: () => Promise<void>
  measure?: () => { width: number; height: number; left?: number; right?: number; top?: number }
}

export async function prepareMeasuredLayout(
  workspace: Workspace,
  options: MeasuredLayoutOptions
): Promise<() => Promise<void>> {
  const left = workspace.leftSplit,
    right = workspace.rightSplit
  const saved = [left, right].map((split) => ({
    split,
    size: split.size,
    collapsed: split.collapsed,
  }))
  const prior = workspace.activeLeaf
  const properties = ['flex', 'width', 'min-width', 'max-width']
  const originalStyles = [
    options.leaf.containerEl.style,
    left.containerEl?.style,
    right.containerEl?.style,
  ]
    .filter((style): style is PaneStyle => !!style)
    .map((style) => ({
      style,
      properties: properties.map((name) => ({
        name,
        value: style.getPropertyValue(name),
        priority: style.getPropertyPriority(name),
      })),
    }))
  const observe =
    options.observe ??
    (() => ({
      mobile:
        document.body.classList.contains('is-mobile') ||
        document.body.classList.contains('is-phone'),
      width: window.innerWidth,
      height: window.innerHeight,
    }))
  const pause = options.pause ?? (() => new Promise<void>((resolve) => setTimeout(resolve, 50)))
  const setPaneWidth = (style: PaneStyle | undefined, width: number) => {
    if (!style) return
    for (const name of properties)
      style.setProperty(name, name === 'flex' ? `0 0 ${width}px` : `${width}px`, 'important')
  }
  const restore = async () => {
    for (const item of originalStyles)
      for (const property of item.properties)
        item.style.setProperty(property.name, property.value, property.priority)
    for (const item of saved) {
      if (typeof item.size === 'number') item.split.setSize?.(item.size)
      if (item.collapsed) item.split.collapse()
      else item.split.expand()
    }
    if (prior && (prior as Leaf).containerEl?.getBoundingClientRect) {
      workspace.setActiveLeaf(prior, { focus: true })
    }
  }
  try {
    // Focusing a leaf can dismiss a mobile drawer. Open it after that host action.
    workspace.setActiveLeaf(options.leaf, { focus: true })
    if (options.sidebar) {
      const selected = options.sidebar === 'left' ? left : right
      // Do not start a close animation before opening: its completion can hide the
      // drawer after the geometry below has already been accepted.
      selected.expand()
      if (options.width !== undefined) {
        if (selected.setSize) selected.setSize(options.width)
        else {
          setPaneWidth(selected.containerEl?.style, options.width)
          setPaneWidth(options.leaf.containerEl.style, options.width)
        }
      }
    } else {
      left.collapse()
      right.collapse()
      if (options.mode === 'desktop' && options.width !== undefined)
        setPaneWidth(options.leaf.containerEl.style, options.width)
    }
    let seen = ''
    let previous = ''
    let stable = 0
    for (let i = 0; i < (options.attempts ?? 40); i++) {
      const viewport = observe()
      const rect = options.measure?.() ?? options.leaf.containerEl.getBoundingClientRect()
      // A drawer transition can start after the first in-bounds measurement.
      // Require successive rendered positions before issuing a phone gesture.
      const geometry = JSON.stringify([
        rect.left,
        rect.right,
        rect.width,
        rect.height,
        'top' in rect ? rect.top : undefined,
      ])
      const drawer = (options.leaf.containerEl as unknown as HTMLElement).closest?.(
        '.workspace-drawer'
      )
      // A transition can be scheduled before it moves the first pixel. Its actual
      // animation state must finish as well as the successive geometry samples.
      const animating =
        drawer
          ?.getAnimations?.()
          .some((animation) => animation.playState === 'running' || animation.pending) ?? false
      stable = !animating && geometry === previous ? stable + 1 : 0
      previous = geometry
      const split = options.sidebar === 'left' ? left : right
      seen = JSON.stringify({
        mode: options.mode,
        mobile: viewport.mobile,
        viewport,
        pane: {
          width: Math.round(rect.width),
          height: Math.round(rect.height),
          left: rect.left,
          right: rect.right,
        },
        sidebar: options.sidebar,
        sidebarSize: options.sidebar ? split.size : undefined,
        leftCollapsed: left.collapsed,
        rightCollapsed: right.collapsed,
      })
      if (
        viewport.mobile === (options.mode === 'phone') &&
        (!options.sidebar || !split.collapsed) &&
        (options.mode !== 'phone' || options.sidebar || (left.collapsed && right.collapsed)) &&
        (options.mode !== 'phone' || stable >= 3) &&
        (options.width === undefined ||
          Math.abs(rect.width - options.width) <= (options.tolerance ?? 1)) &&
        (options.minWidth === undefined || rect.width >= options.minWidth) &&
        (options.minHeight === undefined || rect.height >= options.minHeight) &&
        (options.mode !== 'phone' ||
          rect.left === undefined ||
          rect.right === undefined ||
          (rect.left >= -1 && rect.right <= viewport.width + 1)) &&
        workspace.activeLeaf === options.leaf
      )
        return restore
      // Some workspace layouts accept setSize() but keep the rendered leaf at its old width.
      // Recover from the measured pane, then continue to require the requested geometry.
      if (
        i === 4 &&
        options.sidebar &&
        options.width !== undefined &&
        Math.abs(rect.width - options.width) > (options.tolerance ?? 1)
      ) {
        setPaneWidth(split.containerEl?.style, options.width)
        setPaneWidth(options.leaf.containerEl.style, options.width)
      }
      // A pending host close can finish after focus. Its collapsed state is the
      // signal to reopen; measurements must still converge before returning.
      if (options.sidebar && split.collapsed) {
        stable = 0
        split.expand()
      }
      await pause()
    }
    throw new Error(
      `Measured layout did not settle: ${seen}; requested ${JSON.stringify({
        mode: options.mode,
        sidebar: options.sidebar,
        width: options.width,
        minWidth: options.minWidth,
        minHeight: options.minHeight,
      })}`
    )
  } catch (error) {
    await restore()
    throw error
  }
}
