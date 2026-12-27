import { afterEach, describe, expect, it, vi } from 'vitest'
import { Platform } from 'obsidian'
import type { Plugin, WorkspaceLeaf } from 'obsidian'
import { registerZen } from '@/zen/registerZen'

const config = vi.hoisted(() => ({
  zen: { width: 700, windows: {} as Record<string, boolean> },
  saveSettings: vi.fn(),
}))
vi.mock('@/services/AbeleConfig', () => ({ AbeleConfig: { getInstance: () => config } }))

const local = new Map<string, unknown>()
let dispose: (() => void)[] = []
afterEach(() => {
  dispose.reverse().forEach((run) => run())
  dispose = []
  local.clear()
  Object.assign(Platform, { isPhone: false })
  document.body.replaceChildren()
  config.zen = { width: 700, windows: {} }
})

function fixture(setup?: (make: any, workspace: any) => void) {
  const events: Record<string, (...args: any[]) => void> = {}
  let command: () => Promise<void>
  const root = {}
  const leaves: any[] = []
  const makeLeaf = (type = 'markdown', doc = document, parent = root) => {
    const containerEl = doc.createElement('div')
    doc.body.append(containerEl)
    const view = {
      containerEl,
      getViewType: () => type,
      onPaneMenu: vi.fn(),
      addAction: vi.fn(() => containerEl.appendChild(doc.createElement('button'))),
    }
    const leaf: any = {
      view,
      getContainer: () => ({ id: 'sample-window' }),
      getRoot: () => parent,
      getViewState: () => ({ type, state: { sample: true } }),
      setViewState: vi.fn(async (value: { type: string }) => {
        type = value.type
      }),
      detach: vi.fn(() => {
        leaves.splice(leaves.indexOf(leaf), 1)
      }),
    }
    leaves.push(leaf)
    return leaf
  }
  const workspace: any = {
    activeLeaf: makeLeaf(),
    rootSplit: root,
    getLeftLeaf: () => makeLeaf('chat', document, workspace.leftSplit),
    getRightLeaf: () => makeLeaf('chat', document, workspace.rightSplit),
    revealLeaf: vi.fn(),
    leftSplit: {},
    rightSplit: {},
    on: (name: string, run: (...args: any[]) => void) => {
      events[name] = run
    },
    onLayoutReady: (run: () => void) => run(),
    iterateAllLeaves: (run: (leaf: WorkspaceLeaf) => void) => leaves.forEach(run),
    getLeaf: () => makeLeaf('chat'),
    setActiveLeaf: (leaf: WorkspaceLeaf) => {
      workspace.activeLeaf = leaf
    },
  }
  const plugin = {
    app: {
      workspace,
      loadLocalStorage: (key: string) => local.get(key),
      saveLocalStorage: (key: string, value: unknown) => local.set(key, value),
    },
    register: (run: () => void) => dispose.push(run),
    registerEvent: vi.fn(),
    addCommand: (value: any) => {
      command = value.callback
    },
  } as unknown as Plugin
  setup?.(makeLeaf, workspace)
  registerZen(plugin)
  return { leaves, workspace, events, makeLeaf, toggle: () => command!() }
}

describe('window zen controller', () => {
  it('moves the overlay and exit action on tab changes and restores after re-registration', async () => {
    const { workspace, events, makeLeaf, toggle } = fixture()
    const first = workspace.activeLeaf
    await toggle()
    expect(document.body.classList).toContain('abele-zen')
    expect(config.zen.windows.main).toBe(true)
    const canvas = makeLeaf('canvas')
    events['active-leaf-change'](canvas)
    expect(first.view.containerEl.querySelector('button')).toBeNull()
    expect(document.body.classList).toContain('abele-zen-wide')
    expect(canvas.view.containerEl.querySelector('.abele-zen')).not.toBeNull()
    dispose.reverse().forEach((run) => run())
    dispose = []
    fixture()
    expect(document.body.classList).toContain('abele-zen')
  })

  it('keeps the pop-out independent', async () => {
    const { workspace, events, makeLeaf, toggle } = fixture()
    await toggle()
    const frame = document.createElement('iframe')
    document.body.append(frame)
    const doc = frame.contentDocument!
    const popup = makeLeaf('canvas', doc)
    events['active-leaf-change'](popup)
    expect(doc.body.classList).not.toContain('abele-zen')
    expect(document.body.classList).toContain('abele-zen')
    workspace.activeLeaf = popup
    await toggle()
    expect(doc.body.classList).toContain('abele-zen')
    expect(config.zen.windows['sample-window']).toBe(true)
    await toggle()
    expect(doc.body.classList).not.toContain('abele-zen')
    expect(document.body.classList).toContain('abele-zen')
    frame.remove()
  })

  it('moves a sidebar view into a main tab before entering', async () => {
    const { workspace, toggle } = fixture()
    const sidebar = workspace.activeLeaf
    sidebar.getRoot = () => workspace.rightSplit
    await toggle()
    expect(workspace.activeLeaf.setViewState).toHaveBeenCalledWith(sidebar.getViewState())
    expect(sidebar.detach).toHaveBeenCalledOnce()
    expect(document.body.classList).toContain('abele-zen')
  })

  it('activates the relocated phone panel without requesting text focus', async () => {
    const mobile = Platform.isMobile
    Platform.isMobile = true
    try {
      const { workspace, toggle } = fixture()
      workspace.rightSplit.collapse = vi.fn()
      const sidebar = workspace.activeLeaf
      sidebar.getRoot = () => workspace.rightSplit
      const activate = vi.spyOn(workspace, 'setActiveLeaf')
      await toggle()
      expect(workspace.activeLeaf.setViewState).toHaveBeenCalledWith(
        expect.objectContaining({ active: false })
      )
      expect(activate).toHaveBeenCalledWith(workspace.activeLeaf, { focus: false })
    } finally {
      Platform.isMobile = mobile
    }
  })

  it('keeps the original zen tab when sidebars activate and layout changes', async () => {
    const { workspace, events, makeLeaf, toggle } = fixture()
    const tab = workspace.activeLeaf
    await toggle()
    for (const root of [workspace.leftSplit, workspace.rightSplit]) {
      const sidebar = makeLeaf('search', document, root)
      workspace.activeLeaf = sidebar
      events['active-leaf-change'](sidebar)
      events['layout-change']()
      await Promise.resolve()
      await Promise.resolve()
      expect(sidebar.detach).not.toHaveBeenCalled()
      expect(document.body.classList).toContain(
        root === workspace.leftSplit ? 'abele-zen-left' : 'abele-zen-right'
      )
      expect(tab.view.containerEl.querySelector('.abele-zen')).not.toBeNull()
    }
  })

  it.each(['Escape', 'command', 'action', 'menu'])(
    'returns a separate-document panel to its original side via %s',
    async (exit) => {
      const { workspace, makeLeaf, toggle, leaves, events } = fixture()
      const frame = document.body.appendChild(document.createElement('iframe'))
      const source = makeLeaf('chat', frame.contentDocument!, workspace.leftSplit)
      workspace.activeLeaf = source
      await toggle()
      const tab = workspace.activeLeaf
      expect(config.zen.windows).toEqual({ main: true })
      expect(tab.view.addAction).toHaveBeenCalledOnce()
      events['layout-change']()
      if (exit === 'Escape') document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
      if (exit === 'command') await toggle()
      if (exit === 'action') await tab.view.addAction.mock.calls[0][2]()
      if (exit === 'menu') {
        let click!: () => Promise<void>
        const item = {
          setTitle: () => item,
          setIcon: () => item,
          onClick: (fn: typeof click) => {
            click = fn
          },
        }
        tab.view.onPaneMenu({ addItem: (fn: any) => fn(item) })
        await click()
      }
      await vi.waitFor(() => expect(tab.detach).toHaveBeenCalledOnce())
      expect(leaves.at(-1).getRoot()).toBe(workspace.leftSplit)
      expect(leaves.at(-1).setViewState).toHaveBeenCalledWith(tab.getViewState())
      expect(document.body.classList).not.toContain('abele-zen')
    }
  )

  it('restores a temporary tab without moving it and returns it on exit', async () => {
    const first = fixture()
    first.workspace.activeLeaf = first.makeLeaf('chat', document, first.workspace.leftSplit)
    await first.toggle()
    dispose.reverse().forEach((run) => run())
    dispose = []
    const second = fixture((make, w) => {
      w.activeLeaf = make('chat')
    })
    expect(second.workspace.activeLeaf.detach).not.toHaveBeenCalled()
    expect(second.workspace.activeLeaf.view.addAction).toHaveBeenCalledOnce()
    await second.toggle()
    expect(second.leaves.at(-1).getRoot()).toBe(second.workspace.leftSplit)
  })

  it('never restores zen onto a missing temporary tab', async () => {
    const first = fixture()
    first.workspace.activeLeaf = first.makeLeaf('chat', document, first.workspace.leftSplit)
    await first.toggle()
    dispose.reverse().forEach((run) => run())
    dispose = []
    fixture()
    expect(document.body.classList).not.toContain('abele-zen')
  })

  it('removes zen chrome when the temporary tab is closed', async () => {
    const { workspace, events, makeLeaf, toggle } = fixture()
    const note = workspace.activeLeaf
    workspace.activeLeaf = makeLeaf('chat', document, workspace.rightSplit)
    await toggle()
    workspace.activeLeaf.detach()
    workspace.activeLeaf = note
    events['layout-change']()
    expect(document.body.classList).not.toContain('abele-zen')
    expect(note.detach).not.toHaveBeenCalled()
  })

  it('forgets closed window ids and drops legacy flags without enabling zen', async () => {
    config.zen.windows = { main: true, old: true }
    const { workspace, makeLeaf, events, toggle } = fixture()
    expect(config.zen.windows).toEqual({})
    const frame = document.body.appendChild(document.createElement('iframe'))
    workspace.activeLeaf = makeLeaf('canvas', frame.contentDocument!)
    await toggle()
    events['window-close']({}, frame.contentWindow)
    expect(config.zen.windows).toEqual({})
  })

  it.each([2, 3])(
    'repairs %i distinct phone panels without a flag and keeps note focus and order',
    async (count) => {
      Object.assign(Platform, { isPhone: true })
      const remaining: any[] = []
      const { workspace, leaves } = fixture((make, w) => {
        remaining.push(w.activeLeaf)
        make('bookmarks')
        w.activeLeaf = make('markdown')
        remaining.push(w.activeLeaf)
        make('outline')
        remaining.push(make('canvas'))
        if (count === 3) make('tag')
        remaining.push(make('markdown'))
      })
      await vi.waitFor(() =>
        expect(leaves.filter((l) => l.getRoot() === workspace.rootSplit)).toEqual(remaining)
      )
      expect(workspace.activeLeaf).toBe(remaining[1])
      expect(
        remaining.every((l) => !l.detach.mock.calls.length && !l.setViewState.mock.calls.length)
      ).toBe(true)
      for (const leaf of leaves.filter((l) => l.getRoot() !== workspace.rootSplit)) {
        expect(leaf.getRoot()).toBe(
          leaf.view.getViewType() === 'bookmarks' ? workspace.leftSplit : workspace.rightSplit
        )
        expect(leaf.setViewState.mock.calls[0][0].active).toBe(false)
      }
      expect(leaves).toHaveLength(remaining.length + count)
    }
  )

  it('leaves one panel alone and records the phone check even without a repair', async () => {
    Object.assign(Platform, { isPhone: true })
    const first = fixture((make) => make('search'))
    await Promise.resolve()
    expect(first.leaves[1].view.getViewType()).toBe('search')
    expect(first.leaves[1].getRoot()).toBe(first.workspace.rootSplit)
    config.zen.windows = { drawer: true }
    const second = fixture((make) => {
      make('search')
      make('outline')
    })
    await vi.waitFor(() => expect(local.get('abele-zen-sidebars-repaired')).toBe(true))
    await Promise.resolve()
    expect(second.leaves.every((l) => l.getRoot() === second.workspace.rootSplit)).toBe(true)
  })

  it('counts panel types once and still repairs one when flagged', async () => {
    Object.assign(Platform, { isPhone: true })
    const first = fixture((make) => {
      make('search')
      make('search')
    })
    await Promise.resolve()
    expect(first.leaves.every((l) => l.getRoot() === first.workspace.rootSplit)).toBe(true)
    local.clear()
    config.zen.windows = { main: true }
    const second = fixture((make) => make('search'))
    await vi.waitFor(() => expect(second.leaves[1].getRoot()).toBe(second.workspace.leftSplit))
  })

  it('keeps pinned, grouped and different-chat duplicates only', async () => {
    Object.assign(Platform, { isPhone: true })
    const chat = 'abele-ai-sidebar-view'
    const { leaves, workspace } = fixture((make, w) => {
      const host = make('search', document, w.leftSplit)
      make('search').getViewState = () => ({ type: 'search', pinned: true })
      make('search').getViewState = () => ({ type: 'search', group: host })
      make('search')
      make(chat, document, w.rightSplit).getViewState = () => ({
        type: chat,
        state: { chatId: 'sample-a' },
      })
      for (const chatId of ['sample-a', 'sample-b'])
        make(chat).getViewState = () => ({ type: chat, state: { chatId } })
    })
    await vi.waitFor(() => expect(leaves).toHaveLength(6))
    const main = leaves.filter((l) => l.getRoot() === workspace.rootSplit)
    expect(main[1].getViewState().pinned).toBe(true)
    expect(main[2].getViewState().group).toBeTruthy()
    expect(main[3].getViewState().state.chatId).toBe('sample-b')
  })

  it('repairs misplaced phone panels once and closes stateful host duplicates', async () => {
    Object.assign(Platform, { isPhone: true })
    config.zen.windows = { drawer: true }
    const seed = (make: any, w: any) => {
      make('file-explorer')
      make('abele-ai-sidebar-view')
      make('search', document, w.leftSplit)
      make('search')
      make('search').getViewState = () => ({ type: 'search', state: {} })
      make('canvas')
    }
    const { leaves, workspace } = fixture(seed)
    await vi.waitFor(() =>
      expect(
        leaves.filter((l) => l.getRoot() === workspace.rootSplit).map((l) => l.view.getViewType())
      ).toEqual(['markdown', 'canvas'])
    )
    for (const [type, root] of [
      ['file-explorer', workspace.leftSplit],
      ['abele-ai-sidebar-view', workspace.rightSplit],
    ]) {
      expect(leaves.find((l) => l.setViewState.mock.calls[0]?.[0].type === type)?.getRoot()).toBe(
        root
      )
    }
    config.zen.windows = { drawer: true }
    const second = fixture(seed)
    await Promise.resolve()
    expect(second.leaves).toHaveLength(7)
    expect(second.leaves.every((l) => !l.detach.mock.calls.length)).toBe(true)
  })

  it('keeps zen for an overlay Escape, then leaves with the next Escape', async () => {
    const { toggle } = fixture()
    await toggle()
    const modal = document.createElement('div')
    modal.className = 'modal-container'
    document.body.append(modal)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    modal.remove()
    await Promise.resolve()
    expect(config.zen.windows.main).toBe(true)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await Promise.resolve()
    expect(config.zen.windows.main).toBe(false)
    expect(document.body.classList).not.toContain('abele-zen')
  })
})
