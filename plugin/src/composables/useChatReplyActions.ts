import { shallowRef, type Ref } from 'vue'
import { Notice } from 'obsidian'
import type { ChatSession } from '@/ai/ChatSession'
import { CommentService } from '@/ai/CommentService'
import { captureSelectionLink } from '@/ai/openChat'
import type { ReplyProposal } from '@/ai/replyAnnotations'
import { presentUiError } from '@/i18n/streamBErrors'
import type { HighlightColor } from '@/reader/highlights'
import { captureChatScriptTarget, chatScriptAction } from '@/scripting/runFromChat'
import { ScriptService } from '@/scripting/ScriptService'
import { selectionMenu } from '@/scripting/selectionMenuScripts'
import { AbeleConfig } from '@/services/AbeleConfig'
import { GlobalStore } from '@/stores/GlobalStore'

export const reportReplyError = (error: unknown) => new Notice(presentUiError(error))

/** What is done to the words of a reply: asked about, linked, given to a script, marked, revised. */
export function useChatReplyActions(session: Ref<ChatSession | null>) {
  const onAskHere = (messageId: string, quote?: string, start?: number, code?: boolean) => {
    const s = session.value
    if (s) void CommentService.getInstance().createOnMessage(s, messageId, quote, start, code)
  }

  const replyReview = shallowRef<{
    proposal: ReplyProposal
    decide: (accept: boolean) => Promise<void>
  } | null>(null)
  const captureLink = (id: string, quote: string, start: number, text: string) => {
    const s = session.value
    if (!s) return undefined
    const prepare = captureSelectionLink(s, id, quote, start, text)
    return () => {
      void prepare()
        .then((link) => navigator.clipboard.writeText(link))
        .catch(reportReplyError)
    }
  }
  // Read at menu capture: changing the scripts folder can replace the service singleton.
  const selectionScripts = () => {
    const config = AbeleConfig.getInstance()
    return selectionMenu(
      ScriptService.getInstance().getAll(),
      config.ai.chatSelectionScripts ?? [],
      'chat'
    )
  }
  const captureScript = (id: string, quote: string, start: number, text: string) => {
    if (!AbeleConfig.getInstance().ai.scriptsEnabled) return undefined
    const owner = session.value
    if (!owner) return undefined
    const target = captureChatScriptTarget(owner, id, quote, start, text)
    return target ? chatScriptAction(GlobalStore.getInstance().app, target) : undefined
  }
  const onHighlight = (id: string, quote: string, start: number, color: HighlightColor) => {
    void session.value?.highlightReply(id, quote, start, color).catch(reportReplyError)
  }
  const onRecolorHighlight = (id: string, highlight: string, color: HighlightColor) => {
    void session.value?.recolorReplyHighlight(id, highlight, color).catch(reportReplyError)
  }
  const onRemoveHighlight = (id: string, highlight: string) => {
    void session.value?.removeReplyHighlight(id, highlight).catch(reportReplyError)
  }
  const onUndoRevision = (id: string) => {
    void session.value?.undoReplyRevision(id).catch(reportReplyError)
  }
  const onReviewRevision = (id: string) => {
    const owner = session.value
    const proposal = owner?.allMessages.value.find((message) => message.id === id)?.replyProposal
    if (
      !owner ||
      !proposal ||
      (proposal.status !== 'pending' && proposal.application !== 'pending')
    )
      return
    replyReview.value = { proposal, decide: (accept) => owner.decideReplyProposal(id, accept) }
  }

  return {
    replyReview,
    onAskHere,
    captureLink,
    captureScript,
    selectionScripts,
    onHighlight,
    onRecolorHighlight,
    onRemoveHighlight,
    onUndoRevision,
    onReviewRevision,
  }
}
