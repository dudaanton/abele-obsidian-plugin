import { t } from '@/i18n'
import { reactive, ref, watch, effectScope, type InjectionKey } from 'vue'
import { GlobalStore } from '@/stores/GlobalStore'
import type { ChatTreeEntry, ChatTreeKind, ChatTreeSource, ChatTreeState } from '@/chats/chatTree'

const folds = new WeakMap<object, Map<string, Set<string>>>()
export const CHAT_TREE_FOLDS: InjectionKey<Set<string>> = Symbol('chat-tree-folds')
export const CHAT_TREE_PERSISTENT: InjectionKey<boolean> = Symbol('persistent-chat-tree')
const FOLDS_KEY = 'abele-chat-tree-folds'
export const foldsOf = (persistent = false): Set<string> => {
  const app = GlobalStore.getInstance().app
  const key = persistent ? 'abele-open-chats-folds' : FOLDS_KEY
  let byKey = folds.get(app)
  if (!byKey) {
    byKey = new Map()
    folds.set(app, byKey)
  }
  let folded = byKey.get(key)
  if (!folded) {
    const stored: unknown = app.loadLocalStorage(key)
    folded = reactive(
      new Set<string>(
        Array.isArray(stored) ? stored.filter((key): key is string => typeof key === 'string') : []
      )
    )
    const state = folded
    // Persist each mutation synchronously; component teardown must not lose a last collapse.
    effectScope(true).run(() =>
      watch(
        () => [...state],
        (value) =>
          app.saveLocalStorage(
            key,
            value.filter((fold) => !fold.startsWith('pane-reveal:'))
          ),
        { flush: 'sync' }
      )
    )
    byKey.set(key, folded)
  }
  return folded
}

const revealed = new WeakMap<Set<string>, WeakMap<ChatTreeSource, string | number>>()
/** Consume a selection only once, allowing the tree to arrive after the selected chat. */
export function revealSelection(
  source: ChatTreeSource,
  folded: Set<string>,
  entries = source.root.value,
  persistent = false
): boolean {
  const token = source.selectionVersion?.value ?? source.activeId.value ?? ''
  let selections = revealed.get(folded)
  if (!selections) {
    selections = new WeakMap()
    revealed.set(folded, selections)
  }
  if (token === 0 || selections.get(source) === token || !source.activeId.value) return false
  if (!revealCurrentChat(entries, source.activeId.value, folded, persistent)) return false
  selections.set(source, token)
  return true
}

/** Reveal the current path without changing unrelated groups. */
export function revealCurrentChat(
  entries: ChatTreeEntry[],
  id: string,
  folded: Set<string>,
  persistent = false
): boolean {
  const visit = (items: ChatTreeEntry[], folder: string, nested: boolean): boolean => {
    for (const entry of items) {
      const current = entry.kind === 'chat' && entry.id === id
      const contains =
        !current &&
        visit(
          entry.children ?? [],
          entry.kind === 'folder' ? entry.path : folder,
          entry.kind === 'chat'
        )
      if (current || contains) {
        if (contains) {
          if (persistent && entry.kind === 'chat')
            folded.add('pane-reveal:' + (entry.foldId ?? entry.id))
          else
            folded.delete(entry.kind === 'folder' ? entry.path : `chat:${entry.foldId ?? entry.id}`)
        }
        if (entry.kind === 'chat' && !entry.open && !nested) folded.add(`${folder}#closed`)
        return true
      }
    }
    return false
  }
  return visit(entries, '', false)
}

/** The chat being dragged onto a folder, by id. */
export const dragged = ref<string | null>(null)
export const draggedFolder = ref<string | null>(null)
export const canDrop = (parent: string) => {
  const path = draggedFolder.value
  if (path === null) return !!dragged.value
  return (
    parent !== path &&
    !parent.startsWith(`${path}/`) &&
    parent !== path.split('/').slice(0, -1).join('/')
  )
}
export const dropInto = (source: ChatTreeSource, parent: string) => {
  if (canDrop(parent)) {
    if (draggedFolder.value !== null) source.moveFolder?.(draggedFolder.value, parent)
    else if (dragged.value) source.move(dragged.value, parent)
  }
  dragged.value = null
  draggedFolder.value = null
}

/** Every word of the query is in the title. */
export const matches = (title: string, query: string) => {
  const t = title.toLowerCase()
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => t.includes(w))
}

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/** A nested chat's glyph, by what it is to the chat it was opened from. */
export const KIND_ICON: Record<ChatTreeKind, string | undefined> = {
  chat: undefined,
  discussion: 'messages-square',
  helper: 'bot',
  node: 'server',
}
export const KIND_WORDS: Record<ChatTreeKind, string> = {
  get chat() {
    return t('chatTree.chat')
  },
  get discussion() {
    return t('chatTree.discussion')
  },
  get helper() {
    return t('chatTree.helper')
  },
  get node() {
    return t('chatTree.node')
  },
}

export const STATE_WORDS: Record<ChatTreeState, string> = {
  get waiting() {
    return t('chatTree.waiting')
  },
  get working() {
    return t('chatTree.working')
  },
  get failed() {
    return t('chatTree.failed')
  },
}
