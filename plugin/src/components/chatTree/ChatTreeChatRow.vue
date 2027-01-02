<template>
  <!-- A chat in the tree: its name opens it, its arrow folds what was opened from it. A closed
       chat reads faint and opens again by the same press. -->
  <TreeItem
    class="abele-chat-tree__chat"
    :class="{
      'abele-chat-tree__chat_closed': !chat.open,
      'abele-chat-tree__chat_unread': activity?.unread,
    }"
    :text="chat.title"
    :tooltip="activity ? label : undefined"
    :renaming="renaming"
    :icon="chat.nested ? KIND_ICON[chat.nested] : undefined"
    :label="label"
    :active="chat.id === source.activeId.value"
    :collapsible="!!kids.length"
    :collapsed="folded"
    fold-apart
    :draggable="!renaming && !phone && (!chat.nested || chat.nested === 'node')"
    :data-chat="chat.id"
    @click="choose"
    @rename="source.rename(chat.id, $event)"
    @rename-cancel="source.cancelRename?.()"
    @keydown.f2.prevent.stop="source.rename(chat.id)"
    @toggle="folded = !folded"
    @contextmenu.prevent.stop="menu"
    @dragstart.stop="dragged = chat.id"
    @dragend="dragged = null"
  >
    <template v-if="titleEnd" #title>
      <span class="abele-chat-tree__basename">{{ chat.title.slice(0, -titleEnd.length) }}</span>
      <span>{{ titleEnd }}</span>
    </template>
    <template v-if="activity" #secondary>
      <ChatActivityLine :activity="activity" />
    </template>
    <template #end>
      <FileTriggerIndicator :chat="triggerChat" />
      <!-- Under the pointer the close glyph takes the place of these, as in any row of ours. -->
      <span class="abele-chat-tree__codes" :class="{ 'abele-tree-item__under-actions': chat.open }">
        <ChatActivityTime v-if="activity" :at="activity.at" />
        <time v-else-if="chat.at" class="abele-chat-tree__time">{{ timeOf(chat.at) }}</time>
        <span
          ref="dot"
          class="abele-chat-tree__dot"
          :class="state && `abele-chat-tree__dot_${state}`"
          :role="state ? 'img' : undefined"
          :aria-label="state ? stateWords : undefined"
        />
      </span>
    </template>
    <!-- On a phone the row keeps one action, its menu: closing is in it, and the room a close
         glyph took went to the chat's name. -->
    <template v-if="chat.open || phone" #actions>
      <Icon
        v-if="chat.open && !phone"
        icon="x"
        size="xs"
        :tooltip="t('chatTree.close')"
        @click.stop="source.close(chat.id)"
      />
      <Icon
        v-if="phone"
        icon="more-horizontal"
        size="xs"
        :label="t('chatTree.more', { name: chat.title })"
        @click.stop="menu"
      />
    </template>
    <ChatTreeChatRow
      v-for="kid in kids"
      :key="kid.id"
      :chat="kid"
      :folder="folder"
      :query="query"
      :with-closed="withClosed"
      @chose="emit('chose')"
    />
  </TreeItem>
</template>

<script setup lang="ts">
import { t } from '@/i18n'
import { computed, inject, onMounted, ref, watch } from 'vue'
import { FuzzySuggestModal, Menu, Platform, setTooltip } from 'obsidian'
import dayjs from 'dayjs'
import { streamBDate, streamBTime } from '@/i18n/streamBDate'
import { formatChatActivity } from './formatChatActivity'
import ChatActivityLine from './ChatActivityLine.vue'
import ChatActivityTime from './ChatActivityTime.vue'
import { OPEN_CHATS_VISIBLE, openChatsActivity } from './openChatsPresentation'
import { useChatActivity } from '@/chats/useChatActivity'
import FileTriggerIndicator from '../FileTriggerIndicator.vue'
import { CommentService } from '@/ai/CommentService'
import { RunStorage } from '@/ai/RunStorage'
import { ChatService } from '@/ai/ChatService'
import Icon from '../obsidian/Icon.vue'
import TreeItem from '../obsidian/TreeItem.vue'
import { GlobalStore } from '@/stores/GlobalStore'
import { chatsOf, useChatTreeSource, foldersOf, type ChatTreeChat } from '@/chats/chatTree'
import {
  CHAT_TREE_FOLDS,
  CHAT_TREE_PERSISTENT,
  dragged,
  foldsOf,
  KIND_ICON,
  KIND_WORDS,
  matches,
  STATE_WORDS,
} from './chatTreeView'
import { confirmDialog } from '../obsidian/dialogs'

const props = defineProps<{
  chat: ChatTreeChat
  folder: string
  query: string
  withClosed: boolean
}>()
const emit = defineEmits<{ chose: [] }>()

const triggerChat = computed(
  () =>
    ChatService.getInstance().getSession(props.chat.id)?.currentChatFile.value?.path ??
    props.chat.id
)
const treeSource = useChatTreeSource()
const source = computed(() => treeSource.value!)
const renaming = computed(
  () =>
    source.value.renaming?.value?.kind === 'chat' &&
    source.value.renaming.value.id === props.chat.id
)
const phone = Platform.isPhone

const persistent = inject(CHAT_TREE_PERSISTENT, false)
/** An open descendant stays reachable through a closed branch. */
const kids = computed(() => {
  const children = props.chat.children ?? []
  if (!props.query.trim()) return children
  return children.filter((child) =>
    [child, ...chatsOf(child.children ?? [])].some(
      (candidate) =>
        matches(candidate.title, props.query) &&
        (props.withClosed || (persistent ? candidate.open : child.open))
    )
  )
})
const folds = inject(CHAT_TREE_FOLDS) ?? foldsOf()
const foldKey = computed(() => props.chat.foldId ?? props.chat.id)
const prefixes = persistent ? ['pane-fold:', 'pane-unfold:'] : ['chat:']
watch(
  foldKey,
  (key, previous) => {
    for (const prefix of prefixes) if (folds.delete(prefix + previous)) folds.add(prefix + key)
  },
  { flush: 'sync' }
)
const paneVisible = inject(OPEN_CHATS_VISIBLE, null)
if (paneVisible) {
  watch(
    () =>
      paneVisible.value
        ? [props.chat, ...chatsOf(kids.value)]
            .filter(
              (chat) =>
                chat.id.startsWith('run:') &&
                (chat.id === props.chat.id ||
                  chat.runStatus === 'running' ||
                  chat.state === 'working')
            )
            .map((chat) => chat.id)
            .join('\n')
        : '',
    (ids, _, cleanup) => {
      if (!ids) return
      const releases = ids
        .split('\n')
        .map((id) => RunStorage.getInstance().retainActivity(id.slice(4)))
      cleanup(() => releases.forEach((release) => release()))
    },
    { immediate: true }
  )
}
const nestedBusy = computed(() => {
  const service = ChatService.getInstance()
  void service.tabOrder.value
  return chatsOf(kids.value).some((child) => {
    if (child.id.startsWith('run:')) {
      const run =
        RunStorage.getInstance().currentActivity(child.id.slice(4)) ?? service.getRun(child.id)
      return (run?.status ?? child.runStatus) === 'running' || child.state === 'waiting'
    }
    const session =
      service.getSession(child.id) ??
      (child.nested === 'discussion'
        ? CommentService.getInstance().getSessionByFile(child.id)
        : null)
    if (session)
      return (
        session.isStreaming.value ||
        session.isExecutingTool.value ||
        session.isCompacting.value ||
        !!session.pendingQuestions.value ||
        !!session.pendingToolCalls.value.length ||
        !!session.listenerReview.value
      )
    const node = service.getNodeSession(child.id)
    if (node)
      return (
        node.connection.state.value === 'connected' &&
        (node.isStreaming.value ||
          node.projection.value.prompts.some((prompt) => prompt.state === 'pending') ||
          !!node.connection.obsidian?.questionnaires.value.some(
            (prompt) => prompt.state === 'pending'
          ))
      )
    return child.state === 'working' || child.state === 'waiting'
  })
})
const folded = computed({
  get: () => {
    if (!persistent) return folds.has('chat:' + foldKey.value)
    if (props.query.trim()) return false
    if (folds.has('pane-reveal:' + foldKey.value)) return false
    if (folds.has('pane-fold:' + foldKey.value)) return true
    if (folds.has('pane-unfold:' + foldKey.value)) return false
    return !nestedBusy.value
  },
  set: (value: boolean) => {
    if (!persistent) {
      if (value) folds.add('chat:' + foldKey.value)
      else folds.delete('chat:' + foldKey.value)
      return
    }
    folds.delete('pane-reveal:' + foldKey.value)
    folds.delete((value ? 'pane-unfold:' : 'pane-fold:') + foldKey.value)
    folds.add((value ? 'pane-fold:' : 'pane-unfold:') + foldKey.value)
  },
})

const timeOf = (at: number) =>
  !at
    ? ''
    : dayjs(at).isSame(dayjs(), 'day')
      ? dayjs(at).format('HH:mm')
      : streamBDate(dayjs(at), 'D MMM')

const visible = paneVisible
const activity = visible
  ? useChatActivity(() => props.chat, visible, openChatsActivity())
  : undefined
const state = computed(() => {
  const kind = activity?.value.kind
  if (!kind) return props.chat.state
  if (kind === 'approval' || kind === 'question') return 'waiting'
  if (kind === 'error' || kind === 'offline' || kind === 'interrupted') return 'failed'
  if (['working', 'thinking', 'writing', 'compacting', 'tool'].includes(kind)) return 'working'
  return undefined
})
const stateWords = computed(() =>
  state.value ? (props.chat.stateNote ?? STATE_WORDS[state.value]) : ''
)
const titleEnd = computed(() =>
  activity ? /\.[a-z][a-z0-9]{0,6}$/i.exec(props.chat.title)?.[0] : undefined
)
const label = computed(() =>
  [
    props.chat.nested && KIND_WORDS[props.chat.nested],
    props.chat.title,
    !props.chat.open && t('chatTree.closed'),
    activity?.value.unread && t('chatTree.activityUnread'),
    activity && formatChatActivity(activity.value),
    activity && streamBTime(activity.value.at).exact,
  ]
    .filter(Boolean)
    .join(', ')
)
const dot = ref<HTMLElement>()
const tip = () => dot.value && setTooltip(dot.value, stateWords.value)
onMounted(tip)
watch(stateWords, tip)

const choose = () => {
  source.value.open(props.chat.id)
  emit('chose')
}

/** Where to put the chat: every folder, picked as Obsidian's quick switcher picks. */
class FolderPick extends FuzzySuggestModal<{ path: string; name: string }> {
  constructor(private id: string) {
    super(GlobalStore.getInstance().app)
    this.setPlaceholder(t('chatTree.moveHint'))
  }
  getItems() {
    return [
      { path: '', name: t('chatTree.top') },
      ...foldersOf(source.value.root.value).map((f) => ({ path: f.path, name: f.path })),
    ]
  }
  getItemText(item: { name: string }) {
    return item.name
  }
  onChooseItem(item: { path: string }) {
    source.value.move(this.id, item.path)
  }
}

function menu(event: MouseEvent) {
  const m = new Menu()
  const { id, open } = props.chat
  m.addItem((i) =>
    i
      .setTitle(open ? t('chatTree.close') : t('chatTree.open'))
      .setIcon(open ? 'x' : 'message-square')
      .onClick(() => {
        m.hide()
        if (open) source.value.close(id)
        else choose()
      })
  )
  if (props.chat.nested === 'helper') {
    m.showAtMouseEvent(event)
    return
  }
  if (!props.chat.nested || props.chat.nested === 'node')
    m.addItem((i) =>
      i
        .setTitle(t('chatTree.move'))
        .setIcon('folder-input')
        .onClick(() => {
          m.hide()
          new FolderPick(id).open()
        })
    )
  m.addItem((i) =>
    i
      .setTitle(t('chatTree.rename'))
      .setIcon('pencil')
      .onClick(() => {
        // The row waits for native menu dismissal before mounting its editor.
        source.value.rename(id)
        m.hide()
      })
  )
  m.addSeparator()
  m.addItem((i) =>
    i
      .setTitle(t('chatTree.delete'))
      .setIcon('trash-2')
      .setWarning(true)
      .onClick(async () => {
        m.hide()
        if (
          await confirmDialog({
            title: t('chatTree.deleteTitle', { name: props.chat.title }),
            message: t(
              props.chat.nested === 'node' ? 'node.chat.deleteHint' : 'chatTree.deleteChatHint'
            ),
            confirmText: t('chatTree.delete'),
          })
        )
          source.value.delete(id)
      })
  )
  m.showAtMouseEvent(event)
}
</script>

<style lang="scss">
.abele-chat-tree_persistent {
  container-type: inline-size;
  .abele-tree-item__self {
    margin-block-end: var(--size-2-1);
    padding-inline: var(--size-4-2);
  }

  .abele-tree-item__text {
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .abele-chat-tree__chat_unread > .tree-item-self .abele-tree-item__text {
    font-weight: var(--font-bold);
  }

  .abele-tree-item__text:has(.abele-chat-tree__basename) {
    display: flex;
  }

  .abele-chat-tree__basename {
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .abele-chat-tree__codes {
    color: var(--text-muted);
  }

  .abele-relative-time {
    min-width: 4ch;
    justify-content: flex-end;
    white-space: nowrap;
  }

  .tree-item-children .tree-item-children .tree-item-children .tree-item-children {
    padding-inline-start: 0;
    margin-inline-start: 0;
    border-inline-start: 0;
  }
}

/* The glyph repeats the row's accessible kind. Preserve the title at small pane widths. */
@container (max-width: 240px) {
  .abele-chat-tree_persistent .abele-tree-item__glyph {
    display: none;
  }
}

.is-phone .abele-chat-tree .abele-tree-item__text {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
</style>
