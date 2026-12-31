/** Serialized into probes: no imports or module state may be used here. */
export async function removeStaleLogTimerFixture<File>(vault: {
  getAbstractFileByPath(path: string): File | null
  delete(file: File, force: boolean): Promise<unknown>
}): Promise<void> {
  const stale = vault.getAbstractFileByPath('Sample log timer probe')
  // This exact folder belongs only to the probe; a crashed run may leave it behind.
  if (stale) await vault.delete(stale, true)
}

export async function remountFixtureView(
  workspace: {
    getLeavesOfType(type: string): Array<{
      getViewState(): { type: string }
      setViewState(state: { type: string }): Promise<unknown>
    }>
  },
  type: string
): Promise<void> {
  for (const leaf of workspace.getLeavesOfType(type)) {
    const state = leaf.getViewState()
    await leaf.setViewState({ type: 'empty' })
    await leaf.setViewState(state)
  }
}

export function createFixtureTab(
  workspace: {
    activeLeaf: unknown
    rootSplit: unknown
    getLeaf(
      mode: 'tab' | 'split' | 'window' | boolean,
      direction?: 'horizontal' | 'vertical'
    ): unknown
    createLeafInParent(parent: unknown, index: number): unknown
  },
  mode: 'tab' | 'split' | 'window' | boolean = 'tab',
  direction?: 'horizontal' | 'vertical'
): unknown {
  // An empty mobile workspace has no active leaf whose parent can host a new tab.
  return mode === 'window' || workspace.activeLeaf
    ? direction
      ? workspace.getLeaf(mode, direction)
      : workspace.getLeaf(mode)
    : workspace.createLeafInParent(workspace.rootSplit, 0)
}

export function hasFixtureLeaf<Leaf extends { parent: unknown }>(
  workspace: { iterateAllLeaves(visit: (leaf: Leaf) => void): void },
  leaf: Leaf | null | undefined
): leaf is Leaf {
  if (!leaf?.parent) return false
  let attached = false
  workspace.iterateAllLeaves((current) => {
    if (current === leaf) attached = true
  })
  return attached
}

/** Serialized phone fixture boundary. The snapshot contains no live view or document references. */
export async function phoneWorkspaceBoundary(
  win: Window,
  saved?: {
    main: unknown
    mainLeaf: string | null
    focusedLeaf: string | null
    focus: string | null
    activeDocument?: string | null
    left: boolean
    right: boolean
  }
) {
  const host = win as Window & { app: any; __e2eHost?: any; activeDocument?: Document }
  const ws = host.app.workspace
  const leaves = () => {
    const result: any[] = []
    ws.iterateAllLeaves((leaf: any) => {
      if (leaf.parent) result.push(leaf)
    })
    return result
  }
  const splits = { left: ws.leftSplit, right: ws.rightSplit }
  const splitDocument = (side: keyof typeof splits) =>
    leaves().find(
      (leaf) =>
        leaf.getRoot() === splits[side] && leaf.view?.containerEl?.ownerDocument !== win.document
    )?.view?.containerEl?.ownerDocument ?? splits[side].containerEl?.ownerDocument
  const docs = () => ({
    main: win.document,
    left: splitDocument('left'),
    right: splitDocument('right'),
  })
  const role = (doc?: Document) =>
    Object.entries(docs()).find(([, candidate]) => doc && candidate === doc)?.[0] ??
    (doc ? 'other' : null)
  const pages = (): Document[] =>
    host.__e2eHost?.surfaces.pages() ??
    [
      ...new Set([
        win.document,
        ...Object.values(docs()),
        ...leaves().map((leaf) => leaf.view.containerEl.ownerDocument),
      ]),
    ].filter(Boolean)
  const read = () => {
    const main = leaves().filter((leaf) => leaf.getRoot() === ws.rootSplit)
    const active = ws.activeLeaf
    const focused = pages().find((doc: Document) => doc.hasFocus())
    const recent = ws.getMostRecentLeaf(ws.rootSplit)
    const mainLeaf = main.includes(active) ? active : main.includes(recent) ? recent : main[0]
    return {
      main: ws.getLayout().main,
      mainLeaf: mainLeaf?.id ?? null,
      focusedLeaf: active?.id ?? null,
      focus: role(focused),
      activeDocument: role(host.activeDocument),
      left: !!splits.left.collapsed,
      right: !!splits.right.collapsed,
    }
  }
  if (!saved) return read()

  type LayoutEntry = {
    id?: string
    type?: string
    children?: LayoutEntry[]
    state?: { type?: string; state?: { file?: string } }
  }
  const layoutLeaves = (node: LayoutEntry | undefined): LayoutEntry[] =>
    !node ? [] : node.children ? node.children.flatMap(layoutLeaves) : [node]
  const describeLeaf = (leaf: LayoutEntry) => ({
    id: leaf.id,
    type: leaf.state?.type ?? leaf.type ?? 'empty',
    file: leaf.state?.state?.file || undefined,
  })
  const compareMain = (actual: ReturnType<typeof read>) => {
    const expected = layoutLeaves(saved.main as LayoutEntry).map(describeLeaf)
    const current = layoutLeaves(actual.main as LayoutEntry).map(describeLeaf)
    const removed = expected.filter(
      ({ file }) => file && host.app.vault?.getFileByPath?.(file) === null
    )
    const remaining = expected.filter((leaf) => !removed.includes(leaf))
    // A deleted note can disappear or leave an empty tab in its original slot.
    const visible = current.filter(
      (leaf, index) =>
        leaf.type !== 'empty' ||
        !removed.some((old) => old.id === leaf.id || expected[index] === old)
    )
    const active = (entries: typeof expected, id: string | null) =>
      entries.findIndex((leaf) => leaf.id === id)
    const expectedActive = active(remaining, saved.mainLeaf)
    const activeDiffers = expectedActive >= 0 && active(visible, actual.mainLeaf) !== expectedActive
    const differences = Array.from({ length: Math.max(remaining.length, visible.length) }).flatMap(
      (_, index) => {
        const before = remaining[index]
        const after = visible[index]
        if (before?.type === after?.type && before?.file === after?.file) return []
        const label = (leaf: typeof before | undefined) => leaf && { id: leaf.id, type: leaf.type }
        return [
          {
            index,
            expected: label(before),
            actual: label(after),
            fileChanged: before?.file !== after?.file,
          },
        ]
      }
    )
    return {
      differs: activeDiffers || differences.length > 0,
      ...(differences.length ? { leaves: differences } : {}),
      ...(activeDiffers ? { active: { expected: saved.mainLeaf, actual: actual.mainLeaf } } : {}),
    }
  }

  const sheets = () =>
    pages().flatMap((doc: Document) =>
      Array.from(doc.querySelectorAll<HTMLElement>('.modal')).filter(
        (el) => el.isConnected && el.getClientRects().length
      )
    )
  const wait = () => new Promise((resolve) => win.setTimeout(resolve, 50))
  const failures: string[] = []
  try {
    await host.__e2eHost?.surfaces.hideMenus()
    for (const sheet of sheets())
      sheet.querySelector<HTMLElement>('.modal-close-button, .modal-header-button')?.click()
    for (let i = 0; sheets().length && i < 40; i++) await wait()
    if (sheets().length) failures.push('open sheets: ' + sheets().length)
  } catch (error) {
    failures.push('overlay cleanup: ' + String(error))
  }

  try {
    if (compareMain(read()).leaves) await ws.changeLayout({ ...ws.getLayout(), main: saved.main })
    // Only activate a genuine root tab. A drawer leaf can survive while the
    // mobile tab group that setActiveLeaf needs has already disappeared.
    const main = leaves().find(
      (leaf) => leaf.id === saved.mainLeaf && leaf.getRoot() === ws.rootSplit
    )
    if (
      main &&
      main.parent !== ws.rootSplit &&
      (ws.activeLeaf !== main ||
        (saved.activeDocument === 'main' && host.activeDocument !== win.document))
    )
      ws.setActiveLeaf(main, { focus: saved.activeDocument === 'main' })
  } catch (error) {
    failures.push('main workspace: ' + String(error))
  }

  for (const side of ['left', 'right'] as const) {
    try {
      if (!!splits[side].collapsed !== saved[side])
        await splits[side][saved[side] ? 'collapse' : 'expand']()
    } catch (error) {
      failures.push(side + ' drawer: ' + String(error))
    }
  }
  const matches = () => {
    const actual = read()
    return (
      actual.left === saved.left &&
      actual.right === saved.right &&
      (actual.focus === null || actual.focus === 'main' || actual.focus === saved.focus) &&
      (!saved.activeDocument ||
        actual.activeDocument === 'main' ||
        actual.activeDocument === saved.activeDocument) &&
      !compareMain(actual).differs
    )
  }
  try {
    const focus = docs()[saved.focus as keyof ReturnType<typeof docs>]
    if (focus && !focus.hasFocus()) focus.defaultView?.focus()
    for (let i = 0; !matches() && i < 40; i++) await wait()
    if (!matches()) {
      const actual = read()
      const { mainLeaf, focusedLeaf, left, right, focus, activeDocument } = actual
      failures.push(
        'workspace did not settle: ' +
          JSON.stringify({
            mainLeaf,
            focusedLeaf,
            left,
            right,
            focus,
            activeDocument,
            main: compareMain(actual),
          })
      )
    }
  } catch (error) {
    failures.push('document focus: ' + String(error))
  }
  if (failures.length) throw Error(failures.join('; '))
  return read()
}
