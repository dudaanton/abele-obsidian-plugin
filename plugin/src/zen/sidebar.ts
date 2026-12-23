import type { Workspace, WorkspaceLeaf } from 'obsidian'
import { workspacePane } from '@/helpers/workspacePane'
import { AI_SIDEBAR_VIEW_TYPE } from '@/constants/views'

export type Side = 'left' | 'right'

// Only panels. In particular, graph, repository and file tabs belong in the main area.
const defaults = new Map<string, Side>()
for (const type of ['file-explorer', 'search', 'bookmarks', 'starred']) defaults.set(type, 'left')
for (const type of [
  'backlink',
  'outgoing-link',
  'outline',
  'tag',
  'all-properties',
  'file-properties',
  AI_SIDEBAR_VIEW_TYPE,
  'abele-timeline-sidebar-view',
  'abele-todo-sidebar-view',
  'abele-finance-sidebar-view',
  'abele-accounts-sidebar-view',
  'abele-time-tracking-sidebar-view',
  'abele-node-sidebar',
  'abele-script-runs-view',
  'abele-debug-view',
  'abele-requests',
  'abele-github-notifications',
])
  defaults.set(type, 'right')

export const defaultSide = (type: string) => defaults.get(type)
export function sideOf(w: Workspace, leaf: WorkspaceLeaf): Side | undefined {
  const root = leaf.getRoot()
  return root === w.leftSplit ? 'left' : root === w.rightSplit ? 'right' : undefined
}

// Chat panels share the service's active session (including its draft and stream).
// Open the replacement first. Never close the original on a failed or superseded open.
export async function movePanel(
  w: Workspace,
  source: WorkspaceLeaf,
  alive: () => boolean,
  side?: Side,
  background = false
) {
  const state = source.getViewState()
  const original = source.getRoot()
  const target =
    side === 'left'
      ? w.getLeftLeaf(false)
      : side === 'right'
        ? w.getRightLeaf(false)
        : workspacePane(w, 'tab')
  if (!target || target === source) return
  try {
    await target.setViewState(background ? { ...state, active: false } : state)
    if (
      !alive() ||
      source.getRoot() !== original ||
      source.getViewState().type !== state.type ||
      target.getViewState().type !== state.type ||
      sideOf(w, target) !== side
    ) {
      if (target.getViewState().type === state.type) target.detach()
      return
    }
    source.detach()
    return target
  } catch (error) {
    console.error('[Abele zen] Could not move sidebar view', error)
    if (target.getViewState().type === 'empty') target.detach()
  }
}

// Live chat panels share a session. A saved layout may identify a particular chat.
function chatIdentity(state?: Record<string, unknown>) {
  return state?.chatId ?? state?.sessionId ?? state?.activeTabId ?? state?.file
}

export async function repairSidebars(w: Workspace, alive: () => boolean, legacy: boolean) {
  const existing = new Set<string>()
  const chats = new Set<unknown>()
  const types = new Set<string>()
  const tabs: WorkspaceLeaf[] = []
  w.iterateAllLeaves((leaf) => {
    const { type, state } = leaf.getViewState()
    if (!defaultSide(type)) return
    if (sideOf(w, leaf)) {
      existing.add(type)
      if (type === AI_SIDEBAR_VIEW_TYPE) chats.add(chatIdentity(state))
    } else if (leaf.getRoot() === w.rootSplit) {
      types.add(type)
      tabs.push(leaf)
    }
  })
  // Another device may already have saved settings without the old window flags.
  if (!legacy && types.size < 2) return
  for (const tab of tabs) {
    if (!alive()) return
    const { type, state, pinned, group } = tab.getViewState()
    const side = defaultSide(type)
    if (!side || tab.getRoot() !== w.rootSplit) continue
    if (existing.has(type)) {
      if (!pinned && !group && (type !== AI_SIDEBAR_VIEW_TYPE || chats.has(chatIdentity(state))))
        tab.detach()
    } else if (await movePanel(w, tab, alive, side, true)) {
      existing.add(type)
      if (type === AI_SIDEBAR_VIEW_TYPE) chats.add(chatIdentity(state))
    }
  }
}
