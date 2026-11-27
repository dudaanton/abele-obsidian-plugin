/** Set the pane used by a geometry probe and verify the renderer actually drew it. */
type Split = {
  size: number
  collapsed: boolean
  setSize(size: number): void
  collapse(): void
  expand(): void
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
    style?: {
      getPropertyValue(name: string): string
      getPropertyPriority(name: string): string
      setProperty(name: string, value: string, priority?: string): void
    }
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
  const style = options.leaf.containerEl.style
  const properties = ['flex', 'width', 'min-width', 'max-width']
  const originalStyle =
    style &&
    properties.map((name) => ({
      name,
      value: style.getPropertyValue(name),
      priority: style.getPropertyPriority(name),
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
  const restore = async () => {
    if (style && originalStyle)
      for (const property of originalStyle)
        style.setProperty(property.name, property.value, property.priority)
    for (const item of saved) {
      item.split.setSize(item.size)
      if (item.collapsed) item.split.collapse()
      else item.split.expand()
    }
    if (prior && (prior as Leaf).containerEl?.getBoundingClientRect) {
      workspace.setActiveLeaf(prior, { focus: true })
    }
  }
  try {
    if (options.sidebar) {
      const selected = options.sidebar === 'left' ? left : right
      if (options.mode === 'phone') selected.collapse()
      selected.expand()
      if (options.width !== undefined) selected.setSize(options.width)
    } else if (options.mode === 'desktop') {
      left.collapse()
      right.collapse()
      if (options.width !== undefined && style)
        for (const name of properties)
          style.setProperty(
            name,
            name === 'flex' ? `0 0 ${options.width}px` : `${options.width}px`,
            'important'
          )
    }
    workspace.setActiveLeaf(options.leaf, { focus: true })
    let seen = ''
    for (let i = 0; i < (options.attempts ?? 40); i++) {
      const viewport = observe()
      const rect = options.leaf.containerEl.getBoundingClientRect()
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
