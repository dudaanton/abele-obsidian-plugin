import { type Ref, type ShallowRef, shallowRef, ref } from 'vue'
import type { TFile } from 'obsidian'
import { nanoid } from 'nanoid'
import { UiError, uiMessage } from '@/i18n/streamBErrors'
import { GlobalStore } from '@/stores/GlobalStore'
import type {
  RevisionPorts,
  ChatRevision,
  ChatSelectionSnapshot,
  ChatAnchor,
  RevisionReference,
} from '@/selection/types'
import { sameRevision } from '@/selection/revisionMapping'
import { type HighlightColor, HIGHLIGHT_COLORS } from '@/reader/highlights'
import {
  type ChatLogWriter,
  type ChatSnapshot,
  parseChat,
  serializeChat,
  type ParsedChat,
} from '../ChatLog'
import type { ChatMessage } from '../types'
import type { SessionKind } from '../ChatSession'
import {
  type ChatBindingRecovery,
  prepareSelectionRevision,
  ensureCapturedAnchor,
} from '../chatAnchorStore'
import { compatibleReplyHistory, type ReplyHighlight, undoRevision } from '../replyAnnotations'
import {
  type BindingState,
  type BindingStateChange,
  BindingWriteFailure,
} from '../chatBindingWrite'
import { readChat, deferRecovery, inspectMainChat } from '../chatCopy'
import { leftPaths, movedPath, type PathRename } from '../noteRenames'
import { ChatStorage } from '../ChatStorage'
import { canClaimDelegationIdentity, claimDelegationIdentity } from '../delegationIdentity'
import { CommentService } from '../CommentService'
import type { ChatPersistence } from './ChatPersistence'
import type { ChatTranscript } from './ChatTranscript'

/** What a checked rewrite needs: the writer it queues in, and the state that would make it stale. */
export interface ReplyEditsHost {
  /** The conversation must not be edited from outside. */
  readonly isMidTurn: boolean
  /** Something is running that a message sent now would land in the middle of. */
  readonly isBusy: boolean
  /** The chat is being carried between the margin and a tab. */
  readonly moving: Ref<boolean>
  markDirty(): void
  drainQueue(): Promise<void>
  ensureCompleteHistory(): Promise<void>
  /** The file this chat is saved in; null until its first save. */
  readonly currentChatFile: ShallowRef<TFile | null>
  readonly log: ChatLogWriter
  flush(): Promise<void>
  /** Everything the file holds, as of now. */
  snapshot(): ChatSnapshot
  findMessage(id: string): ChatMessage | undefined
  /** Durable identity written into the file. */
  chatIdentity: string | undefined
  /** Moves whenever the conversation is replaced: cleared, reopened. */
  readonly generation: number
  /** Set once the chat is torn down; nothing may be published after it. */
  readonly destroyed: boolean
  readonly kind: SessionKind
  ensureModelHistory(interactive?: boolean): Promise<void>
  /** Durable identity, once this file is known to own it. */
  readonly delegationParentId: string | undefined
  bindLocalNodeActionModes(identity: string): void
  writeNow(): Promise<void>
  /** The chat's file as it is on disk now. */
  readChatFile(file: TFile): Promise<string>
  /** Counts every local change; a reader that saw another value has a stale picture. */
  localRevision: number
  dirty: boolean
  readonly persistence: Pick<ChatPersistence, 'writing' | 'holdWriter'>
}

/**
 * Changes to messages that are already saved: revisions, highlights, selection anchors, card
 * bindings and the durable chat identity.
 *
 * Each one is a checked rewrite of the file, serialized with ordinary saves, and is published in
 * memory only after the disk has it.
 */
export class ChatReplyEdits {
  readonly bindingRecoveries = shallowRef<ChatBindingRecovery[]>([])
  bindingWriteBlocked = false
  /** A link write that may have landed. What of it the file shows is not to be written over. */
  uncertainBinding: ChatMessage | null = null
  /** Serializes owner changes with normal saves, publishing only after durable success. */
  private readonly replyChangingState = ref(false)
  private replyDeciding = false

  constructor(
    private readonly host: ReplyEditsHost,
    private readonly transcript: ChatTranscript
  ) {}

  get bindingRecovery(): ChatBindingRecovery[] | undefined {
    return this.bindingRecoveries.value.length ? this.bindingRecoveries.value : undefined
  }

  set bindingRecovery(value: ChatBindingRecovery[] | undefined) {
    this.bindingRecoveries.value = value ?? []
  }

  get replyChanging(): boolean {
    return this.replyChangingState.value
  }

  set replyChanging(value: boolean) {
    this.replyChangingState.value = value
  }

  async changeReply(id: string, change: (message: ChatMessage) => ChatMessage): Promise<void> {
    if (this.host.isMidTurn || this.host.isBusy || this.host.moving.value)
      throw new UiError(uiMessage('streamBError.854a5410e5'))
    try {
      await this.writeReplyChange(id, change)
    } finally {
      this.host
        .drainQueue()
        .catch((error) => console.error('[Abele] Queued message not sent', error))
    }
  }

  /**
   * Writes a changed reply and the history the model reads from it in one write. The caller
   * owns the moment: the person between turns, or the interceptor inside the turn it checks.
   */
  async writeReplyChange(id: string, change: (message: ChatMessage) => ChatMessage): Promise<void> {
    if (this.transcript.displayPages) await this.host.ensureCompleteHistory()
    this.replyChanging = true
    try {
      const file = this.host.currentChatFile.value
      if (!file) throw new UiError(uiMessage('streamBError.3865c0186d'))
      while (this.host.persistence.writing) await this.host.persistence.writing
      if (!this.host.log.matches(parseChat(await this.host.readChatFile(file))))
        throw new UiError(uiMessage('streamBError.c85c1160fb'))
      await this.host.flush()
      while (this.host.persistence.writing) await this.host.persistence.writing
      const before = this.transcript.allChatMessages.find((m) => m.id === id)
      if (!before) throw new UiError(uiMessage('streamBError.3865c0186d'))
      const after = change(before)
      const snapshot = this.host.snapshot()
      const messages = snapshot.messages.map((m) => (m.id === id ? after : m))
      const internalMessages =
        before.content !== after.content && after.revisions?.length
          ? compatibleReplyHistory(messages, snapshot.internalMessages)
          : snapshot.internalMessages
      const operation = this.rewriteReply(file, {
        ...snapshot,
        messages,
        internalMessages,
      })
      this.host.persistence.writing = operation.then(
        (): void => {},
        (): void => {}
      )
      try {
        await operation
        this.transcript.allInternalMessages = internalMessages
        this.transcript.updateChatMessage(
          (m) => m.id === id,
          () => after
        )
      } finally {
        this.host.persistence.writing = null
      }
    } finally {
      this.replyChanging = false
    }
  }

  /**
   * Highlights do not edit conversation or provider history. Reserve the normal writer for
   * the entire read/check/write/publication, but let the agent keep producing events. Publish
   * only the marks after success: replacing the captured message array would lose those events.
   * The streaming answer is not a stored message until message_end; only stored replies count.
   */
  private async changeReplyHighlights(
    id: string,
    change: (marks: ReplyHighlight[]) => ReplyHighlight[]
  ): Promise<void> {
    while (this.host.persistence.writing) await this.host.persistence.writing
    if (this.replyChanging || this.host.moving.value)
      throw new UiError(uiMessage('streamBError.c5908dd3f8'))
    const file = this.host.currentChatFile.value
    if (!file) throw new UiError(uiMessage('streamBError.3865c0186d'))
    const operation = Promise.resolve().then(async () => {
      const before = this.transcript.allChatMessages.find((m) => m.id === id)
      if (!before || before.role !== 'assistant' || before.draft)
        throw new UiError(uiMessage('streamBError.8d825ed127'))
      const highlights = change(before.highlights ?? [])
      const snapshot = this.host.snapshot()
      // Internal records are appended in place by the running turn; freeze this write's cut.
      const internalMessages = [...snapshot.internalMessages]
      const messages = snapshot.messages.map((m) => (m.id === id ? { ...m, highlights } : m))
      await this.rewriteReply(file, { ...snapshot, messages, internalMessages })
      this.transcript.updateChatMessage(
        (m) => m.id === id,
        (m) => ({ ...m, highlights })
      )
    })
    await this.host.persistence.holdWriter(operation)
  }

  /**
   * Durable revision preparation precedes capture. The projector is injected: rendered offsets
   * cannot be obtained by treating Markdown as plain text. No ids are exposed before success.
   */
  async ensureSelectionRevision(id: string, ports: RevisionPorts): Promise<ChatRevision> {
    const captured = this.host.findMessage(id)
    return this.changeSelectionAnnotations(id, ports.nextId, (message, chatId) => {
      if (
        !captured ||
        captured.content !== message.content ||
        captured.revisions !== message.revisions ||
        (captured.selection && captured.selection.revisionId !== message.selection?.revisionId)
      )
        throw new UiError(uiMessage('streamBError.e6d5371478'))
      const { selection, revision } = prepareSelectionRevision(message, chatId, ports)
      return { selection, result: revision }
    })
  }

  /** A return address is safe to expose only after this checked, serialized write succeeds. */
  async ensureChatAnchor(snapshot: ChatSelectionSnapshot, nextId = nanoid): Promise<ChatAnchor> {
    return this.changeSelectionAnnotations(snapshot.source.messageId, nextId, (message, chatId) => {
      const { selection, anchor } = ensureCapturedAnchor(message, chatId, snapshot, nextId)
      if (
        this.transcript.allChatMessages.some(
          (m) => m.id !== message.id && m.selection?.anchors.some((item) => item.id === anchor.id)
        )
      )
        throw new UiError(uiMessage('streamBError.9ed6e7f6a7'))
      return { selection, result: anchor }
    })
  }

  async getAnchor(chatId: string, anchorId: string): Promise<ChatAnchor | undefined> {
    if (this.transcript.displayPages) await this.host.ensureCompleteHistory()
    if (chatId !== this.host.chatIdentity) return undefined
    return this.transcript.allChatMessages
      .flatMap((message) => message.selection?.anchors ?? [])
      .find((anchor) => anchor.id === anchorId)
  }

  async getRevision(reference: RevisionReference): Promise<ChatRevision | undefined> {
    if (this.transcript.displayPages) await this.host.ensureCompleteHistory()
    if (reference.chatId !== this.host.chatIdentity) return undefined
    return this.host
      .findMessage(reference.messageId)
      ?.selection?.versions.find((revision) => sameRevision(revision.reference, reference))
  }

  /**
   * Annotation-only writes own the same writer as saves/highlights, but never freeze the turn.
   * Publish only selection metadata, not the captured tree or internal array: events can arrive
   * while IO is pending. A draft/streaming bubble has no stable saved target to annotate.
   */
  private async changeSelectionAnnotations<T>(
    id: string,
    nextId: () => string,
    change: (
      message: ChatMessage,
      chatId: string
    ) => {
      selection: NonNullable<ChatMessage['selection']>
      result: T
    }
  ): Promise<T> {
    if (this.transcript.displayPages) await this.host.ensureCompleteHistory()
    const generation = this.host.generation
    while (this.host.persistence.writing) await this.host.persistence.writing
    const file = this.host.currentChatFile.value
    const check = () => {
      if (
        this.host.destroyed ||
        generation !== this.host.generation ||
        this.host.currentChatFile.value !== file
      )
        throw new UiError(uiMessage('streamBError.392bcbe1e7'))
    }
    check()
    if (this.replyChanging || this.host.moving.value || this.host.kind === 'run')
      throw new UiError(uiMessage('streamBError.a2091f71aa'))
    if (!file) throw new UiError(uiMessage('streamBError.0d2f0c2bed'))
    const operation = Promise.resolve().then(async () => {
      check()
      const message = this.host.findMessage(id)
      if (!message || message.draft || (message.role !== 'user' && message.role !== 'assistant'))
        throw new UiError(uiMessage('streamBError.36e8bead5c'))
      const chatId = this.host.chatIdentity ?? nextId()
      const { selection, result } = change(message, chatId)
      const snapshot = this.host.snapshot()
      await this.rewriteReply(
        file,
        {
          ...snapshot,
          metadata: { ...snapshot.metadata, chatId },
          messages: snapshot.messages.map((m) => (m.id === id ? { ...m, selection } : m)),
          internalMessages: [...snapshot.internalMessages],
        },
        check
      )
      check()
      this.host.chatIdentity = chatId
      this.transcript.updateChatMessage(
        (m) => m.id === id,
        (m) => ({ ...m, selection })
      )
      return result
    })
    return this.host.persistence.holdWriter(operation)
  }

  bindingState(): BindingState {
    return { messages: this.transcript.allMessages.value, recovery: this.bindingRecoveries.value }
  }

  /** Binding intent and decoration share the serialized writer; only owned fields publish. */
  async changeBindings<T>(
    change: (state: BindingState) => Promise<BindingStateChange<T>>
  ): Promise<T> {
    if (this.transcript.displayPages) await this.host.ensureCompleteHistory()
    const generation = this.host.generation
    const file = this.host.currentChatFile.value
    while (this.host.persistence.writing) await this.host.persistence.writing
    const check = () => {
      if (
        !file ||
        this.host.destroyed ||
        generation !== this.host.generation ||
        file !== this.host.currentChatFile.value ||
        this.replyChanging ||
        this.host.moving.value ||
        this.host.kind === 'run'
      )
        throw new UiError(uiMessage('streamBError.eda0e6622d'))
    }
    let attempted = false
    let proposed: ChatMessage | undefined
    const operation = Promise.resolve().then(async () => {
      check()
      const changed = await change(this.bindingState())
      proposed = changed.message
      check()
      const snapshot = this.host.snapshot()
      await this.rewriteReply(
        file,
        {
          ...snapshot,
          metadata: { ...snapshot.metadata, bindingRecovery: changed.recovery },
          messages: snapshot.messages.map((m) =>
            m.id === changed.message?.id ? changed.message : m
          ),
          internalMessages: [...snapshot.internalMessages],
        },
        check,
        () => {
          attempted = true
        }
      )
      check()
      this.bindingRecovery = changed.recovery
      if (changed.message)
        this.transcript.updateChatMessage(
          (m) => m.id === changed.message.id,
          (m) => ({
            ...m,
            content: changed.message.content,
            selection: changed.message.selection,
            decorationOperations: changed.message.decorationOperations,
          })
        )
      return changed.result
    })
    this.host.persistence.writing = operation.then(
      (): void => {},
      (): void => {}
    )
    try {
      return await operation
    } catch (error) {
      if (attempted) {
        this.bindingWriteBlocked = true
        this.uncertainBinding = proposed ?? null
      }
      throw new BindingWriteFailure(attempted, error)
    } finally {
      this.host.persistence.writing = null
    }
  }

  /** Settlement is by atomic operation IDs in a valid log, never by matching message text. */
  async inspectBindingWrite(operationId: string): Promise<boolean> {
    const file = this.host.currentChatFile.value
    if (!file) return false
    const loaded = await readChat(GlobalStore.getInstance().app, file)
    if (loaded.damaged || loaded.torn || loaded.metadata?.chatId !== this.host.chatIdentity)
      return false
    const message = loaded.messages.find((m) =>
      m.decorationOperations?.some((op) => op.id === operationId)
    )
    if (!message) return false
    this.host.log.adopt(loaded)
    this.bindingRecovery = loaded.metadata?.bindingRecovery
    this.transcript.updateChatMessage(
      (m) => m.id === message.id,
      (m) => ({
        ...m,
        content: message.content,
        selection: message.selection,
        decorationOperations: message.decorationOperations,
      })
    )
    this.bindingWriteBlocked = false
    return true
  }

  /** Allocate the existing chat identity durably before an owner binds node authority.
   * Reopening/renaming keeps it; the ordinary chat-copy path allocates its own identity.
   */
  async ensureDelegationParentId(): Promise<string> {
    while (this.host.persistence.writing) await this.host.persistence.writing
    if (this.transcript.displayPages) await this.host.ensureModelHistory(false)
    // Another save may have begun while that was loading.
    while (this.host.persistence.writing) await this.host.persistence.writing
    if (this.host.delegationParentId) {
      this.host.bindLocalNodeActionModes(this.host.delegationParentId)
      return this.host.delegationParentId
    }
    const file = this.host.currentChatFile.value
    const generation = this.host.generation
    if (!file || this.host.kind === 'run') throw new UiError(uiMessage('streamBError.c93dfca065'))
    const check = () => {
      if (
        this.host.destroyed ||
        generation !== this.host.generation ||
        this.host.currentChatFile.value !== file
      )
        throw new UiError(uiMessage('streamBError.132388cd4d'))
    }
    check()
    const operation = Promise.resolve().then(async () => {
      check()
      const existing = this.host.chatIdentity
      let chatId: string = crypto.randomUUID()
      // An older identity may predate the device-local owner binding. Never adopt
      // ambiguous file metadata: two physical files cannot claim one parent grant.
      if (existing) {
        const files = GlobalStore.getInstance()
          .app.vault.getFiles()
          .filter((candidate) => candidate.extension === 'abchat' && candidate.path !== file.path)
        let duplicated = false
        for (const candidate of files) {
          if (await deferRecovery(GlobalStore.getInstance().app, candidate)) {
            duplicated = true
            break
          }
          const loaded = await ChatStorage.getInstance()
            .loadChat(candidate)
            .catch((): null => null)
          if (loaded?.metadata?.chatId === existing) {
            duplicated = true
            break
          }
        }
        check()
        if (!duplicated && canClaimDelegationIdentity(existing, file.path)) {
          // A trigger may already have allocated an in-memory identity. Publish it
          // to the transcript before binding node authority to it.
          const saved = this.transcript.displayPages?.phone
            ? this.transcript.displayPages.snapshot
            : await ChatStorage.getInstance().loadChat(file)
          check()
          if (saved.metadata?.chatId === existing && claimDelegationIdentity(existing, file.path)) {
            this.host.bindLocalNodeActionModes(existing)
            return existing
          }
          if (canClaimDelegationIdentity(existing, file.path)) chatId = existing
        }
      }
      if (this.transcript.displayPages?.phone) {
        this.host.chatIdentity = chatId
        try {
          await this.host.writeNow()
        } catch (error) {
          this.host.chatIdentity = existing
          throw error
        }
      } else {
        const snapshot = this.host.snapshot()
        await this.rewriteReply(
          file,
          {
            ...snapshot,
            metadata: { ...snapshot.metadata, chatId },
            internalMessages: [...snapshot.internalMessages],
          },
          check
        )
      }
      check()
      if (!claimDelegationIdentity(chatId, file.path))
        throw new UiError(uiMessage('streamBError.132388cd4d'))
      this.host.bindLocalNodeActionModes(chatId)
      this.host.chatIdentity = chatId
      return chatId
    })
    return this.host.persistence.holdWriter(operation)
  }

  /** Protected owner edits share one external-change guard and persistence recovery path. */
  private async rewriteReply(
    file: TFile,
    snapshot: ChatSnapshot,
    check?: () => void,
    onAttempt?: () => void
  ): Promise<void> {
    if (this.bindingWriteBlocked) throw new UiError(uiMessage('streamBError.7d35f0db1e'))
    this.host.localRevision++
    const written = serializeChat(snapshot)
    const { app } = GlobalStore.getInstance()
    let before: ParsedChat | undefined
    try {
      await ChatStorage.getInstance().rewriteDiscussion(
        file,
        written,
        (content) => {
          check?.()
          const parsed = parseChat(content)
          if (!this.host.log.matches(parsed))
            throw new UiError(uiMessage('streamBError.c85c1160fb'))
          before = parsed
          onAttempt?.()
        },
        Boolean(onAttempt)
      )
    } catch (err) {
      if (before) {
        // Inspect the main file without consuming the recovery copy. A valid
        // prefix with missing records needs a full save from the live session.
        this.host.dirty = true
        const recovered = await inspectMainChat(app, file).catch((): null => null)
        // It may have landed all the same. Whoever asked publishes it then, or the next save would
        // write the chat as it is held here over it. A link has its own way to find that out.
        if (recovered && !onAttempt && this.landed(snapshot, recovered)) {
          console.warn('[Abele] A reply change reached the file though its write failed', err)
          this.host.log.adopt(parseChat(written))
          this.host.log.interrupted()
          this.host.markDirty()
          return
        }
        if (
          recovered &&
          recovered.messages.length >= before.messages.length &&
          recovered.internalMessages.length >= before.internalMessages.length
        )
          this.host.log.adopt(recovered)
        else this.host.log.forget()
        // Nothing else may be said in the chat for hours: that save does not wait for it.
        this.host.markDirty()
      }
      throw err
    } finally {
      this.host.localRevision++
    }
    this.host.log.adopt(parseChat(written))
  }

  /** Whether a file has everything a rewrite was to change in the conversation held here. */
  private landed(snapshot: ChatSnapshot, disk: ParsedChat): boolean {
    if (disk.metadata?.chatId !== snapshot.metadata.chatId) return false
    const held = new Set(this.transcript.allChatMessages)
    const there = new Map(disk.messages.map((message) => [message.id, message]))
    return snapshot.messages.every(
      (message) =>
        held.has(message) || JSON.stringify(there.get(message.id)) === JSON.stringify(message)
    )
  }

  async highlightReply(
    id: string,
    quote: string,
    start: number,
    color: HighlightColor = 'yellow'
  ): Promise<void> {
    if (!quote.trim() || !Number.isInteger(start) || start < 0 || !HIGHLIGHT_COLORS.includes(color))
      throw new UiError(uiMessage('streamBError.e0774494e5'))
    await this.changeReplyHighlights(id, (marks) => {
      const kept = marks.filter((h) => h.quote !== quote || h.start !== start)
      return [...kept, { id: nanoid(), quote, start, color }]
    })
  }

  async recolorReplyHighlight(id: string, highlight: string, color: HighlightColor): Promise<void> {
    if (!HIGHLIGHT_COLORS.includes(color)) throw new UiError(uiMessage('streamBError.5d1f47524d'))
    await this.changeReplyHighlights(id, (marks) => {
      if (!marks.some((h) => h.id === highlight))
        throw new UiError(uiMessage('streamBError.218b14f26c'))
      return marks.map((h) => (h.id === highlight ? { ...h, color } : h))
    })
  }

  async removeReplyHighlight(id: string, highlight: string): Promise<void> {
    await this.changeReplyHighlights(id, (marks) => marks.filter((h) => h.id !== highlight))
  }

  async undoReplyRevision(id: string): Promise<void> {
    await this.changeReply(id, (message) => undoRevision(message, Date.now()))
  }

  /** Path-only maintenance; safe during a turn and written by this session's usual writer. */
  followReplyProposalRenames(renames: readonly PathRename[]): boolean {
    const left = leftPaths(renames)
    let changed = false
    this.transcript.allChatMessages = this.transcript.allChatMessages.map((message) => {
      const proposal = message.replyProposal
      if (!proposal || !left.has(proposal.parent)) return message
      changed = true
      return {
        ...message,
        replyProposal: { ...proposal, parent: movedPath(proposal.parent, renames) },
      }
    })
    if (changed) this.transcript.updateVisibleMessages()
    return changed
  }

  async decideReplyProposal(id: string, accept: boolean): Promise<void> {
    if (this.replyDeciding || this.host.isMidTurn || this.host.isBusy)
      throw new UiError(uiMessage('streamBError.9b77d73c1b'))
    let proposal = this.transcript.allChatMessages.find((m) => m.id === id)?.replyProposal
    if (proposal?.status === 'accepted' && !accept)
      throw new UiError(uiMessage('streamBError.9390b6928f'))
    const resumable = proposal?.status === 'accepted' && proposal.application === 'pending'
    if (!proposal || (proposal.status !== 'pending' && !resumable))
      throw new UiError(uiMessage('streamBError.879f176aec'))
    this.replyDeciding = true
    try {
      // Commit the owner decision first under the child file's compare-and-swap guard.
      // A stale Reject or a failed decision write must never touch the parent. Two vault
      // files cannot be atomically committed, so application is an explicit recoverable
      // checkpoint; after durable Accept, Reject is no longer a valid transition.
      await this.changeReply(id, (message) => ({
        ...message,
        replyProposal: {
          ...proposal,
          status: accept ? 'accepted' : 'rejected',
          application: accept ? 'pending' : undefined,
        },
      }))
      if (!accept) return
      proposal = this.transcript.allChatMessages.find((m) => m.id === id).replyProposal!
      await CommentService.getInstance().acceptReplyProposal({ ...proposal, status: 'pending' })
      await this.changeReply(id, (message) => ({
        ...message,
        replyProposal: { ...proposal, application: 'done' },
      }))
    } finally {
      this.replyDeciding = false
    }
  }
}
