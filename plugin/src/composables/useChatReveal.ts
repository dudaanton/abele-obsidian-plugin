import { nextTick, shallowRef, watch, type Ref } from 'vue'
import { Notice, Platform } from 'obsidian'
import type { ChatService } from '@/ai/ChatService'
import type { ChatSession } from '@/ai/ChatSession'
import type { ChatMessage } from '@/ai/types'
import type AiChatMessage from '@/components/AiChatMessage.vue'
import { uiTimers } from '@/helpers/viewDocument'
import { t } from '@/i18n'
import type { ChatAnchor, ChatAnchorResolution } from '@/selection/types'
import type { useChatFind } from './useChatFind'
import type { useChatScroll } from './useChatScroll'

/** How far below the top of the box a message brought into view sits: clear of the edge. */
const REVEAL_OFFSET_PX = 16
const REVEAL_CONTEXT = 3

interface MessageRevealOptions {
  session: Ref<ChatSession | null>
  messages: Ref<ChatMessage[]>
  messagesContainer: Ref<HTMLElement | null>
  scroll: Pick<ReturnType<typeof useChatScroll>, 'showMessagesFrom' | 'holdInView' | 'nextFrame'>
  /** Opens the run a message is folded in. Whether it had to. */
  showInRun: (messageId: string) => boolean
}

/** Taking the reader to one message. Only the last one asked for arrives. */
export function useMessageReveal(options: MessageRevealOptions) {
  const { session, messages, messagesContainer, showInRun } = options
  const { showMessagesFrom, holdInView, nextFrame } = options.scroll

  /** The mounted messages, for unfolding the part of one a match is in. */
  const messageRefs = new Map<string, InstanceType<typeof AiChatMessage>>()
  const keepMessageRef = (id: string, component: unknown) => {
    if (component) messageRefs.set(id, component as InstanceType<typeof AiChatMessage>)
    else messageRefs.delete(id)
  }

  /**
   * Brings one message into view — a card for it in a note was pressed.
   *
   * A message on another branch has its branch switched to first, the way the branch arrows
   * would. It is then held in place while the messages around it render, as a remembered place
   * is, and flashed so the eye finds it.
   */
  let revealing = 0
  const revealMessage = async (
    messageId: string,
    passage?: { quote: string; start?: number },
    exact?: Extract<ChatAnchorResolution, { status: 'current' }>,
    flashWholeMessage = true,
    currentBranchOnly = false
  ) => {
    const generation = ++revealing
    const s = session.value
    if (!s) return
    if (s.historyIsPaged && !s.messages.value.some((m) => m.id === messageId))
      if (!(await s.readWholeHistory())) return
    if (session.value !== s || generation !== revealing) return
    if (!s.messages.value.some((m) => m.id === messageId)) {
      if (currentBranchOnly) {
        new Notice(t('streamB.thatMessageIsNoLongerInThe.cd245c'))
        return
      }
      if (!s.allMessages.value.some((m) => m.id === messageId)) {
        new Notice(t('streamB.thatMessageIsNoLongerInThis.b1fd76'))
        return
      }
      s.switchBranch(messageId)
    }
    // Once whatever the tab switch did to the scroll has run.
    await nextTick()
    const box = messagesContainer.value
    if (box) await new Promise<void>((resolve) => nextFrame(box.win, resolve))

    if (session.value !== s || generation !== revealing) return
    const index = messages.value.findIndex((m) => m.id === messageId)
    if (index < 0) return
    // A call folded in a run of the agent's work opens with it.
    showInRun(messageId)
    // Budget the expanded run before trimming can evict the destination. A few messages
    // before it keep it clear of the top edge with room to scroll.
    showMessagesFrom(Math.max(0, index - REVEAL_CONTEXT))
    await nextTick()
    const el = messagesContainer.value
    const target = el?.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(messageId)}"]`)
    if (!el || !target || session.value !== s || generation !== revealing) return
    let selected: HTMLElement | null | undefined
    if (passage || exact) {
      const until = Date.now() + 3000
      do {
        selected = exact
          ? messageRefs.get(messageId)?.revealSelection(exact.revision, exact.placement.range)
          : messageRefs.get(messageId)?.revealPassage(passage.quote, passage.start)
        if (selected !== undefined) break
        await new Promise<void>((resolve) => el.win.setTimeout(resolve, 30))
        if (session.value !== s || generation !== revealing || !target.isConnected) return
      } while (Date.now() < until)
    }
    holdInView(selected ?? target, REVEAL_OFFSET_PX)
    if (!selected && !exact && flashWholeMessage) {
      target.classList.remove('abele-footnote-flash')
      void target.offsetWidth
      target.classList.add('abele-footnote-flash')
      uiTimers.setTimeout(() => target.classList.remove('abele-footnote-flash'), 2500)
    }
    return !!selected
  }

  return { revealMessage, messageRefs, keepMessageRef }
}

interface RevealRequestsOptions {
  session: Ref<ChatSession | null>
  chatService: ChatService
  messages: Ref<ChatMessage[]>
  chatContainer: Ref<HTMLElement | null>
  messagesContainer: Ref<HTMLElement | null>
  composing: Ref<boolean>
  find: ReturnType<typeof useChatFind>
  revealMessage: ReturnType<typeof useMessageReveal>['revealMessage']
  focusComposer: () => void
  stopFocusing: () => void
}

/**
 * The places in a conversation asked for from outside it — a search, a link, an agent waiting
 * for an answer. Each request is left on the service and taken by whichever chat is on screen,
 * once its messages are. Answers the history to show for a link whose words have changed since.
 */
export function useRevealRequests(options: RevealRequestsOptions) {
  const {
    session,
    chatService,
    messages,
    chatContainer,
    messagesContainer,
    composing,
    find,
    revealMessage,
    focusComposer,
    stopFocusing,
  } = options

  const anchorHistory = shallowRef<{ anchor: ChatAnchor; resolution: ChatAnchorResolution } | null>(
    null
  )
  let anchorReturnGeneration = 0

  // The command that finds in the chat in front, taken by whichever chat is on screen.
  watch(
    () => [chatService.findRequest.value, messagesContainer.value] as const,
    ([asked, el]) => {
      if (!asked || !el) return
      chatService.findRequest.value = false
      composing.value = false
      find.open()
    },
    { immediate: true, flush: 'post' }
  )

  // Another chat loaded into this tab: the words were looked for in the one it replaced.
  watch(
    () => session.value?.currentChatFile.value?.path,
    (path, before) => {
      if (before && path !== before) find.close()
    }
  )

  // A result of the search across chats: the chat it is in is opening in this tab, and the find
  // bar opens on the words once its messages are here, at the message the result was.
  watch(
    () =>
      [
        chatService.pendingFind.value,
        session.value?.currentChatFile.value?.path,
        messages.value.length,
        messagesContainer.value,
      ] as const,
    ([pending, path, count, el]) => {
      if (!pending || !el || !count || pending.path !== path) return
      chatService.pendingFind.value = null
      composing.value = false
      // On a phone the keyboard would cover the message just landed on.
      void find.openAt(pending.query, pending.messageId, !Platform.isMobile)
    },
    { immediate: true, flush: 'post' }
  )

  watch(
    () => [chatService.pendingAnchorReturn.value, session.value, messagesContainer.value] as const,
    async ([pending, s, el]) => {
      if (!pending || !s || !el || pending.sessionId !== s.id) return
      const generation = ++anchorReturnGeneration
      chatService.pendingAnchorReturn.value = null
      composing.value = false
      await nextTick()
      if (session.value !== s || generation !== anchorReturnGeneration) return
      stopFocusing()
      const focused = el.ownerDocument.activeElement
      if (focused?.instanceOf(HTMLElement) && chatContainer.value?.contains(focused)) focused.blur()
      const { target } = pending
      if (target.resolution.status === 'current') {
        const selected = await revealMessage(target.messageId, undefined, target.resolution)
        if (session.value === s && generation === anchorReturnGeneration && !selected)
          anchorHistory.value = {
            anchor: target.anchor,
            resolution: { status: 'unresolved', snapshot: target.anchor.snapshot },
          }
      } else {
        await revealMessage(target.messageId, undefined, undefined, false)
        if (session.value === s && generation === anchorReturnGeneration)
          anchorHistory.value = target
      }
    },
    { immediate: true, flush: 'post' }
  )
  watch(session, () => {
    anchorHistory.value = null
    anchorReturnGeneration++
  })

  watch(
    () =>
      [chatService.pendingAttentionReveal?.value, session.value, messagesContainer.value] as const,
    async ([request, s, el]) => {
      if (!request || !s || !el || request.sessionId !== s.id) return
      chatService.pendingAttentionReveal.value = null
      composing.value = false
      await nextTick()
      if (session.value !== s || messagesContainer.value !== el) return
      const target =
        Array.from(el.querySelectorAll<HTMLElement>('[data-attention-id]')).find(
          (e) => e.dataset.attentionId === request.id
        ) ??
        el.querySelector<HTMLElement>(
          request.kind === 'approval' ? '.abele-tool-approval' : '.abele-ai-chat__questions'
        )
      target?.scrollIntoView({ block: 'center' })
      // Only an explicit Reply to this exact question takes the keyboard. A stale list
      // entry must not focus the composer for another question that arrived meanwhile.
      if (
        request.focusComposer &&
        request.kind === 'question' &&
        target?.dataset.attentionId === request.id
      ) {
        await nextTick()
        if (session.value === s && messagesContainer.value === el) focusComposer()
      }
    },
    { flush: 'post', immediate: true }
  )

  watch(
    () => [chatService.pendingReveal.value, session.value, messagesContainer.value] as const,
    ([messageId, s, el]) => {
      if (!messageId || !s || !el) return
      const passage = chatService.pendingPassage.value
      if (
        passage &&
        passage.message === messageId &&
        passage.path !== s.currentChatFile.value?.path
      )
        return
      chatService.pendingReveal.value = null
      chatService.pendingPassage.value = null
      composing.value = false
      void revealMessage(messageId, passage?.message === messageId ? passage : undefined)
    },
    { immediate: true, flush: 'post' }
  )

  return anchorHistory
}
