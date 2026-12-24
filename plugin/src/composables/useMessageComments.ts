import { t } from '@/i18n'
import {
  computed,
  onBeforeUnmount,
  ref,
  watch,
  watchEffect,
  type ComponentPublicInstance,
} from 'vue'
import { Menu } from 'obsidian'
import { CommentService } from '@/ai/CommentService'
import {
  paintMessageComments,
  unrenderMessageCommentMarkers,
  paintReplyHighlights,
  selectionAnchor,
  messageRenderedText,
  type PaintedComment,
} from '@/ai/messageComments'
import type { HighlightColor } from '@/reader/highlights'
import type { ReplyHighlight } from '@/ai/replyAnnotations'
import type { MessageComment } from '@/ai/types'

import type { SelectionMenuItem } from '@/scripting/selectionMenuScripts'

type Ask = (quote?: string, start?: number) => void

/**
 * Comments on one answer in a chat, as the message draws them and starts them.
 *
 * Drawing: the answer's rendered markdown gets the note's own quote mark and icon, redrawn
 * after every render and whenever a comment's state, digit or openness changes. Starting: the
 * words selected in the answer when "Ask here" was reached for — from the message's actions or
 * from the menu of the selection — or the whole answer when nothing was selected.
 *
 * The selection is taken when the pointer goes *down* on the way to "Ask here": by the click a
 * phone has already let it go. What the press on the message's icon found is kept for the
 * action row it opens, which is where a phone's "Ask here" is.
 */
export function useMessageComments(
  comments: () => MessageComment[] | undefined,
  ask: Ask,
  highlights: () => ReplyHighlight[] | undefined = () => [],
  highlight?: (quote: string, start: number, color: HighlightColor) => void,
  removeHighlight?: (id: string) => void,
  captureLink?: (quote: string, start: number, text: string) => (() => void) | undefined,
  captureScript?: (
    quote: string,
    start: number,
    text: string
  ) => ((name?: string) => void) | undefined,
  scripts: () => SelectionMenuItem[] = () => [],
  more: {
    /** Reply to the selected words, or to the whole answer when none are, in this chat. */
    reply?: (quote?: string, start?: number) => void
    /** Whether Reply is offered: an answer of the agent in a chat a message can be written in. */
    canReply?: () => boolean
    /**
     * Whether the words can be asked about, linked to, run through a script or highlighted: a
     * chat with a file to keep that in. Without one, the menu of selected words is Copy and Reply.
     */
    canAnnotate?: () => boolean
  } = {}
) {
  const { reply, canAnnotate = () => true, canReply = () => !!reply } = more
  const content = ref<ComponentPublicInstance | null>(null)
  const root = (): HTMLElement | null => (content.value?.$el as HTMLElement | undefined) ?? null

  const service = CommentService.getInstance()

  /** What each comment's icon says now — reactive through the comment sessions. */
  const painted = computed<PaintedComment[]>(() =>
    (comments() ?? [])
      // A comment whose file has gone opens nothing; it is not drawn.
      .filter((comment) => !service.isMissing(comment.id))
      .map((comment) => {
        const info = service.get(comment.id)
        return {
          id: comment.id,
          quote: comment.quote,
          start: comment.start,
          count: info?.messages ?? 0,
          state: info?.state ?? 'idle',
          open: info?.open ?? false,
        }
      })
  )

  // A comment nobody has read yet is loaded, which is what gives its icon a digit and a state.
  watchEffect(() => {
    const ids = (comments() ?? []).map((comment) => comment.id)
    if (ids.length) service.touch('', ids)
  })

  const paint = () => {
    const el = root()
    if (!el) return
    paintMessageComments(el, painted.value, (id) => service.openFrom([id]))
    paintReplyHighlights(el, highlights() ?? [])
  }

  watch([painted, highlights], paint, { deep: true, flush: 'post' })

  let held: { quote: string; start: number } | null = null

  const current = (): { quote: string; start: number } | null => {
    const el = root()
    const selection = el?.ownerDocument.getSelection()
    if (!el || !selection || selection.isCollapsed || !selection.rangeCount) return null
    return selectionAnchor(el, selection.getRangeAt(0))
  }

  /** On the pointer going down: what is selected in this answer right now, if anything. */
  const capture = () => {
    held = current() ?? held
  }

  /** The press on the message's icon starts over: only what is selected now counts. */
  const captureFresh = () => {
    held = current()
  }

  const askHere = () => {
    const anchor = current() ?? held
    held = null
    ask(anchor?.quote, anchor?.start)
  }

  const replyHere = () => {
    const anchor = current() ?? held
    held = null
    if (anchor) reply?.(anchor.quote, anchor.start)
    else reply?.()
  }

  /** Right-click on selected words of the answer: copy them, reply to them, or ask about them. */
  const onContentMenu = (event: MouseEvent) => {
    const anchor = current()
    if (!anchor) return
    event.preventDefault()
    const selected = root()?.ownerDocument.getSelection()?.toString() ?? anchor.quote

    const annotate = canAnnotate()
    const copyLink = annotate
      ? captureLink?.(anchor.quote, anchor.start, messageRenderedText(root()))
      : undefined
    const run = annotate
      ? captureScript?.(anchor.quote, anchor.start, messageRenderedText(root()))
      : undefined
    const menu = new Menu()
    menu.addItem((item) =>
      item
        .setTitle(t('screens.selection.copy'))
        .setIcon('copy')
        .onClick(() => void navigator.clipboard.writeText(selected))
    )
    // Replying goes on in this chat; asking about the words opens a discussion apart.
    if (reply && canReply())
      menu.addItem((item) =>
        item
          .setTitle(t('screens.selection.reply'))
          .setIcon('reply')
          .onClick(() => reply(anchor.quote, anchor.start))
      )
    if (annotate)
      menu.addItem((item) =>
        item
          .setTitle(t('screens.selection.ask'))
          .setIcon('message-circle-plus')
          .onClick(() => ask(anchor.quote, anchor.start))
      )
    if (copyLink)
      menu.addItem((item) =>
        item.setTitle(t('screens.selection.copyLink')).setIcon('link').onClick(copyLink)
      )
    if (run) {
      const pinned = scripts()
      for (const script of pinned.length <= 3 ? pinned : [])
        menu.addItem((item) =>
          item
            .setTitle(script.label)
            .setIcon(script.icon)
            .setSection('scripts')
            .onClick(() => run(script.script))
        )
      menu.addItem((item) =>
        item
          .setTitle(
            pinned.length > 3 ? t('screens.selection.scripts') : t('screens.selection.otherScript')
          )
          .setIcon('scroll-text')
          .setSection('scripts')
          .onClick(() => run())
      )
    }
    if (highlight && annotate) {
      menu.addItem((item) =>
        item
          .setTitle(t('screens.selection.highlight'))
          .setIcon('highlighter')
          .onClick(() => highlight(anchor.quote, anchor.start, 'yellow'))
      )
    }
    const end = anchor.start + anchor.quote.length
    for (const mark of annotate ? (highlights() ?? []) : []) {
      if (mark.start >= end || mark.start + mark.quote.length <= anchor.start) continue
      menu.addItem((item) =>
        item
          .setTitle(
            t('screens.selection.removeHighlight', { color: t(`screens.colour.${mark.color}`) })
          )
          .setIcon('eraser')
          .onClick(() => removeHighlight?.(mark.id))
      )
    }
    menu.showAtMouseEvent(event)
  }

  onBeforeUnmount(() => {
    held = null
    // The answer leaves the page with its markers in it; take them out while it is still there.
    const el = root()
    if (el) unrenderMessageCommentMarkers(el)
  })

  return { content, paint, capture, captureFresh, askHere, replyHere, onContentMenu }
}
