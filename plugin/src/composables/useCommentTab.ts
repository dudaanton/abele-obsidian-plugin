import { computed, onMounted, onUnmounted, ref, watch, type Ref } from 'vue'
import { Notice } from 'obsidian'
import type { ChatSession } from '@/ai/ChatSession'
import { CommentService } from '@/ai/CommentService'
import { revealAnchor } from '@/ai/openChat'
import type { ChatReplyTo } from '@/ai/types'
import { t } from '@/i18n'
import { GlobalStore } from '@/stores/GlobalStore'

/**
 * A comment being read in this tab.
 *
 * The file, the kind and the agent are `CommentService`'s; what the tab lends it is this view.
 * Everything an ordinary chat can do it can do — «оставить все те же действия» — and it has
 * one thing of its own: half of what people write into a comment is a note rather than a
 * question, and a model run over that is a wait and a cost for an answer nobody wanted.
 */
export function useCommentTab(session: Ref<ChatSession | null>) {
  const commentSession = computed(() => session.value?.kind === 'comment')
  /** A discussion keeps its quote after deletion, but cannot navigate to a missing source. */
  const passageSourceExists = ref(false)
  const refreshPassageSource = () => {
    const path = session.value?.anchor.value?.note
    passageSourceExists.value = !!path && !!GlobalStore.getInstance().app.vault.getFileByPath(path)
  }
  watch(() => session.value?.anchor.value?.note, refreshPassageSource, { immediate: true })
  const sourceDisposers: (() => void)[] = []
  onMounted(() => {
    const vault = GlobalStore.getInstance().app.vault
    for (const event of ['create', 'delete', 'rename'] as const) {
      const listener = vault.on(event as 'create', refreshPassageSource)
      sourceDisposers.push(() => vault.offref(listener))
    }
  })
  onUnmounted(() => {
    for (const dispose of sourceDisposers) dispose()
  })

  /**
   * A turn the conversation may not be moved out from under — see `ChatSession.isMidTurn` — and
   * a move already under way. Promotion rebinds the agent and rewrites what the file says this
   * is, neither of which may happen between a `tool_use` and its result.
   */
  const midTurn = computed(() => !!session.value?.isMidTurn)
  const moving = computed(() => !!session.value?.moving.value)
  const blocked = computed(() => midTurn.value || moving.value)
  const blockedTooltip = computed(() =>
    moving.value
      ? t('streamB.thisCommentIsBeingMoved.94e97b')
      : t('streamB.theAgentIsStillWorkingFinishOr.ad253f')
  )

  /**
   * Back to the passage: the note is opened and scrolled to the marker.
   *
   * The tab stays. Nothing is handed back and nothing is closed — this is navigation, and the
   * conversation is where the person was just reading it.
   */
  async function backToNote(): Promise<void> {
    const current = session.value
    const id = current?.commentId
    const anchor = current?.anchor.value
    if (!id || !anchor?.note) return

    // A comment on a message goes back to that message, in its chat or in the comment above it;
    // a discussion in a book, to its words there.
    await revealAnchor(id, anchor)
  }

  /**
   * The promotion: a comment becomes an ordinary chat in the tab it is already in.
   *
   * What happens on screen is the header losing these two actions; what happens underneath is
   * the default agent, an entry in the history and the anchor kept, so the marker still leads
   * here. Refused mid-turn, and while the same move is already running.
   */
  async function openAsChat(): Promise<void> {
    const id = session.value?.commentId
    if (!id) return

    if (moving.value) {
      new Notice(t('streamB.alreadyMovingThisComment.596a16'))
      return
    }
    const moved = await CommentService.getInstance().expand(id)
    if (moved === 'busy') new Notice(t('streamB.finishOrDismissThePendingStepFirst.c3ffef'))
  }

  /**
   * Kept, not asked: the words join the conversation and no agent is started.
   *
   * The session refuses one in the middle of a turn — the composer's button is already dark
   * there, so this is the race between the two, and a refusal that said nothing would look
   * exactly like a note that was saved.
   */
  async function onNote(text: string, replyTo?: ChatReplyTo[]): Promise<void> {
    const kept = await session.value?.addUserNote(text, replyTo)
    if (kept === false) new Notice(t('streamB.finishOrDismissThePendingStepFirst.c3ffef'))
  }

  return {
    commentSession,
    passageSourceExists,
    midTurn,
    blocked,
    blockedTooltip,
    backToNote,
    openAsChat,
    onNote,
  }
}
