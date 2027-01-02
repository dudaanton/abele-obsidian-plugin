<template>
  <!-- Every chat as a tree: Obsidian's search on top with its glyphs beside it, as its search
       pane has them — closed chats too, a new folder — then chats, folders and what was opened
       from them. Pressing a chat opens it and closes the tree. -->
  <div
    class="abele-chat-tree"
    :class="{ 'abele-chat-tree_persistent': persistent }"
    @keydown.esc.stop="escape"
    @keydown="navigate"
  >
    <div class="abele-chat-tree__head search-row">
      <Search
        v-model="query"
        class="abele-chat-tree__field"
        :label="t('chatTree.find')"
        :placeholder="t('chatTree.findHint')"
        :autofocus="!phone && !persistent"
      />
      <Icon
        icon="archive"
        :active="withClosed"
        :label="withClosed ? t('chatTree.searchingClosed') : t('chatTree.searchClosed')"
        @click="withClosed = !withClosed"
      />
      <Icon icon="folder-plus" :label="t('chatTree.newFolder')" @click="newFolder('')" />
    </div>
    <EmptyState v-if="refreshFailed" variant="error" :text="t('chatTree.paneLoadFailed')">
      <template #action>
        <Button :text="t('chat.retry')" @click="refresh" />
      </template>
    </EmptyState>
    <div
      ref="list"
      class="abele-chat-tree__list"
      :class="{ 'is-being-dragged-over': dropTop }"
      role="tree"
      :aria-label="t('chatTree.chats')"
      @focusin="focusRowKeys"
      @focusout="blurRowKeys"
      @dragover="canDrop('') && ($event.preventDefault(), (dropTop = true))"
      @dragleave.self="dropTop = false"
      @drop.prevent="dropAtTop"
    >
      <ChatTreeRows
        :entries="entries"
        folder=""
        :query="query"
        :with-closed="withClosed"
        :folded="folded"
        :draft="draft"
        @new-folder="newFolder"
        @draft-name="draft && (draft.name = $event)"
        @commit-folder="commitFolder"
        @cancel-folder="draft = null"
        @flip="flip"
        @chose="persistent ? emit('chose') : emit('close')"
      />
      <EmptyState
        v-if="persistent && !query.trim() && !entries.length && !draft && !refreshFailed"
        :text="t('chatTree.paneEmpty')"
      >
        <template #action>
          <Button :text="t('chatTree.newChat')" @click="newChat" />
        </template>
      </EmptyState>
      <EmptyState v-if="nothing" variant="no-matches" :text="t('chatTree.noMatches')">
        <template v-if="!withClosed" #action>
          <Button :text="t('chatTree.searchClosed')" @click="withClosed = true" />
        </template>
      </EmptyState>
    </div>
  </div>
</template>

<script setup lang="ts">
import { t } from '@/i18n'
import { followViewWindow } from '@/helpers/viewDocument'
import { computed, nextTick, provide, ref, watch } from 'vue'
import { Platform, Scope } from 'obsidian'
import { GlobalStore } from '@/stores/GlobalStore'
import Icon from '../obsidian/Icon.vue'
import Search from '../obsidian/Search.vue'
import Button from '../obsidian/Button.vue'
import EmptyState from '../obsidian/EmptyState.vue'
import ChatTreeRows from './ChatTreeRows.vue'
import { chatsOf, folderPathOf, useChatTreeSource, type ChatTreeEntry } from '@/chats/chatTree'
import {
  dragged,
  draggedFolder,
  canDrop,
  dropInto,
  foldsOf,
  matches,
  revealCurrentChat,
  revealSelection,
  CHAT_TREE_FOLDS,
  CHAT_TREE_PERSISTENT,
} from './chatTreeView'

const emit = defineEmits<{ close: []; chose: [] }>()
const props = defineProps<{ keyScope?: Scope; persistent?: boolean }>()
// On a phone the keyboard would cover half the chats before anyone asked to search.
const phone = Platform.isPhone

const treeSource = useChatTreeSource()
const source = computed(() => treeSource.value!)
const query = ref('')
const draft = ref<{ parent: string; name: string } | null>(null)
const withClosed = ref(false)
const folded = foldsOf(props.persistent)
provide(CHAT_TREE_FOLDS, folded)
provide(CHAT_TREE_PERSISTENT, !!props.persistent)
const refreshFailed = ref(false)
const refresh = async () => {
  try {
    await source.value.refresh?.(withClosed.value)
    refreshFailed.value = false
  } catch (error) {
    console.debug('[Abele] Could not refresh open chats', error)
    refreshFailed.value = true
  }
}
watch(withClosed, (archive) => {
  if (props.persistent && archive) void refresh()
})
const escape = () => {
  if (props.persistent && query.value) query.value = ''
  else emit('close')
}
const newChat = () => {
  source.value.newChat('')
  emit('chose')
}
const flip = (path: string) => (folded.has(path) ? folded.delete(path) : folded.add(path))
watch(
  () => source.value.renaming?.value,
  (target) => {
    if (!target) return
    query.value = ''
    if (target.kind === 'chat') {
      const chat = chatsOf(source.value.root.value).find((chat) => chat.id === target.id)
      if (
        !chat?.open ||
        folderPathOf(source.value.root.value, target.id).some((folder) => folder.hidden)
      )
        withClosed.value = true
      revealCurrentChat(source.value.root.value, target.id, folded, !!props.persistent)
    } else {
      const parts = target.id.split('/')
      parts.forEach((_, index) => folded.delete(parts.slice(0, index + 1).join('/')))
    }
  },
  { immediate: true }
)
const visibleEntries = (entries: ChatTreeEntry[]): ChatTreeEntry[] =>
  entries.flatMap((entry) =>
    entry.kind === 'folder'
      ? entry.hidden && !withClosed.value
        ? []
        : [{ ...entry, children: visibleEntries(entry.children) }]
      : [entry]
  )

const openEntries = (items: ChatTreeEntry[]): ChatTreeEntry[] =>
  items.flatMap((entry): ChatTreeEntry[] => {
    if (entry.kind === 'folder') {
      if (entry.hidden) return []
      const children = openEntries(entry.children)
      const editing = source.value.renaming?.value?.id === entry.path
      const creating =
        draft.value?.parent === entry.path || draft.value?.parent.startsWith(entry.path + '/')
      return children.length || editing || creating || dragged.value || draggedFolder.value
        ? [{ ...entry, children }]
        : []
    }
    const children = openEntries(entry.children ?? []).filter((child) => child.kind === 'chat')
    return entry.open || children.length ? [{ ...entry, children }] : []
  })
const entries = computed(() => {
  const root = source.value.root.value
  return props.persistent && !withClosed.value ? openEntries(root) : root
})

const nothing = computed(
  () =>
    !!query.value.trim() &&
    !chatsOf(visibleEntries(entries.value)).some(
      (c) => (c.open || withClosed.value) && matches(c.title, query.value)
    )
)

const list = ref<HTMLElement>()
watch(entries, async () => {
  if (!props.persistent) return
  const root = list.value
  const focused = root?.ownerDocument.activeElement as HTMLElement | null | undefined
  if (!root || !focused || !root.contains(focused)) return
  await nextTick()
  if (root.contains(focused) && root.ownerDocument.activeElement === root.ownerDocument.body)
    focused.focus({ preventScroll: true })
})
const renameKey = (event: KeyboardEvent) => {
  if (event.key !== 'F2' || event.isComposing) return
  const target = event.target as HTMLElement
  if (!target?.closest || target.closest('[contenteditable], input, textarea')) return
  const row = target.closest('.tree-item-self')?.parentElement
  if (!row || !list.value?.contains(row)) return
  const id = row.dataset.chat
  const folder = row.dataset.path
  if (id) {
    if (chatsOf(source.value.root.value).find((chat) => chat.id === id)?.nested === 'helper') return
    source.value.rename(id)
  } else if (folder) source.value.renameFolder(folder)
  else return
  event.preventDefault()
  event.stopImmediatePropagation()
  return true
}
// The host handles hotkeys on window capture before our DOM listeners. A sheet
// must claim F2 in its native scope so it cannot rename the underlying note.
let rowKeyScope: Scope | undefined
const releaseRowKeys = () => {
  if (rowKeyScope) GlobalStore.getInstance().app.keymap.popScope(rowKeyScope)
  rowKeyScope = undefined
}
const focusRowKeys = (event: FocusEvent) => {
  if (!props.keyScope || !(event.target as HTMLElement).closest('.tree-item-self')) return
  // A host menu or workspace focus change can replace the active sheet scope.
  // Use a child scope owned by row focus, leaving the sheet's own lifetime alone.
  if (!rowKeyScope) {
    rowKeyScope = new Scope(props.keyScope)
    rowKeyScope.register(null, null, (key) => {
      const target = key.target as HTMLElement
      if (
        key.key !== 'Escape' ||
        key.isComposing ||
        !target?.matches?.('[contenteditable]') ||
        !list.value?.contains(target) ||
        !source.value.renaming?.value
      )
        return
      // Claim Escape before the sheet can close and blur the editor. The host
      // stops propagation, so the editor's own window listener still cancels
      // synchronously before a pending blur commit can run.
      key.preventDefault()
      return false
    })
  }
  GlobalStore.getInstance().app.keymap.pushScope(rowKeyScope)
}
const blurRowKeys = (event: FocusEvent) => {
  const next = event.relatedTarget as HTMLElement | null
  if (next?.closest?.('.tree-item-self') && list.value?.contains(next)) return
  releaseRowKeys()
}
watch(
  () => props.keyScope,
  (scope, _, onCleanup) => {
    if (!scope) return
    // A catch-all can decline a key and continue to the parent scope. A keyed
    // binding returning undefined would stop lookup even outside the tree.
    const handler = scope.register(null, null, (event, context) =>
      !context.modifiers && renameKey(event) ? false : undefined
    )
    onCleanup(() => {
      releaseRowKeys()
      scope.unregister(handler)
    })
  },
  { immediate: true }
)
watch(
  list,
  (element, _, cleanup) => {
    if (!element) return
    cleanup(
      followViewWindow(element, (win) => {
        win.addEventListener('keydown', renameKey, true)
        return () => win.removeEventListener('keydown', renameKey, true)
      })
    )
  },
  { flush: 'sync' }
)
let lastPaneReveal: string | number | undefined
watch(
  () => [entries.value, source.value.activeId.value, source.value.selectionVersion?.value] as const,
  async ([, id]) => {
    if (!id) return
    const token = source.value.selectionVersion?.value ?? id
    if (props.persistent && token !== lastPaneReveal) {
      for (const key of folded) if (key.startsWith('pane-reveal:')) folded.delete(key)
      lastPaneReveal = token
    }
    if (!revealSelection(source.value, folded, entries.value, !!props.persistent)) return
    await nextTick()
    const row = [...(list.value?.querySelectorAll<HTMLElement>('[data-chat]') ?? [])].find(
      (element) => element.dataset.chat === id
    )
    row
      ?.querySelector<HTMLElement>(':scope > .tree-item-self')
      ?.scrollIntoView?.({ block: 'nearest' })
  },
  { immediate: true }
)
/** Down from the field steps onto the first row, as the history's list does. */
const navigate = (e: KeyboardEvent) => {
  if ((e.target as HTMLElement).matches('[contenteditable]')) return
  if (
    (e.target as HTMLElement).matches('input, textarea') &&
    !['ArrowDown', 'ArrowUp'].includes(e.key)
  )
    return
  const target = e.target as HTMLElement
  if (props.persistent && target.matches('.tree-item-self')) {
    if (e.key === ' ') {
      e.preventDefault()
      target.click()
      return
    }
    if (e.key === 'F10' && e.shiftKey) {
      e.preventDefault()
      const rect = target.getBoundingClientRect()
      const Mouse = target.ownerDocument.defaultView?.MouseEvent ?? MouseEvent
      target.dispatchEvent(
        new Mouse('contextmenu', {
          bubbles: true,
          clientX: rect.left,
          clientY: rect.bottom,
        })
      )
      return
    }
  }
  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
    const row = (e.target as HTMLElement).closest<HTMLElement>('.tree-item-self')
    if (!row) return
    const expanded = row.getAttribute('aria-expanded')
    if (
      (e.key === 'ArrowRight' && expanded === 'false') ||
      (e.key === 'ArrowLeft' && expanded === 'true')
    ) {
      row.querySelector<HTMLElement>('.collapse-icon')?.click()
    } else if (e.key === 'ArrowRight' && expanded === 'true') {
      row.parentElement?.querySelector<HTMLElement>('.tree-item-children .tree-item-self')?.focus()
    } else if (e.key === 'ArrowLeft') {
      row.parentElement?.parentElement
        ?.closest('.tree-item')
        ?.querySelector<HTMLElement>(':scope > .tree-item-self')
        ?.focus()
    }
    e.preventDefault()
    return
  }
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
  const rows = [...(list.value?.querySelectorAll<HTMLElement>('.tree-item-self[tabindex]') ?? [])]
  if (!rows.length) return
  const index = rows.indexOf(e.target as HTMLElement)
  const next =
    e.key === 'Home'
      ? 0
      : e.key === 'End'
        ? rows.length - 1
        : Math.max(0, Math.min(rows.length - 1, index + (e.key === 'ArrowUp' ? -1 : 1)))
  e.preventDefault()
  rows[next]?.focus()
}

const commitFolder = () => {
  const name = draft.value?.name.trim()
  if (name && draft.value) source.value.newFolder(draft.value.parent, name)
  draft.value = null
}
const newFolder = async (parent: string) => {
  draft.value = { parent, name: '' }
  for (const path of [...folded])
    if (parent === path || parent.startsWith(`${path}/`)) folded.delete(path)
  await nextTick()
  list.value?.querySelector<HTMLElement>('.abele-chat-tree__draft [contenteditable]')?.focus()
}

const dropTop = ref(false)
watch(
  [dragged, draggedFolder],
  () => {
    dropTop.value = false
  },
  { flush: 'sync' }
)
const dropAtTop = () => {
  dropTop.value = false
  dropInto(source.value, '')
}
</script>

<style lang="scss">
// The name of a new folder, typed in its row: empty, it shows what goes there.
.abele-chat-tree__draft [contenteditable] {
  flex: 1 1 auto;
  min-width: 0;
  outline: none;

  &:empty::before {
    content: attr(data-placeholder);
    color: var(--text-faint);
  }
}

.abele-chat-tree {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: var(--size-4-2);
  min-height: 0;
}
.abele-chat-tree__head {
  display: flex;
  align-items: center;
  gap: var(--size-4-1);
}
.abele-chat-tree__field {
  flex: 1 1 auto;
}
.abele-chat-tree__list {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding: var(--size-4-1);
  margin: calc(-1 * var(--size-4-1));
  scroll-padding-block: var(--size-4-1);
  border-radius: var(--radius-s);
}
// The codes at a row's end: a folder's shield and count, a chat's time and dot, in columns.
.abele-chat-tree__codes {
  display: inline-flex;
  align-items: center;
  gap: var(--size-4-2);
  color: var(--text-faint);
  font-size: var(--font-ui-smaller);
  font-variant-numeric: tabular-nums;

  .abele-obsidian-icon {
    padding: 0;
  }
}
.abele-chat-tree__time {
  min-width: 5ch;
  text-align: end;
}
// The dot keeps its place in every row, empty when nothing is up, so the times line up.
.abele-chat-tree__dot {
  width: var(--size-4-2);
  height: var(--size-4-2);
  border-radius: 50%;

  &_waiting {
    background-color: var(--color-orange);
  }
  &_working {
    background-color: var(--interactive-accent);
  }
  &_failed {
    background-color: var(--color-red);
  }
}
// A closed chat reads faint; it opens again by the same press.
.abele-chat-tree__chat_closed > .tree-item-self .abele-tree-item__text {
  color: var(--text-faint);
}
.abele-chat-tree__closed > .tree-item-self {
  color: var(--text-muted);
}
.abele-chat-tree__folder_hidden > .tree-item-self {
  color: var(--text-faint);
}
// Where a dragged chat would go, as the file explorer marks a folder under it.
.abele-chat-tree .is-being-dragged-over > .tree-item-self,
.abele-chat-tree__list.is-being-dragged-over {
  background-color: var(--background-modifier-hover);
}
</style>
