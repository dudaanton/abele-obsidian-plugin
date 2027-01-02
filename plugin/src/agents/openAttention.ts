import { hasActiveChatBackground } from '@/automations/VaultBackgroundCommands'
import { Notice, TFile } from 'obsidian'
import { ChatService } from '@/ai/ChatService'
import type { ChatSession } from '@/ai/ChatSession'
import { CommentService } from '@/ai/CommentService'
import { t } from '@/i18n'
import { GlobalStore } from '@/stores/GlobalStore'
import type { AttentionReason, AttentionRow } from './attention'
import { chooseAttentionTab } from './closeTab'

/** The list a row is opened from, told what the opening showed. */
export interface AttentionList {
  sessionAt(path: string): ChatSession | undefined
  liveRow(session: ChatSession): AttentionRow | null
  markChatSeen(session: ChatSession): Promise<void>
  updateFile(file: TFile): Promise<void>
  deleted(path: string): void
}

/**
 * Brings the person to the conversation a row is about, at the request it names. False when it
 * could not, or when they turned to something else while it was opening.
 */
export async function openAttention(
  list: AttentionList,
  row: AttentionRow,
  reason: AttentionReason,
  options: { focusComposer?: boolean } = {}
): Promise<boolean> {
  const chats = ChatService.getInstance()
  if (row.reference.kind === 'node') {
    const { registrationId, nodeId, sessionId } = row.reference
    if (!sessionId) return false
    await chats.openNodeSession({
      kind: 'node-session',
      nodeId,
      registrationId,
      sessionId,
      title: row.title,
    })
    await chats.revealSidebar({ focus: false })
    return true
  }
  const ref = row.reference
  if (!ref.path && ref.sessionId) {
    const session = chats.getSession(ref.sessionId)
    if (!session) {
      new Notice(t('streamB.conversationIsNoLongerAvailable.67047f'))
      return false
    }
    const current = chats.contextualOpenGuard(session)
    if (!chats.adoptSession(session, current)) return false
    await chats.revealSidebar({ focus: false, current })
    if (!chats.isForegroundPresentation(current)) return false
    await list.markChatSeen(session)
    if (!chats.isForegroundPresentation(current)) return false
    if (reason.target) chats.pendingReveal.value = reason.target
    chats.pendingAttentionReveal.value = {
      sessionId: session.id,
      kind: reason.kind,
      id: reason.id,
      focusComposer: options.focusComposer,
    }
    return true
  }
  const existing = list.sessionAt(ref.path)
  const inTab = existing && chats.getSession(existing.id)
  if (!inTab && !chats.canCreateTab && !(await chooseTab())) return false
  const file = GlobalStore.getInstance().app.vault.getAbstractFileByPath(ref.path)
  if (!(file instanceof TFile)) {
    list.deleted(row.key)
    new Notice(t('streamB.conversationIsNoLongerAvailable.67047f'))
    return false
  }
  const presentationCurrent = chats.fileOpenGuard(file)
  chats.openingSelection.value = true
  try {
    if (ref.commentId) {
      if (!(await CommentService.getInstance().revealForAttention(file, presentationCurrent)))
        return false
    } else {
      await chats.openChatFile(file, presentationCurrent)
      await chats.revealSidebar({ focus: false, current: presentationCurrent })
    }
    const session = chats.activeSession.value
    if (
      !chats.isForegroundPresentation(presentationCurrent) ||
      !session ||
      session.currentChatFile.value?.path !== ref.path
    )
      return false
    await list.updateFile(file)
    if (!session.isMidTurn && !session.attentionBusy)
      await session.reconcileForSelectionReturn(presentationCurrent)
    if (
      !chats.isForegroundPresentation(presentationCurrent) ||
      chats.activeSession.value !== session
    )
      return false
    const current = list.liveRow(session)
    if (current?.uncertain) new Notice(t('streamB.couldNotConfirmTheCurrentStatusOpened.254502'))
    // A foreground opening acknowledges saved failures only, never questions or tools.
    await list.markChatSeen(session)
    if (
      !chats.isForegroundPresentation(presentationCurrent) ||
      chats.activeSession.value !== session
    )
      return false
    // Missing index evidence is not recreated into the conversation.
    if (reason.kind !== 'error' && !current?.reasons.some((r) => r.id === reason.id))
      new Notice(t('streamB.alreadyAnsweredOrRequestNoLongerActive.c589fa'))
    const target =
      reason.target ||
      (reason.kind === 'approval'
        ? session.allMessages.value.find((m) => m.toolCallId === reason.id)?.id
        : undefined)
    if (target && (reason.kind === 'running' || !current?.reasons.some((r) => r.id === reason.id)))
      chats.pendingReveal.value = target
    chats.pendingAttentionReveal.value = {
      sessionId: session.id,
      kind: reason.kind,
      id: reason.id,
      focusComposer: options.focusComposer,
    }
    return true
  } finally {
    chats.openingSelection.value = false
  }
}
function chooseTab(): Promise<boolean> {
  const chats = ChatService.getInstance()
  return chooseAttentionTab(
    GlobalStore.getInstance().app,
    chats.tabOrder.value.map((id) => {
      const local = chats.getSession(id)
      const last = local?.messages.value.at(-1)
      return {
        id,
        label: chats.getPresentation(id)?.label.value || t('streamB.chat.460b3a'),
        waiting:
          !!local && (local.pendingToolCalls.value.length > 0 || !!local.pendingQuestions.value),
        background: hasActiveChatBackground(
          local?.delegationParentId,
          local?.currentChatFile.value?.path
        ),
        working: !!local?.isStreaming.value,
        at: last?.timestamp,
      }
    }),
    (id) => chats.closeTab(id)
  )
}
