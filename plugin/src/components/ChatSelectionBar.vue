<template>
  <div
    v-if="shown"
    ref="bar"
    class="abele-chat-selection"
    :class="{ 'abele-chat-selection_placed': placed }"
    :style="{ top: `${place.top}px`, left: `${place.left}px` }"
    @pointerdown="onPress"
    @mousedown.prevent
  >
    <!-- Glyphs in one row, as Obsidian's own toolbar on a phone; the words are their labels. -->
    <!-- Replying to the words goes on in this chat; asking about them opens a discussion apart. -->
    <Icon v-if="canReply && shown.highlight" icon="reply" :label="t('chat.reply')" @click="reply" />
    <Icon icon="message-circle-plus" :label="t('chat.askHere')" @click="ask" />
    <Icon v-if="shown.copyLink" icon="link" :label="t('chat.copySelection')" @click="copyLink" />
    <template v-if="shown.script">
      <Icon
        v-for="item in pinned"
        :key="item.script"
        :icon="item.icon || 'scroll-text'"
        :data-script="item.script"
        :label="t('chat.runScript', { name: item.label })"
        @click="script(item.script)"
      />
      <Icon
        icon="scroll-text"
        :label="pinned.length ? t('chat.runAnother') : t('chat.runAny')"
        @click="script()"
      />
    </template>
    <Icon
      v-if="shown.highlight"
      icon="highlighter"
      data-highlight-action="true"
      :label="t('chat.highlight')"
      @click="highlight"
    />
  </div>
</template>

<script setup lang="ts">
import { followViewWindow } from '@/helpers/viewDocument'
import { t } from '@/i18n'
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, shallowRef } from 'vue'
import { Platform } from 'obsidian'
import Icon from './obsidian/Icon.vue'
import type { HighlightColor } from '@/reader/highlights'
import { selectionAnchor, messageRenderedText } from '@/ai/messageComments'
import { SettledSelection } from '@/helpers/settledSelection'
import { placeSelectionBar } from '@/helpers/selectionBarPlace'
import type { SelectionMenuItem } from '@/scripting/selectionMenuScripts'

/**
 * "Ask here" over words selected in a chat, on a phone or a tablet. A computer has it in the
 * right-click menu of the words; a touch screen's long press is what selects, so a menu there
 * jumped up under the finger before the words were chosen. This bar waits until the finger is
 * lifted and the words — handles included — have stopped moving, and sits under them, clear of
 * the handles and of the system's own menu.
 *
 * Only words inside one message a comment can be kept on count: the message marks its text
 * with `data-ask-message`.
 */
const props = defineProps<{
  /** The chat's scrolling list of messages. The bar is drawn beside it, in its parent. */
  scroller: HTMLElement
  captureLink?: (id: string, quote: string, start: number, text: string) => (() => void) | undefined
  captureScript?: (
    id: string,
    quote: string,
    start: number,
    text: string
  ) => ((name?: string) => void) | undefined
  scripts?: SelectionMenuItem[]
  scriptMenu?: () => SelectionMenuItem[]
  /** The agent's answers can be replied to in this chat. */
  canReply?: boolean
}>()

const emit = defineEmits<{
  (e: 'ask', messageId: string, quote: string, start: number, code?: boolean): void
  (e: 'reply', messageId: string, quote: string, start: number): void
  (e: 'highlight', messageId: string, quote: string, start: number, color: HighlightColor): void
}>()

interface Asked {
  code?: boolean
  id: string
  quote: string
  start: number
  range: Range
  highlight: boolean
  copyLink?: () => void
  script?: (name?: string) => void
  scripts: SelectionMenuItem[]
}

const shown = shallowRef<Asked | null>(null)
const bar = ref<HTMLElement>()
const place = reactive({ top: 0, left: 0 })
const placed = ref(false)
let doc: Document
// Narrow layouts use a single searchable native list, not a long menu above the handles.
const pinned = computed(() =>
  !Platform.isPhone && props.scroller.clientWidth >= 600 && (shown.value?.scripts.length ?? 0) <= 3
    ? (shown.value?.scripts ?? [])
    : []
)

/** The words selected now, if they lie inside one message that can be asked about. */
function read(): Asked | null {
  const selection = doc.getSelection()
  if (!selection || selection.isCollapsed || !selection.rangeCount) return null
  const range = selection.getRangeAt(0)
  const start = range.startContainer
  const el = (
    start.nodeType === 1 ? (start as Element) : start.parentElement
  )?.closest<HTMLElement>('[data-ask-message]')
  if (!el || !props.scroller.contains(el)) return null
  const anchor = selectionAnchor(el, range)
  if (!anchor) return null
  return {
    id: el.dataset.askMessage,
    ...anchor,
    range,
    highlight: el.dataset.highlightReply === 'true',
    scripts: props.scriptMenu?.() ?? props.scripts ?? [],
    copyLink:
      el.dataset.copySelection === 'true'
        ? props.captureLink?.(
            el.dataset.askMessage,
            anchor.quote,
            anchor.start,
            messageRenderedText(el)
          )
        : undefined,
    script:
      el.dataset.copySelection === 'true'
        ? props.captureScript?.(
            el.dataset.askMessage,
            anchor.quote,
            anchor.start,
            messageRenderedText(el)
          )
        : undefined,
  }
}

async function position() {
  const asked = shown.value
  const el = bar.value
  const frameEl = props.scroller.parentElement
  if (!asked || !el || !frameEl) return
  const frame = frameEl.getBoundingClientRect()
  const view = props.scroller.getBoundingClientRect()
  const words = asked.range.getBoundingClientRect()
  // Scrolled out of sight: nothing to point at until it is back.
  if (words.bottom < view.top || words.top > view.bottom) {
    placed.value = false
    return
  }
  const at = placeSelectionBar(
    { top: words.top - frame.top, bottom: words.bottom - frame.top, left: words.left - frame.left },
    { width: el.offsetWidth, height: el.offsetHeight },
    { width: frameEl.clientWidth, top: view.top - frame.top, bottom: view.bottom - frame.top },
    true,
    { calloutBelow: true }
  )
  place.top = at.top
  place.left = at.left
  placed.value = true
  await nextTick()
}

/** A press on the bar lets a finger's selection go before the click: the words are kept. */
let pressing = false
function onPress() {
  pressing = true
  doc.defaultView?.setTimeout(() => (pressing = false), 600)
}

function ask() {
  const asked = shown.value
  pressing = false
  shown.value = null
  if (asked) {
    if (asked.code) emit('ask', asked.id, asked.quote, asked.start, true)
    else emit('ask', asked.id, asked.quote, asked.start)
  }
}

function reply() {
  const asked = shown.value
  pressing = false
  shown.value = null
  if (asked) emit('reply', asked.id, asked.quote, asked.start)
}

function copyLink() {
  const action = shown.value?.copyLink
  pressing = false
  shown.value = null
  action?.()
}

function script(name?: string) {
  const action = shown.value?.script
  pressing = false
  shown.value = null
  action?.(name)
}

function highlight() {
  const asked = shown.value
  pressing = false
  shown.value = null
  if (asked?.highlight) emit('highlight', asked.id, asked.quote, asked.start, 'yellow')
  doc.getSelection()?.removeAllRanges()
}

let stop: (() => void) | undefined
onMounted(() => {
  if (!Platform.isMobile) return
  stop = followViewWindow(props.scroller, (win) => {
    doc = win.document
    let frame = 0
    const onScroll = () => {
      if (!shown.value || frame) return
      frame = win.requestAnimationFrame(() => {
        frame = 0
        void position()
      })
    }

    const watcher = new SettledSelection(doc, {
      settled: () => {
        const asked = read()
        shown.value = asked
        placed.value = false
        if (asked) void nextTick(position)
      },
      cleared: () => {
        if (!pressing) shown.value = null
      },
      ignore: (node) => !!bar.value?.contains(node),
    })
    props.scroller.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      watcher.destroy()
      shown.value = null
      pressing = false
      props.scroller.removeEventListener('scroll', onScroll)
      if (frame) win.cancelAnimationFrame(frame)
    }
  })
})
onBeforeUnmount(() => stop?.())
</script>

<style lang="scss">
.abele-chat-selection {
  position: absolute;
  z-index: var(--layer-popover);
  display: flex;
  flex-wrap: nowrap;
  max-width: calc(100% - var(--size-4-2));
  gap: var(--size-2-1);
  padding: var(--size-4-1);
  background: var(--background-primary);
  border: 1px solid var(--background-modifier-border);
  border-radius: var(--radius-m);
  box-shadow: var(--shadow-s);
  visibility: hidden;
  user-select: none;
  -webkit-user-select: none;

  &_placed {
    visibility: visible;
  }
}
</style>
