import { TFile } from 'obsidian'
import { UiError, uiMessage } from '@/i18n/streamBErrors'
import { GlobalStore } from '@/stores/GlobalStore'
import { parseChat, parseChatMetadata, serializeChat, serializeMetadata } from '../ChatLog'
import { deferChat, requireSmallChat } from '../chatReadPolicy'
import type { ChatSession } from '../ChatSession'
import { ChatStorage } from '../ChatStorage'
import type { CommentService } from '../CommentService'
import { hasNodeScope, NodeScopeEntriesSchema } from '../nodeScope'
import { acceptRevision, compatibleReplyHistory, type ReplyProposal } from '../replyAnnotations'
import { inheritObsidianChatNodeAccess } from '../tools/node/owner'
import type { ChatMessage, MessageComment } from '../types'

/**
 * The chats comments hang from: the answers, comment lists and node access kept in a parent's
 * file rather than in the comment's own.
 *
 * Whoever has the parent open is asked first and does the writing, one writer per file. Only a
 * chat nobody has open is read or changed on disk, and no session is made for it.
 */
export class ParentChats {
  constructor(private readonly host: Pick<CommentService, 'getSessionByFile' | 'readChatFile'>) {}

  /**
   * Takes a comment off the chat it was asked in. The chat's session writes it when one has
   * it open — one writer per file — and otherwise the metadata is appended, as a rename does.
   */
  async dropComment(chatPath: string, id: string): Promise<void> {
    const open = this.host.getSessionByFile(chatPath)
    if (open) {
      await open.removeMessageComment(id)
      return
    }

    const { app } = GlobalStore.getInstance()
    const chat = app.vault.getAbstractFileByPath(chatPath)
    if (!(chat instanceof TFile)) return
    await ChatStorage.getInstance().transformDiscussion(chat, (content) => {
      const metadata = parseChatMetadata(content)
      if (!metadata?.comments?.some((comment) => comment.id === id)) return content
      const comments = metadata.comments.filter((comment) => comment.id !== id)
      return (
        content +
        serializeMetadata(
          { ...metadata, comments: comments.length ? comments : undefined },
          metadata
        )
      )
    })
  }

  /** The comments asked on a chat's answers, from its session or its file. */
  async commentsOn(chatPath: string): Promise<MessageComment[]> {
    const open = this.host.getSessionByFile(chatPath)
    let comments = open?.messageComments.value
    if (!comments) {
      const { app } = GlobalStore.getInstance()
      const chat = app.vault.getAbstractFileByPath(chatPath)
      if (chat instanceof TFile) requireSmallChat(chat)
      comments =
        chat instanceof TFile
          ? (parseChatMetadata(await this.host.readChatFile(chat))?.comments ?? [])
          : []
    }
    return comments
  }

  /** Read through the owner when open; never create a second writer on a parent file. */
  async readReply(path: string, id: string): Promise<ChatMessage> {
    const live = this.host.getSessionByFile(path)
    if (live) {
      const message = live.allMessages.value.find((m) => m.id === id)
      if (message) return message
    }
    const { app } = GlobalStore.getInstance()
    const file = app.vault.getAbstractFileByPath(path)
    if (!(file instanceof TFile) || file.extension !== 'abchat')
      throw new UiError(uiMessage('streamBError.774edb1289'))
    requireSmallChat(file)
    const parsed = parseChat(await this.host.readChatFile(file))
    const message =
      parsed.metadata?.type === 'abele-chat' && parsed.messages.find((m) => m.id === id)
    if (!message) throw new UiError(uiMessage('streamBError.d7e135b1f7'))
    return message
  }

  /** The selection offset lives in the parent, beside the comment's message id. */
  async replyCommentStart(path: string, commentId: string): Promise<number> {
    const live = this.host.getSessionByFile(path)
    let comments = live?.messageComments.value
    if (!comments) {
      const { app } = GlobalStore.getInstance()
      const file = app.vault.getAbstractFileByPath(path)
      if (file instanceof TFile) requireSmallChat(file)
      if (file instanceof TFile)
        comments = parseChatMetadata(await this.host.readChatFile(file))?.comments
    }
    const start = comments?.find((comment) => comment.id === commentId)?.start
    if (start === undefined) throw new UiError(uiMessage('streamBError.7190d9a20e'))
    return start
  }

  /** Owner action only. The proposal tool has no path into this method. */
  async acceptReplyProposal(proposal: ReplyProposal): Promise<void> {
    const change = (message: ChatMessage): ChatMessage => {
      // Recovery after a parent write succeeded but recording the child decision failed.
      // An accepted version stays accepted even after undo; replay must never reapply it.
      if (message.revisions?.some((revision) => revision.proposal === proposal.id)) return message
      return acceptRevision(message, proposal, Date.now())
    }
    const live = this.host.getSessionByFile(proposal.parent)
    if (live) {
      await live.changeReply(proposal.message, change)
      return
    }
    const { app } = GlobalStore.getInstance()
    const file = app.vault.getAbstractFileByPath(proposal.parent)
    if (!(file instanceof TFile) || file.extension !== 'abchat')
      throw new UiError(uiMessage('streamBError.774edb1289'))
    const checkOwner = () => {
      // A tab opened during the read: it owns this file now. Retrying goes through that owner.
      if (this.host.getSessionByFile(proposal.parent))
        throw new UiError(uiMessage('streamBError.e5ad2cbf8c'))
    }
    await ChatStorage.getInstance().transformDiscussion(
      file,
      (content) => {
        const parsed = parseChat(content)
        if (parsed.metadata?.type !== 'abele-chat')
          throw new UiError(uiMessage('streamBError.774edb1289'))
        const message = parsed.messages.find((m) => m.id === proposal.message)
        if (!message) throw new UiError(uiMessage('streamBError.d7e135b1f7'))
        const after = change(message)
        const messages = parsed.messages.map((m) => (m.id === message.id ? after : m))
        return serializeChat({
          ...parsed,
          metadata: parsed.metadata,
          messages,
          internalMessages: compatibleReplyHistory(messages, parsed.internalMessages),
        })
      },
      checkOwner
    )
  }

  /** Fill only an unset child scope. Read ancestors without creating additional writers. */
  async inheritNodeScope(session: ChatSession): Promise<void> {
    if (
      hasNodeScope(session) ||
      session.isMidTurn ||
      session.isExecutingTool.value ||
      session.retrying.value !== null ||
      session.moving.value
    )
      return
    const own = session.currentChatFile.value
    const anchor = session.anchor.value
    const version = session.conversationVersion.value
    if (!own || !anchor) return
    const { app } = GlobalStore.getInstance()
    const seen = new Set([own.path])
    let path = anchor.note
    for (let depth = 0; depth < 32 && !seen.has(path); depth++) {
      seen.add(path)
      const live = this.host.getSessionByFile(path)
      const file = app.vault.getAbstractFileByPath(path)
      if (!(file instanceof TFile) || file.extension !== 'abchat') return
      if (!live && deferChat(file)) return
      const metadata = live ? undefined : parseChatMetadata(await this.host.readChatFile(file))
      if (!live && metadata?.type !== 'abele-chat') return
      const overrides = live?.overrides.value ?? metadata?.overrides
      if (overrides && Object.hasOwn(overrides, 'nodeScope')) {
        const parsed = NodeScopeEntriesSchema.safeParse(overrides.nodeScope)
        if (!parsed.success) return
        const scope = parsed.data
        if (!scope.length) return
        if (
          session.isDestroyed ||
          session.currentChatFile.value !== own ||
          session.anchor.value !== anchor ||
          session.conversationVersion.value !== version ||
          hasNodeScope(session) ||
          session.isExecutingTool.value ||
          session.retrying.value !== null ||
          session.isMidTurn ||
          session.moving.value
        )
          return
        session.overrides.value = { ...session.overrides.value, nodeScope: scope }
        await session.saveForRelease()
        const parentIdentity = live?.nodeScopeIdentity ?? metadata?.chatId
        if (parentIdentity && scope.length)
          await inheritObsidianChatNodeAccess(session, parentIdentity)
        return
      }
      const parent = live?.anchor.value ?? metadata?.anchor
      if (!parent) return
      path = parent.note
    }
  }
}
