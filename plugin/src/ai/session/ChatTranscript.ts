import { type ShallowRef, ref, shallowRef } from 'vue'
import type { TFile } from 'obsidian'
import { type LocalAttention, mergeAttentionTruth } from '@/agents/attention'
import { agentText } from '@/i18n/streamBText'
import { UiError, uiMessage } from '@/i18n/streamBErrors'
import { ChatLogWriter } from '../ChatLog'
import type { Message } from '../client'
import type { ChatMessage } from '../types'
import type { OpenChatPages } from '../chatPages'
import { indexChatNavigation } from '../chatNavigationIndex'
import { restoreChatLetters } from '../chatLetterRecovery'
import { needsDesktop, confirmWholeChat } from '../phoneChatPages'
import { ChatStorage } from '../ChatStorage'
import { getPathToLeaf, getInternalMessagesForPath } from '../chatTree'
import { projectBranchCuts } from '../chatBranchCuts'
import { projectInterruptedTools } from '../client/toolInterruption'
import { ChatSummarizer } from '../ChatSummarizer'
import { projectBindingHistory } from '../chatBindingHistory'
import { projectReplyHistory } from '../replyAnnotations'
import type { ChatPersistence } from './ChatPersistence'
import type { ChatAttentionState } from './ChatAttentionState'

/** What the transcript asks of its chat: the file it was read from, and the state a full read refreshes. */
export interface TranscriptHost {
  /** Set once the chat is torn down; nothing may be published after it. */
  readonly destroyed: boolean
  log: ChatLogWriter
  ensureCompleteHistory(): Promise<void>
  /** The file this chat is saved in; null until its first save. */
  readonly currentChatFile: ShallowRef<TFile | null>
  readonly attention: ShallowRef<LocalAttention>
  readonly committedAttention: LocalAttention
  /** Counts every local change; a reader that saw another value has a stale picture. */
  localRevision: number
  readonly persistence: Pick<ChatPersistence, 'writing' | 'metadataIntent'>
  readonly attentionState: Pick<ChatAttentionState, 'committedAttention'>
}

/**
 * The conversation of one chat: the message tree people see, the history the model is sent, and the
 * part of both that is still on disk.
 *
 * It owns which branch is active and which archive pages are loaded. Everything else reads and
 * changes messages through it, so the visible refs, the navigation index and the local revision
 * always move together.
 */
export class ChatTranscript {
  allInternalMessages: Message[] = []
  allChatMessages: ChatMessage[] = []
  displayPages: OpenChatPages | null = null
  readonly archivedMessageCount = ref(0)
  // A result reconstructed from a public letter can sit in the middle of
  // private history. It is a projection, never a new row at the append cursor.
  private recoveredResults?: WeakSet<Message>
  /** Rows given a link to their message on opening, by what the file still has for them. */
  readonly rowNames = new WeakMap<Message, string>()
  savedPrivateCount = 0
  private modelLoading: Promise<void> | null = null
  private historyLoading: Promise<void> | null = null
  private pageLoading: Promise<number> | null = null
  private searchLoading: Promise<void> | null = null
  displayRevision = ''
  activeLeafId: string | null = null
  pendingBranchCut: string | undefined
  userMessageCount = 0
  // Reactive state for Vue components
  readonly messages = ref<ChatMessage[]>([])
  readonly allMessages = ref<ChatMessage[]>([])
  readonly hostRunRevision = ref(0)
  readonly navigationIndex = shallowRef<ReturnType<typeof indexChatNavigation> | null>(null)

  constructor(private readonly host: TranscriptHost) {}

  restorePageLetters(messages: ChatMessage[], history: Message[]) {
    const restored = restoreChatLetters(messages, history, agentText('chat.letterInterrupted'))
    if (restored.history.length !== history.length) {
      this.recoveredResults ??= new WeakSet<Message>()
      const recorded = new Set(history)
      for (const row of restored.history) if (!recorded.has(row)) this.recoveredResults.add(row)
    }
    return restored
  }

  recordedHistory() {
    const recovered = this.recoveredResults
    return recovered
      ? this.allInternalMessages.filter((row) => !recovered.has(row))
      : this.allInternalMessages
  }

  /** Fetch one older display page without decoding the model transcript. */
  async loadOlderPage(interactive = true): Promise<number> {
    if (this.searchLoading) {
      await this.searchLoading
      return 0
    }
    if (this.pageLoading) return this.pageLoading
    const pages = this.displayPages
    if (!pages?.remaining) return 0
    this.pageLoading = (async () => {
      const older = await pages.older()
      if (this.host.destroyed || this.displayPages !== pages) return 0
      if (pages.phone) {
        this.host.log.adoptArchived(older)
        const wake = pages.phone.updatedWake
        if (wake) {
          const index = older.findIndex((message) => message.id === wake.id)
          if (index >= 0) {
            older[index] = wake
            pages.phone.updatedWake = undefined
          }
        }
      }
      this.allChatMessages = [...older, ...this.allChatMessages]
      this.archivedMessageCount.value = pages.remaining
      this.updateVisibleMessages()
      return older.length
    })()
    try {
      return await this.pageLoading
    } catch (error) {
      console.debug('[Abele] Rebuilding an unavailable archived chat page', error)
      this.pageLoading = null
      if (!interactive || pages.phone) throw error
      const before = this.allChatMessages.length
      await this.host.ensureCompleteHistory()
      return this.allChatMessages.length - before
    } finally {
      this.pageLoading = null
    }
  }

  /** Search explicitly asks for the archive; opening the view does not. */
  async prepareHistorySearch(): Promise<void> {
    if (this.searchLoading) return this.searchLoading
    const pages = this.displayPages
    if (!pages?.remaining) return
    this.searchLoading = (async () => {
      await this.pageLoading
      const older: ChatMessage[][] = []
      try {
        while (pages.remaining && this.displayPages === pages && !this.host.destroyed)
          older.push(await pages.older(true))
      } finally {
        if (this.displayPages === pages && !this.host.destroyed) {
          const rows = older.reverse().flat()
          if (pages.phone) this.host.log.adoptArchived(rows)
          this.allChatMessages = [...rows, ...this.allChatMessages]
          this.archivedMessageCount.value = pages.remaining
          this.updateVisibleMessages()
        }
      }
    })()
    try {
      await this.searchLoading
    } catch (error) {
      console.debug('[Abele] Rebuilding unavailable chat search pages', error)
      this.searchLoading = null
      await this.host.ensureCompleteHistory()
    } finally {
      this.searchLoading = null
    }
  }

  /** The model's part of a paged phone chat; any other chat goes through its complete history. */
  async ensurePhoneModelHistory(interactive: boolean): Promise<void> {
    const pages = this.displayPages
    const phone = pages.phone
    if (phone.prepare) {
      if (this.modelLoading !== null) return this.modelLoading
      const prepare = phone.prepare.bind(phone)
      this.modelLoading = (async () => {
        const disk = await prepare((message: ChatMessage) => this.host.log.matchesPage(message))
        if (!disk.phone?.writable) needsDesktop()
        // Keep local dividers and injected instructions. Only the missing
        // private prefix and the authority to append come from the source.
        await this.host.log.adoptPageContext(disk.snapshot.internalMessages)
        await this.pageLoading
        await this.searchLoading
        if (this.host.destroyed || this.displayPages !== pages) needsDesktop()
        disk.phone.check()
        if (pages.remaining > disk.remaining) {
          const rows = disk.snapshot.messages.slice(0, pages.remaining - disk.remaining)
          this.host.log.adoptArchived(rows)
          this.allChatMessages = [...rows, ...this.allChatMessages]
          pages.remaining = disk.remaining
          this.archivedMessageCount.value = pages.remaining
          this.updateVisibleMessages()
        }
        disk.remaining = pages.remaining
        pages.older = async (search) => {
          const rows = await disk.older(search)
          pages.remaining = disk.remaining
          return rows
        }
        this.savedPrivateCount = disk.snapshot.internalMessages.length
        const restored = this.restorePageLetters(
          [...(disk.phone.earlier ?? []), ...this.allChatMessages],
          [...disk.snapshot.internalMessages, ...this.allInternalMessages]
        )
        this.allInternalMessages = restored.history
        this.userMessageCount =
          disk.phone.userCount ?? this.messages.value.filter((m) => m.role === 'user').length
        pages.phone = { ...disk.phone, cached: true }
      })()
      try {
        await this.modelLoading
      } catch (error) {
        if (!interactive || this.displayPages !== pages) throw error
        phone.check()
        await this.host.ensureCompleteHistory()
      } finally {
        this.modelLoading = null
      }
      return
    }
    if (!phone.writable) {
      if (interactive) return this.host.ensureCompleteHistory()
      needsDesktop()
    }
    phone.check()
  }

  /** No model action or rewrite may operate on a display-only slice. */
  async ensureCompleteHistory(): Promise<void> {
    if (this.historyLoading) return this.historyLoading
    const pages = this.displayPages
    const file = this.host.currentChatFile.value
    if (!pages || !file) return
    let barrier: Promise<void> | undefined
    this.historyLoading = (async () => {
      if (pages.phone) {
        await confirmWholeChat()
        await this.modelLoading?.catch(() => {})
        while (this.host.persistence.writing !== null) await this.host.persistence.writing
        pages.phone.check()
        if (this.host.destroyed || this.displayPages !== pages)
          throw new DOMException('Cancelled', 'AbortError')
        this.displayRevision = `${file.stat.mtime}:${file.stat.size}`
        // Serialize the transition with checkpoints, including saves requested
        // while the authoritative reader or the writer adoption yields.
        barrier = this.historyLoading.then(
          () => {},
          () => {}
        )
        this.host.persistence.writing = barrier
      }
      // Cache eviction can interrupt either reader; the authoritative reload repairs both.
      await this.pageLoading?.catch(() => {})
      await this.searchLoading?.catch(() => {})
      if (`${file.stat.mtime}:${file.stat.size}` !== this.displayRevision)
        throw new UiError(uiMessage('streamBError.c85c1160fb'))
      const complete = await ChatStorage.getInstance().loadChat(file)
      if (this.host.destroyed || this.displayPages !== pages) return
      if (`${file.stat.mtime}:${file.stat.size}` !== this.displayRevision)
        throw new UiError(uiMessage('streamBError.c85c1160fb'))
      pages.phone?.check()
      const next = pages.phone ? new ChatLogWriter() : this.host.log
      await next.adoptCooperatively(complete)
      if (this.host.destroyed || this.displayPages !== pages) return
      let merged: ChatMessage[]
      if (pages.phone) {
        const rows = this.host.log.mergePages(this.allChatMessages, complete.messages)
        if (!rows) throw new UiError(uiMessage('streamBError.c85c1160fb'))
        merged = rows
        this.host.log = next
      } else {
        const current = new Map(this.allChatMessages.map((message) => [message.id, message]))
        merged = complete.messages.map((message) => {
          const held = current.get(message.id)
          current.delete(message.id)
          return held ?? message
        })
        for (const message of current.values()) merged.push(message)
      }
      const letters = pages.phone
        ? this.restorePageLetters(merged, [
            ...complete.internalMessages,
            ...this.recordedHistory().slice(this.savedPrivateCount),
          ])
        : this.restorePageLetters(merged, [
            ...complete.internalMessages,
            ...this.allInternalMessages,
          ])
      this.allChatMessages = letters.messages
      this.allInternalMessages = letters.history
      this.host.attentionState.committedAttention = complete.metadata?.attention ?? {}
      this.host.attention.value = mergeAttentionTruth(
        this.host.attention.value,
        this.host.committedAttention
      )
      this.displayPages = null
      this.archivedMessageCount.value = 0
      this.updateVisibleMessages()
      this.userMessageCount = this.allChatMessages.filter(
        (message) => message.role === 'user'
      ).length
    })()
    try {
      await this.historyLoading
    } finally {
      if (barrier && this.host.persistence.writing === barrier) this.host.persistence.writing = null
      this.historyLoading = null
    }
  }

  appendChatMessage(msg: ChatMessage): void {
    this.host.localRevision++
    msg.parentId = this.activeLeafId || undefined
    if (this.pendingBranchCut) {
      if (msg.parentId !== this.pendingBranchCut)
        throw new UiError(uiMessage('streamBError.cf2e4ddaac'))
      msg.branchCutAfter = this.pendingBranchCut
      this.pendingBranchCut = undefined
    }
    this.allChatMessages.push(msg)
    this.activeLeafId = msg.id
    if (msg.role !== 'system') this.host.persistence.metadataIntent.noteBranch()
  }

  rememberInternal(...messages: Message[]): void {
    this.host.localRevision++
    this.allInternalMessages.push(...messages)
  }

  updateVisibleMessages(): void {
    this.host.localRevision++
    const path = this.activeLeafId ? getPathToLeaf(this.allChatMessages, this.activeLeafId) : []
    const all = [...this.allChatMessages]
    const index = indexChatNavigation(all, path)
    this.navigationIndex.value = index
    this.messages.value = path
    this.allMessages.value = all
    // Host followers need a publication signal, independent of ownership of either array.
    this.hostRunRevision.value = index.hasHostRuns ? this.hostRunRevision.value + 1 : 0
  }

  updateChatMessage(
    predicate: (m: ChatMessage) => boolean,
    updater: (m: ChatMessage) => ChatMessage
  ): void {
    for (let i = this.allChatMessages.length - 1; i >= 0; i--) {
      if (predicate(this.allChatMessages[i])) {
        this.allChatMessages[i] = updater(this.allChatMessages[i])
        break
      }
    }
    this.updateVisibleMessages()
  }

  getBranchInternalMessages(
    path = this.activeLeafId ? getPathToLeaf(this.allChatMessages, this.activeLeafId) : []
  ): Message[] {
    if (!path.length) return []
    const projected = projectBranchCuts(path, this.allInternalMessages, this.pendingBranchCut)
    return getInternalMessagesForPath(path, projected)
  }

  summaryMessages() {
    const opening = this.displayPages?.phone?.opening
    if (!opening) return this.messages.value
    const ids = new Set(opening.map((m) => m.id))
    return [...opening, ...this.messages.value.filter((m) => !ids.has(m.id))]
  }

  getMessagesForModel(): Message[] {
    let path = this.activeLeafId ? getPathToLeaf(this.allChatMessages, this.activeLeafId) : []
    const earlier = this.displayPages?.phone?.earlier
    if (earlier?.length) {
      const ids = new Set(path.map((m) => m.id))
      path = [...earlier.filter((m) => !ids.has(m.id)), ...path]
    }
    const internal = projectInterruptedTools(
      withoutUnansweredFailures(this.getBranchInternalMessages(path)),
      new Map(
        path.flatMap((m) =>
          m.toolCallId && m.toolExecution ? [[m.toolCallId, m.toolExecution]] : []
        )
      )
    )

    for (let i = internal.length - 1; i >= 0; i--) {
      const m = internal[i]
      if (m.role === 'system' && m.content.startsWith(ChatSummarizer.COMPACT_MARKER)) {
        return projectBindingHistory(path, projectReplyHistory(path, internal.slice(i)))
      }
    }
    return projectBindingHistory(path, projectReplyHistory(path, internal))
  }

  /** The user message the running turn answers: the last one on the path shown. */
  currentTurnId(): string | null {
    for (let i = this.messages.value.length - 1; i >= 0; i--) {
      const m = this.messages.value[i]
      if (m.role === 'user' && !m.draft) return m.id
    }
    return null
  }
}

/**
 * A reply cut off by an error is history once the person has gone on after it. Asked again
 * instead, the request is the one that failed: providers refuse a conversation that ends in an
 * assistant's turn, or holds two of them in a row.
 */
export function withoutUnansweredFailures(messages: Message[]): Message[] {
  return messages.filter(
    (message, at) =>
      message.role !== 'assistant' ||
      message.stopReason !== 'error' ||
      messages.slice(at + 1).find((next) => next.role !== 'system')?.role === 'user'
  )
}

/**
 * Ties what a turn added to the model history to the bubbles it produced, so each branch keeps
 * exactly the records behind the messages it shows.
 */
export function linkToBubbles(visiblePath: ChatMessage[], newMsgs: Message[]): void {
  let lastUserIdx = -1
  for (let i = visiblePath.length - 1; i >= 0; i--) {
    if (visiblePath[i].role === 'user') {
      lastUserIdx = i
      break
    }
  }
  const runChatMsgs = lastUserIdx >= 0 ? visiblePath.slice(lastUserIdx + 1) : visiblePath
  const assistantChatMsgs = runChatMsgs.filter((m) => m.role === 'assistant')

  // Match from the end: new assistant messages correspond to the last N chat messages
  const newAssistantCount = newMsgs.filter((m) => m.role === 'assistant').length
  let assistantIdx = assistantChatMsgs.length - newAssistantCount
  let lastLinkedId: string | undefined
  for (const msg of newMsgs) {
    if (msg.role === 'assistant') {
      if (assistantIdx >= 0 && assistantIdx < assistantChatMsgs.length) {
        msg.chatMessageId = assistantChatMsgs[assistantIdx].id
      }
      assistantIdx++
      if (msg.chatMessageId) lastLinkedId = msg.chatMessageId
    } else if (msg.role === 'toolResult') {
      const chatMsg = runChatMsgs.find((m) => m.toolCallId === msg.toolCallId)
      if (chatMsg) msg.chatMessageId = chatMsg.id
      if (msg.chatMessageId) {
        lastLinkedId = msg.chatMessageId
        // Results checkpoint before their injections enter history. Bind ownership now,
        // while the result is present, so later checkpoints and persisted branches keep it.
        for (const injected of msg.injectMessages ?? []) {
          injected.chatMessageId = msg.chatMessageId
          if (injected.role === 'user') injected.provenance = 'tool-injection'
        }
      }
    } else if (!msg.chatMessageId && lastLinkedId) {
      // Batch injections follow all results, but still belong to their originating call.
      const owner = newMsgs.find((m) => m.role === 'toolResult' && m.injectMessages?.includes(msg))
      msg.chatMessageId = owner?.chatMessageId || lastLinkedId
    }
  }
}
