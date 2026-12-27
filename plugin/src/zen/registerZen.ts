import { Platform } from 'obsidian'
import { defaultSide, movePanel, repairSidebars, sideOf, type Side } from './sidebar'

import { onPluginLayoutReady } from '@/helpers/pluginLayoutReady'
import { t } from '@/i18n'
import type { ItemView, Menu, Plugin, View, WorkspaceLeaf } from 'obsidian'
import { defineComponent, h, reactive } from 'vue'
import { mountKit, type KitMount } from '@/components/obsidian/mount'
import ZenOverlay from '@/components/zen/ZenOverlay.vue'
import { AbeleConfig } from '@/services/AbeleConfig'
import { zenWide, zenWidth } from './zenLayout'
import { zenEscapeBlocked, zenSettings } from './zenSession'

const LOCAL = 'abele-zen-main'
const REPAIRED = 'abele-zen-sidebars-repaired'
const leafId = (leaf: WorkspaceLeaf) => (leaf as WorkspaceLeaf & { id?: string }).id

interface WindowZen {
  key: string
  origin?: Side
  type?: string
  busy?: boolean
  leaf?: WorkspaceLeaf
  view?: View
  mount?: KitMount
  action?: HTMLElement
  activeEl?: Element
  dispose(): void
  props: {
    width: number
    wide: boolean
    document: Document
    'onUpdate:width': (width: number) => void
  }
}

/** One controller per plugin, with an independent session in every Obsidian window. */
export function registerZen(plugin: Plugin): void {
  const workspace = plugin.app.workspace
  const config = AbeleConfig.getInstance()
  config.zen = zenSettings(config.zen)
  const legacy = Object.values(config.zen.windows).some(Boolean)
  config.zen.windows = {}
  const windows = new Map<Document, WindowZen>()
  const menus = new WeakSet<Menu>()
  const patched = new Map<View, View['onPaneMenu']>()
  let entering = false
  let alive = true
  const save = () => {
    void config.saveSettings()
  }
  const unmount = (state: WindowZen) => {
    state.props.document.body.classList.remove('abele-zen-left', 'abele-zen-right')
    state.mount?.unmount()
    state.mount = undefined
    state.action?.remove()
    state.action = undefined
    state.activeEl?.classList.remove('abele-zen-active')
    state.activeEl = undefined
  }
  const session = (leaf: WorkspaceLeaf): WindowZen => {
    const doc = leaf.view.containerEl.ownerDocument
    let state = windows.get(doc)
    if (state) return state
    // Workspace container ids are also serialized in Obsidian's saved layout.
    const container = leaf.getContainer() as ReturnType<WorkspaceLeaf['getContainer']> & {
      id?: string
    }
    const key = doc === document ? 'main' : (container.id ?? `window-${windows.size}`)
    state = {
      key,
      dispose: () => {},
      props: reactive({
        width: config.zen.width,
        wide: false,
        document: doc,
        'onUpdate:width': (width: number) => {
          config.zen.width = width
          for (const [otherDoc, other] of windows)
            other.props.width = zenWidth(width, otherDoc.defaultView!.innerWidth)
          save()
        },
      }),
    }
    windows.set(doc, state)
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !state!.mount) return
      const blocked = zenEscapeBlocked(doc)
      // Let the view and its own search/selection handlers consume Escape first.
      queueMicrotask(() => {
        if (blocked || event.defaultPrevented) return
        void leave(state!)
      })
    }
    doc.addEventListener('keydown', onKey, true)
    const resize = () => {
      state!.props.width = zenWidth(config.zen.width, doc.defaultView!.innerWidth)
    }
    doc.defaultView!.addEventListener('resize', resize)
    state.dispose = () => {
      doc.removeEventListener('keydown', onKey, true)
      doc.defaultView?.removeEventListener('resize', resize)
    }
    return state
  }
  const stop = (state: WindowZen) => {
    config.zen.windows[state.key] = false
    if (state.key === 'main') plugin.app.saveLocalStorage(LOCAL, null)
    unmount(state)
    state.leaf = undefined
    state.view = undefined
    state.origin = undefined
  }
  const leave = async (state: WindowZen) => {
    if (!state.mount || state.busy) return
    const source = state.leaf!
    const side = state.origin
    let returned: WorkspaceLeaf | undefined
    if (side && !sideOf(workspace, source) && source.getViewState().type === state.type) {
      state.busy = true
      try {
        returned = await movePanel(workspace, source, () => alive, side)
      } finally {
        state.busy = false
      }
      if (!alive) return
    }
    stop(state)
    if (returned) await workspace.revealLeaf(returned)
  }
  const show = (leaf: WorkspaceLeaf, origin?: Side) => {
    if (!alive || sideOf(workspace, leaf)) return
    const doc = leaf.view.containerEl.ownerDocument
    const state = session(leaf)
    if (state.busy || (state.leaf === leaf && state.view === leaf.view && state.mount)) return
    unmount(state)
    state.leaf = leaf
    state.view = leaf.view
    state.type = leaf.getViewState().type
    state.origin = origin
    config.zen.windows[state.key] = true
    if (doc === document)
      plugin.app.saveLocalStorage(LOCAL, { id: leafId(leaf), type: state.type, origin })
    state.props.wide = zenWide(leaf.view.getViewType())
    state.props.width = zenWidth(config.zen.width, doc.defaultView!.innerWidth)
    const host = doc.body.createDiv()
    leaf.view.containerEl.append(host)
    state.activeEl = leaf.view.containerEl.closest('.workspace-leaf') ?? undefined
    state.activeEl?.classList.add('abele-zen-active')
    state.mount = mountKit(
      host,
      defineComponent({ setup: () => () => h(ZenOverlay, state.props) }),
      null,
      { remove: true }
    )
    state.action = (leaf.view as ItemView).addAction?.('minimize-2', t('screens.zen.exit'), () =>
      leave(state)
    )
  }
  const toggle = async (leaf: WorkspaceLeaf | null) => {
    if (!leaf || entering) return
    const side = sideOf(workspace, leaf)
    const current = windows.get(side ? document : leaf.view.containerEl.ownerDocument)
    if (current?.mount) return leave(current)
    if (!side) return show(leaf, defaultSide(leaf.getViewState().type))
    entering = true
    try {
      const mobile = Platform.isMobile
      const tab = await movePanel(workspace, leaf, () => alive, undefined, mobile)
      if (!tab || !alive) return
      if (mobile)
        (side === 'left' ? workspace.leftSplit : workspace.rightSplit).collapse()
      workspace.setActiveLeaf(tab, { focus: !mobile })
      show(tab, side)
    } finally {
      entering = false
    }
  }
  const refresh = (leaf: WorkspaceLeaf | null) => {
    if (!leaf) return
    const side = sideOf(workspace, leaf)
    const state = windows.get(side ? document : leaf.view.containerEl.ownerDocument)
    if (!state?.mount || state.busy) return
    const classes = state.props.document.body.classList
    classes.toggle('abele-zen-left', side === 'left')
    classes.toggle('abele-zen-right', side === 'right')
    if (side) return
    if (
      state.origin &&
      state.leaf !== leaf &&
      (!leafId(leaf) || leafId(leaf) !== leafId(state.leaf!))
    )
      return
    show(leaf, state.type === leaf.getViewState().type ? state.origin : undefined)
  }
  const addMenu = (menu: Menu, leaf: WorkspaceLeaf) => {
    if (menus.has(menu)) return
    menus.add(menu)
    menu.addItem((item) =>
      item
        .setTitle(t('screens.zen.title'))
        .setIcon('maximize-2')
        .onClick(() => toggle(leaf))
    )
  }
  const scan = () => {
    const present = new Set<View>()
    workspace.iterateAllLeaves((leaf) => {
      const view = leaf.view
      present.add(view)
      if (patched.has(view)) return
      const original = view.onPaneMenu
      patched.set(view, original)
      view.onPaneMenu = function (menu, source) {
        original.call(this, menu, source)
        addMenu(menu, leaf)
      }
    })
    for (const [view, original] of patched) {
      if (present.has(view)) continue
      view.onPaneMenu = original
      patched.delete(view)
    }
  }
  plugin.addCommand({
    id: 'toggle-zen-mode',
    name: t('commands.toggle-zen-mode'),
    callback: () => toggle(workspace.activeLeaf),
  })
  plugin.registerEvent(
    workspace.on('file-menu', (menu, _file, source, leaf) => {
      if (leaf && (source === 'more-options' || source === 'tab-header')) addMenu(menu, leaf)
    })
  )
  plugin.registerEvent(
    workspace.on('active-leaf-change', (leaf) => {
      scan()
      refresh(leaf)
    })
  )
  plugin.registerEvent(
    workspace.on('layout-change', () => {
      scan()
      refresh(workspace.activeLeaf)
      for (const state of windows.values()) {
        if (!state.mount || state.busy || patched.has(state.view!)) continue
        // changeLayout can replace every leaf while retaining their layout ids.
        const id = leafId(state.leaf!)
        let replacement: WorkspaceLeaf | undefined
        if (id)
          workspace.iterateAllLeaves((leaf) => {
            if (
              leafId(leaf) === id &&
              !sideOf(workspace, leaf) &&
              leaf.view.containerEl.ownerDocument === state.props.document
            )
              replacement = leaf
          })
        if (replacement) refresh(replacement)
        else stop(state)
      }
    })
  )
  plugin.registerEvent(
    workspace.on('window-close', (_container, win) => {
      const state = windows.get(win.document)
      if (state) {
        unmount(state)
        delete config.zen.windows[state.key]
        state.dispose()
      }
      windows.delete(win.document)
    })
  )
  onPluginLayoutReady(plugin, () => {
    scan()
    if (Platform.isPhone && !plugin.app.loadLocalStorage(REPAIRED)) {
      void repairSidebars(workspace, () => alive, legacy)
        .then(() => {
          if (alive) plugin.app.saveLocalStorage(REPAIRED, true)
        })
        .catch((error: unknown) => console.error('[Abele zen] Could not repair sidebars', error))
    }
    const saved = plugin.app.loadLocalStorage(LOCAL) as {
      id?: string
      type: string
      origin?: Side
    } | null
    if (!saved) return
    let tab: WorkspaceLeaf | undefined
    workspace.iterateAllLeaves((leaf) => {
      if (
        leaf.getRoot() === workspace.rootSplit &&
        leaf.view.containerEl.ownerDocument === document &&
        (leaf === workspace.activeLeaf || leaf.view.containerEl.closest('.mod-active')) &&
        (!saved.origin ||
          ((!saved.id || leafId(leaf) === saved.id) && leaf.getViewState().type === saved.type))
      )
        tab = leaf
    })
    if (tab && typeof (tab.view as ItemView).addAction === 'function') {
      show(tab, saved.origin ?? defaultSide(tab.getViewState().type))
    } else plugin.app.saveLocalStorage(LOCAL, null)
  })
  plugin.register(() => {
    alive = false
    for (const state of windows.values()) {
      unmount(state)
      delete config.zen.windows[state.key]
      state.dispose()
    }
    for (const [view, original] of patched) view.onPaneMenu = original
    windows.clear()
    patched.clear()
  })
}
