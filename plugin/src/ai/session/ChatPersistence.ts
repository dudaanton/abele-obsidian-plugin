import { mergeQueueWithdrawals, queuePredecessors } from '../queueWithdrawals'
import { applyMetadataRecord, MetadataRecordReader } from '../chatMetadataRecord'
import { mergeMetadataEvidence } from '../log/chatMetadataHistory'
import { isMetadataLine } from '../log/chatRecords'
import { type ShallowRef, type Ref, ref, shallowRef, toRaw } from 'vue'
import { Notice, TFile, type TAbstractFile } from 'obsidian'
import dayjs from 'dayjs'
import { t } from '@/i18n'
import { agentText } from '@/i18n/streamBText'
import { presentUiError, type UiMessage, UiError, uiMessage } from '@/i18n/streamBErrors'
import { GlobalStore } from '@/stores/GlobalStore'
import type { SessionKind, ChatSession } from '../ChatSession'
import type { ChatService } from '../ChatService'
import {
  type ParsedChat,
  type ChatSnapshot,
  type ChatWritePlan,
  ChatLogWriter,
  evidenceNow,
  parseChatCooperatively,
  parseChatMetadataCooperatively,
  recordEvidence,
} from '../ChatLog'
import type { Message, ToolCallContent } from '../client'
import type { LocalAttention } from '@/agents/attention'
import { phoneChatRows, type PhoneHistory } from '../phoneChatPages'
import { renameDelegationIdentity } from '../delegationIdentity'
import type { ChatMetadata, QueuedMessage } from '../types'
import type { nodeScopeEntries } from '../nodeScope'
import type { ReadGuard } from '../readGuard'
import type { ResultStore } from '../resultStore'
import type { ChatSummarizer } from '../ChatSummarizer'
import { ChatStorage, wasDeletedHere } from '../ChatStorage'
import { deferChat, inspectMainChat } from '../chatCopy'
import { pageOpenChat } from '../chatReadPolicy'
import { readableId } from '../chatAppendEvidence'
import { CommentService } from '../CommentService'
import type { ChatApprovals } from './ChatApprovals'
import type { ChatAttentionState } from './ChatAttentionState'
import type { ChatTurn } from './ChatTurn'
import type { ChatReplyEdits } from './ChatReplyEdits'
import type { ChatTranscript } from './ChatTranscript'
import type { ChatSending } from './ChatSending'
import { ChatMetadataIntent, canPublishIntentFields } from './ChatMetadataIntent'
import { ChatAppendRevisionChanged } from '../chatTailAppend'
import {
  AGENT_BINDING_SETTINGS,
  AGENT_CHAT_SETTING_MIRRORS,
  CHAT_SETTINGS,
  sameSetting,
} from './joinChatSettings'
import { legacyFields } from '../interceptor/entries'
import { recoverPagedTurns } from './recoverPagedTurns'

/**
 * How long changes are gathered before they are written. Short enough that a crash costs at
 * most a fraction of a turn, long enough that a burst of updates in one tick makes one write.
 */
const PERSIST_INTERVAL_MS = 300

const FALLBACK_TITLE_LENGTH = 50

interface SeparateCopy {
  file: TFile
  log: ChatLogWriter
  revision: number
  /** The file as it was left by the last write to it, or found to hold the same. */
  written: string
  /** It holds rows the session does not, so its records cannot be counted from there. */
  joined?: boolean
}

const revisionOf = (file: TFile): string => `${file.stat.mtime}:${file.stat.size}`

/** Whether a file this session wrote is still the one at its path. */
const stillThere = (file: TFile): boolean =>
  toRaw(GlobalStore.getInstance().app.vault.getAbstractFileByPath(file.path)) === toRaw(file)

/** How long after a failed save the chat tries again by itself. */
const SAVE_RETRY_MS = 15_000
const MAX_SAVE_RETRY_MS = 10 * 60_000

/** How long a file changed by somebody else is left to settle before this chat looks at it. */
const FILE_CHECK_MS = 2_000

/** What saving needs from the chat: a snapshot to write, and the state that says whether disk may be adopted. */
export interface PersistenceHost {
  /** Counts every local change; a reader that saw another value has a stale picture. */
  localRevision: number
  kind: SessionKind
  /** Set for a delegated run, whose coordinator writes instead. */
  readonly onPersist: (() => void) | null
  flush(): Promise<void>
  writeNow(): Promise<void>
  /** The chat's file as it is on disk now. */
  readChatFile(file: TFile): Promise<string>
  readonly commentId: string | null
  saveForRelease(): Promise<void>
  ensureModelHistory(interactive?: boolean): Promise<void>
  /** The file this chat is saved in; null until its first save. */
  readonly currentChatFile: ShallowRef<TFile | null>
  markDirty(): void
  readonly chatService: Pick<ChatService, 'folders' | 'saveTabs'>
  save(): Promise<void>
  /** Something is running that a message sent now would land in the middle of. */
  readonly isBusy: boolean
  /** The conversation must not be edited from outside. */
  readonly isMidTurn: boolean
  /** Advances before a conversation is replaced. */
  readonly conversationVersion: Ref<number>
  /** Set once the chat is torn down; nothing may be published after it. */
  readonly destroyed: boolean
  /** Adopts a parsed file into every part of the chat. */
  restoreLoadedChat: ChatSession['restoreLoadedChat']
  ensureCompleteHistory(): Promise<void>
  /** Everything the file holds, as of now. */
  captureSnapshot(): ChatSnapshot
  /** Durable identity of a comment, owned by its file. */
  commentIdentity?: string
  readonly queuedMessages: Ref<QueuedMessage[]>
  readonly pendingToolCalls: Ref<ToolCallContent[]>
  readonly attention: ShallowRef<LocalAttention>
  /** Names the conversation for its provider, its delegations and the files it can have. */
  chatIdentity: string | undefined
  readonly effectiveNodeScope: ReturnType<typeof nodeScopeEntries>
  applyAttentionTruth(metadata: ChatMetadata, reconcileRequests?: boolean): void
  mirrorNoteLinks(): void
  /** The chat itself, for what is bound to the whole chat. */
  readonly chat: ChatSession
  /** The chat is being carried between the margin and a tab. */
  readonly moving: Ref<boolean>
  abortBackground(): void
  readonly readGuard: ReadGuard
  readonly results: ResultStore
  readonly summarizer: ChatSummarizer
  readonly errorPresentation: ShallowRef<UiMessage | null>
  readonly error: Ref<string | null>
  reconcileForSelectionReturn(isCurrent?: () => boolean): Promise<void>
  readonly turn: Pick<ChatTurn, 'stoppedLoopSettlement' | 'lastModelId'>
  readonly sending: Pick<
    ChatSending,
    | 'partQueue'
    | 'noteWritten'
    | 'queued'
    | 'settleQueueFromDisk'
    | 'settleQueuedEntries'
    | 'linkQueueRecovery'
    | 'receiveQueueMetadata'
    | 'withdrawals'
    | 'isLocal'
    | 'bindNewQueue'
    | 'noteQueueCommit'
    | 'resumeQueueAfterCheck'
  >
  readonly approvals: Pick<ChatApprovals, 'approvalFailure'>
  readonly replyEdits: Pick<
    ChatReplyEdits,
    'bindingWriteBlocked' | 'uncertainBinding' | 'bindingRecovery'
  >
  readonly attentionState: Pick<
    ChatAttentionState,
    | 'restoringAttention'
    | 'attentionAcks'
    | 'committedAttention'
    | 'ownStarts'
    | 'answeredIn'
    | 'withdrawAnswered'
    | 'keepAnswers'
  >
}

/**
 * Keeps a chat and its file in step: coalesced saves, the title that names the file, and
 * adopting a file somebody else changed.
 *
 * It owns the log of what the file already holds and the single `writing` promise every writer of
 * the file queues behind.
 */
export class ChatPersistence {
  readonly metadataIntent = new ChatMetadataIntent()
  private joinedContent?: string
  private pendingAutomaticRename?: string
  /** After a join, the file can keep different access from this running session. */
  private recoverOverrides = false
  private recoverBranch = false
  readonly chatTitle = ref('')
  readonly manualTitle = ref(false)
  /** What the chat's file already holds, so a save writes only the difference. */
  log = new ChatLogWriter()
  dirty = false
  writing: Promise<void> | null = null
  private lastWriteRevision: number | null = null
  persistTimer: number | null = null
  persistFailed = false
  /** Why the conversation is not saved, for as long as it is not, and where its copy went. */
  readonly unsaved = shallowRef<{ reason: string; copy?: string } | null>(null)
  private saveRetry: number | null = null
  /** What the last write tried to put down: a session closed meanwhile holds nothing itself. */
  private attemptedSnapshot: { snapshot: ChatSnapshot; settleIntent: () => void } | null = null
  /** Everything held when the session was closed with something still to write. */
  private closing: {
    snapshot: ChatSnapshot
    whole: ChatSnapshot
    file: TFile | null
    phone?: PhoneHistory
  } | null = null
  /** The file beside a discussion, or beside a chat too long to load, that takes its messages. */
  private separateCopy: SeparateCopy | null = null
  /** The separate file this conversation has already moved to: a second one would not help. */
  private movedTo: TFile | null = null
  private saveRetries = 0
  /** The file as it was when it was found to contradict this chat: reading it again is no use. */
  conflict: { file: TFile; revision: string } | null = null
  private selectionReconciliation: Promise<void> | null = null
  /** Sync identity changes cannot be answered by an obsolete writer. Busy holders stay fenced. */
  private discussionNeedsReconciliation = false
  private readonly fallbackTitleTime = Date.now()
  /** The file as this session last wrote it: news of that write is not somebody else's. */
  private ownRevision = ''
  private queueRevision?: { file: TFile; revision: string; modifications: number }
  private queueCheck?: Promise<boolean>
  private verifiedQueueMetadata?: ChatMetadata
  /** The line the file was on when this session last knew it: see `ChatStorage.lineOf`. */
  private line: object | undefined
  /** Somebody else has written the file since, and it was not looked at yet. */
  private changedElsewhere = false
  /** It was, and does not hold what this session had saved in it. Until a save puts that back. */
  private fileLacksOurs = false
  /** The file went away with something still to be written, not enough to make another for. */
  private owesFile = false
  private fileCheck: number | null = null
  private stopWatching: (() => void) | null = null

  constructor(
    private readonly host: PersistenceHost,
    private readonly transcript: ChatTranscript
  ) {}

  /**
   * Notes that the chat has changed, without waiting for the disk.
   *
   * The agent loop calls this after every tool call, so it must not block: a save used to be
   * awaited in that path, and cost time proportional to the whole conversation. Writes are
   * coalesced over a short window and then append only what changed.
   */
  markDirty(): void {
    this.host.localRevision++
    if (this.host.kind === 'run') {
      this.host.onPersist?.()
      return
    }

    this.dirty = true
    if (this.persistTimer !== null) return

    this.persistTimer = window.setTimeout(() => {
      this.persistTimer = null
      void this.host.flush()
    }, PERSIST_INTERVAL_MS)
  }

  /**
   * Notices when somebody else changes the file of this open chat. A file put back to an older
   * version, or cut short, no longer holds what was reported saved: memory does, and only until
   * the app is closed. Such a file is given back what it lost by an ordinary save, without
   * waiting for the next thing said here.
   */
  watchFile(read?: ParsedChat): void {
    if (read) {
      this.line = ChatStorage.getInstance().lineRead(read)
      const file = toRaw(this.host.currentChatFile.value)
      const revision = file ? ChatStorage.getInstance().revisionRead(read, file) : undefined
      this.queueRevision = undefined
      this.verifiedQueueMetadata = undefined
      if (file && revision === revisionOf(file) && !read.damaged && !read.torn) {
        this.queueRevision = {
          file,
          revision,
          modifications: ChatStorage.getInstance().modificationCount(file),
        }
        this.verifiedQueueMetadata = read.metadata ?? undefined
      }
    }
    if (this.stopWatching || this.host.destroyed || this.host.kind === 'run') return
    const { vault } = GlobalStore.getInstance().app
    const changed = (file: TAbstractFile, gone = false) => {
      const own = !gone && file.path === this.host.currentChatFile.value?.path
      // The file named as holding what this one does not take is brought up to date as well.
      if (!own && file.path !== this.separateCopy?.file.path) return
      // Capture sent bubbles while the changed file is still available.
      if (own && !this.writing) void this.checkQueueOnDisk()
      this.lookLater(own)
    }
    const events = [
      vault.on('modify', (file) => changed(file)),
      vault.on('create', (file) => changed(file)),
      vault.on('delete', (file) => changed(file, true)),
    ]
    this.stopWatching = () => {
      for (const event of events) vault.offref(event)
      this.clearFileCheck()
    }
  }

  private lookLater(own: boolean): void {
    if (this.fileCheck !== null) window.clearTimeout(this.fileCheck)
    if (own) this.changedElsewhere = true
    this.fileCheck = window.setTimeout(() => {
      this.fileCheck = null
      const copy = this.separateCopy
      const asWritten = !!copy && stillThere(copy.file) && copy.written === revisionOf(copy.file)
      if (this.changedElsewhere && !this.writing) void this.checkQueueOnDisk()
      if (this.changedElsewhere || !asWritten) void this.host.flush()
    }, FILE_CHECK_MS)
  }

  /** Until a file just made is the one of this chat, news of a change of it is nobody's here. */
  private lookIfReplaced(file: TFile): void {
    if (this.stopWatching && this.ownRevision !== revisionOf(file)) this.lookLater(true)
  }

  /** What the file is after a write of this session: news of that is not somebody else's. */
  private noteOwnWrite(revision: string, line: object | undefined): void {
    this.ownRevision = revision
    this.line = line
  }

  private clearFileCheck(): void {
    if (this.fileCheck !== null) window.clearTimeout(this.fileCheck)
    this.fileCheck = null
    this.changedElsewhere = false
  }

  unwatchFile(): void {
    this.stopWatching?.()
    this.stopWatching = null
  }

  private queueRevisionMatches(file: TFile): boolean {
    return (
      file === this.queueRevision?.file &&
      revisionOf(file) === this.queueRevision.revision &&
      ChatStorage.getInstance().modificationCount(file) === this.queueRevision.modifications
    )
  }

  /** Reuse a verified read already in flight before checking a tool's access. */
  waitForAccessCheck(): Promise<void> | undefined {
    const check = this.queueCheck
    if (check === undefined) return
    return new Promise((resolve) => {
      const timer = window.setTimeout(resolve, FILE_CHECK_MS)
      const finish = () => {
        window.clearTimeout(timer)
        resolve()
      }
      void check.then(finish, finish)
    })
  }

  /** A queued send needs to know whether a replacement already contains its bubble. */
  checkQueueOnDisk(): Promise<boolean> | boolean {
    if (this.queueCheck) return this.queueCheck
    const held = toRaw(this.host.currentChatFile.value)
    if (!held) return true
    const { vault } = GlobalStore.getInstance().app
    const file = toRaw(vault.getAbstractFileByPath(held.path))
    if (!(file instanceof TFile)) return false
    if (this.queueRevisionMatches(file)) return true
    const check = this.checkQueueRevisions(file, held).finally(() => {
      if (this.queueCheck === check) this.queueCheck = undefined
    })
    this.queueCheck = check
    return check
  }

  private async checkQueueRevisions(file: TFile, held: TFile): Promise<boolean> {
    const { vault } = GlobalStore.getInstance().app
    let current = file
    for (let attempt = 0; attempt < 3; attempt++) {
      if (await this.checkQueueRevision(current, held)) return true
      const next = toRaw(vault.getAbstractFileByPath(held.path))
      if (
        !(next instanceof TFile) ||
        this.host.destroyed ||
        toRaw(this.host.currentChatFile.value) !== held
      )
        return false
      current = next
    }
    return false
  }

  private async checkQueueRevision(file: TFile, held: TFile): Promise<boolean> {
    const storage = ChatStorage.getInstance()
    const receipt = await storage.queueWriteEvidence(file)
    const revision = revisionOf(file)
    const modifications = storage.modificationCount(file)
    const { vault } = GlobalStore.getInstance().app
    const sent = new Set<string>()
    let metadata: ChatMetadata | null = null
    const waiting = new Set(
      this.host.sending.queued
        .filter((q) => !q.delegationWake)
        .flatMap((q) => [q.id, ...queuePredecessors(q)])
    )
    try {
      if (
        receipt?.revision === revision &&
        receipt.path === file.path &&
        receipt.modifications === modifications
      ) {
        metadata = receipt.metadata
        for (const id of receipt.sent) if (waiting.has(id)) sent.add(id)
      } else if (this.transcript.displayPages?.phone || deferChat(file)) {
        const reader = new MetadataRecordReader()
        let pending = waiting
        for await (const row of phoneChatRows(vault, file.path)) {
          if (row && isMetadataLine(row)) {
            metadata = mergeMetadataEvidence(
              applyMetadataRecord(reader.read(row), metadata),
              metadata
            )
            pending = new Set(waiting)
            for (const q of metadata.queuedMessages ?? []) {
              pending.add(q.id)
              for (const id of queuePredecessors(q)) pending.add(id)
            }
            for (const id of sent) if (!pending.has(id)) sent.delete(id)
          }
          if (!pending.size) continue
          const id = row && readableId(row)
          if (id && pending.has(id)) sent.add(id)
        }
      } else {
        const parsed = await parseChatCooperatively(await this.host.readChatFile(file))
        metadata = parsed.damaged || parsed.torn ? null : parsed.metadata
        for (const q of metadata?.queuedMessages ?? []) {
          waiting.add(q.id)
          for (const id of queuePredecessors(q)) waiting.add(id)
        }
        for (const { id } of parsed.messages) if (waiting.has(id)) sent.add(id)
      }
    } catch (error) {
      // Without range access, skip the check instead of reading the whole phone log.
      console.warn('[Abele] Could not check waiting messages against the chat file', error)
      return false
    }
    if (
      this.host.destroyed ||
      toRaw(this.host.currentChatFile.value) !== held ||
      toRaw(vault.getAbstractFileByPath(file.path)) !== file ||
      revisionOf(file) !== revision ||
      storage.modificationCount(file) !== modifications
    )
      return false
    if (metadata?.type !== 'abele-chat') return false
    const baseline = this.verifiedQueueMetadata ?? this.log.committedMetadata()
    this.queueRevision = { file, revision, modifications }
    this.verifiedQueueMetadata = metadata
    if (
      baseline &&
      metadata.commentId === this.host.commentIdentity &&
      (!metadata.chatId || !this.host.chatIdentity || metadata.chatId === this.host.chatIdentity)
    ) {
      const joined = this.metadataIntent.applySettings(metadata)
      if (joined.treeFolderId !== this.host.chatService.folders.membershipOf(file.path))
        this.host.chatService.folders.noteFile(file, joined.treeFolderId)
      if (AGENT_BINDING_SETTINGS.some((key) => !sameSetting(metadata[key], baseline[key])))
        this.host.chat.adoptJoinedOverrides(metadata, true)
    }
    this.host.sending.settleQueueFromDisk(sent, metadata)
    this.host.sending.receiveQueueMetadata(metadata)
    this.host.sending.noteQueueCommit(metadata)
    const missingEntries = this.lacksOwnedQueue(metadata)
    if (missingEntries) this.log.noteQueuedEntriesMissing()
    const known = new Map(
      mergeQueueWithdrawals(metadata.withdrawnQueue).map((entry) => [entry.id, entry])
    )
    const missingWithdrawals = mergeQueueWithdrawals(this.host.sending.withdrawals.value).some(
      ({ id, at, delivered, settled }) =>
        (known.get(id)?.at ?? 0) < at ||
        (!!delivered && !known.get(id)?.delivered) ||
        (!!settled && !known.get(id)?.settled)
    )
    if (missingWithdrawals) this.log.noteQueueWithdrawalsMissing()
    if (missingEntries || missingWithdrawals) this.host.markDirty()
    this.host.sending.resumeQueueAfterCheck()
    return true
  }

  transferOnDisk(message: QueuedMessage): boolean {
    const { replacesQueueId } = message
    if (!replacesQueueId) return true
    const metadata = this.verifiedQueueMetadata
    return (
      !!metadata?.queuedMessages?.some(({ id }) => id === message.id) &&
      !!metadata.withdrawnQueue?.some(({ id }) => id === replacesQueueId)
    )
  }

  /** An older file can omit an entry that still waits on its owner. Reassert on save. */
  private lacksOwnedQueue(metadata: ChatMetadata): boolean {
    const listed = new Set(
      Array.isArray(metadata.queuedMessages) ? metadata.queuedMessages.map((q) => q?.id) : []
    )
    return this.host.sending.queued.some(
      (q) => !q.delegationWake && this.host.sending.isLocal(q) && !listed.has(q.id)
    )
  }

  /** Whether the file was changed elsewhere and no longer holds what this session knows it held. */
  private async fileLostOurs(writing: boolean): Promise<boolean> {
    const held = this.host.currentChatFile.value
    const file = held && toRaw(GlobalStore.getInstance().app.vault.getAbstractFileByPath(held.path))
    this.clearFileCheck()
    if (
      !(file instanceof TFile) ||
      this.host.destroyed ||
      (file === toRaw(held) && this.ownRevision === revisionOf(file))
    )
      return false
    const storage = ChatStorage.getInstance()
    if (this.line && this.line === storage.lineOf(file)) return false
    if (this.transcript.displayPages?.phone || deferChat(file))
      return this.longFileLostOurs(file, writing)
    const revision = revisionOf(file)
    try {
      const lost = await this.log.lacksOurs(
        await parseChatCooperatively(await this.host.readChatFile(file))
      )
      if (!lost && revision === revisionOf(file)) this.line = storage.lineOf(file)
      return lost
    } catch (error) {
      console.warn('[Abele] Could not look at a chat file changed elsewhere', error)
      return true
    }
  }

  /**
   * A phone never holds a long file whole: its rows go by one at a time. Of a chat shown as pages
   * only what was said here is worth keeping: it is not the whole conversation.
   */
  private async longFileLostOurs(file: TFile, writing: boolean): Promise<boolean> {
    const { vault } = GlobalStore.getInstance().app
    const storage = ChatStorage.getInstance()
    for (let attempt = 0; attempt < 3; attempt++) {
      const revision = await storage.diskRevision(file)
      try {
        return await this.log.lacksOursIn(
          phoneChatRows(vault, file.path),
          !!this.transcript.displayPages?.phone
        )
      } catch (error) {
        console.warn('[Abele] Could not look through a long chat file changed elsewhere', error)
        // One still being written by somebody else is read again; any other stays unreadable.
        if (revision === (await storage.diskRevision(file))) break
      }
    }
    // The writer had committed rows to look for. Keep them separately when their presence
    // cannot be confirmed using the bounded reader.
    // An ordinary write below the paging limit checks its base under the write lock.
    // This also covers hosts that can open the chat whole but lack a range reader.
    return !writing || !!this.transcript.displayPages?.phone || pageOpenChat(file)
  }

  noteQueueCancellation(message: QueuedMessage): void {
    this.log.noteQueueCancellation(message)
  }

  /** Writes anything outstanding now. Called wherever losing the last change would matter. */
  async flush(): Promise<void> {
    // A run has no file of its own; its coordinator owns one and does its own coalescing.
    if (this.host.kind === 'run') {
      this.host.onPersist?.()
      return
    }

    if (this.persistTimer !== null) {
      window.clearTimeout(this.persistTimer)
      this.persistTimer = null
    }

    // Stop publishes the final tool results and stop marker asynchronously. A caller that
    // flushes immediately to close or reopen the chat must save that completed checkpoint.
    if (this.host.turn.stoppedLoopSettlement) await this.host.turn.stoppedLoopSettlement.promise

    // The owning flush handles failure and keeps the dirty state. Another waiter must
    // not leak that same rejection or start a concurrent write.
    while (this.writing) await this.writing.catch(() => {})
    if (!this.dirty && !this.changedElsewhere) return

    const changed = this.dirty
    this.dirty = false
    this.clearSaveRetry()
    this.writing = this.writeOrRecover(changed)
    try {
      await this.writing
      this.fileLacksOurs = false
      this.persistFailed = false
      this.nothingUnsaved()
    } catch (err) {
      // Said once until a save goes through again, not on every retry.
      if (!this.persistFailed)
        new Notice(presentUiError(new UiError(uiMessage('streamBError.dee0fd6565'))))
      this.persistFailed = true
      this.unsaved.value = {
        reason: presentUiError(err),
        copy: this.copyIsCurrent ? this.separateCopy?.file.path : undefined,
      }
      // Nothing else may happen in the chat for hours: it is tried again without being asked.
      if (!this.host.destroyed)
        this.saveRetry = window.setTimeout(
          () => {
            this.saveRetry = null
            void this.host.flush()
          },
          Math.min(SAVE_RETRY_MS * 2 ** this.saveRetries++, MAX_SAVE_RETRY_MS)
        )
      // The change is still only in memory, so it stays pending rather than being dropped:
      // the next save retries it, and a flush at close gets one more chance.
      this.dirty = true
      console.error('[Abele] Failed to save chat', err)
    } finally {
      this.writing = null
    }
  }

  /** The line goes, and with it what a card said about it: the call can be allowed again. */
  private nothingUnsaved(): void {
    if (this.unsaved.value) this.host.approvals.approvalFailure.value = null
    this.unsaved.value = null
    this.saveRetries = 0
  }

  clearSaveRetry(): void {
    if (this.saveRetry !== null) window.clearTimeout(this.saveRetry)
    this.saveRetry = null
  }

  /**
   * One save, and what follows when it is refused.
   *
   * No failure may outlive its cause: every one of them used to refuse all later saves until the
   * app was started again, which then showed the chat as it was before the first. So the file is
   * read afresh and joined with the conversation held here, and written once more. Where the two
   * contradict each other, or the file goes on refusing, the whole conversation moves to a file
   * of its own beside it, and the other one is left exactly as it is.
   */
  private async writeOrRecover(changed: boolean): Promise<void> {
    if (this.host.destroyed) return this.writeClosing()
    const file = this.host.currentChatFile.value
    const version = this.host.conversationVersion.value
    let failure: unknown
    const { vault } = GlobalStore.getInstance().app
    const present = file && toRaw(vault.getAbstractFileByPath(file.path))
    const met =
      present instanceof TFile &&
      this.conflict?.file === present &&
      this.conflict.revision === revisionOf(present)
    // An unload does not wait: with nothing to look at, the write starts at once.
    if (this.changedElsewhere) {
      if (await this.fileLostOurs(changed)) this.fileLacksOurs = true
      if (this.host.destroyed) return this.writeClosing()
    }
    const lost = this.fileLacksOurs
    // It is back: sync may only have moved it out of the way.
    if (this.owesFile && present instanceof TFile) changed = true
    if (!changed && !lost) return
    this.owesFile = false
    if (!met && !lost && !this.host.replyEdits.bindingWriteBlocked) {
      try {
        await this.host.writeNow()
        this.attemptedSnapshot = null
        return
      } catch (error) {
        failure = error
        // It may have written part of itself; the next one starts on a new line.
        this.log.interrupted()
        console.warn('[Abele] A chat save was refused, reading its file again', error)
      }
    }
    if (!file) throw failure
    if (this.host.destroyed) return this.writeClosing()
    if (version !== this.host.conversationVersion.value) {
      if (lost) return
      if (!this.attemptedSnapshot || !vault.getAbstractFileByPath(file.path)) throw failure
      await this.saveBeside(this.attemptedSnapshot.snapshot, file)
      return
    }
    let current = toRaw(vault.getAbstractFileByPath(file.path))
    // A phone cannot revalidate or join an append after the file grows past its paging limit.
    const beyondPagingLimit =
      !this.transcript.displayPages?.phone &&
      current instanceof TFile &&
      ChatStorage.getInstance().requiresBoundedAppend(current)
    let refused = this.persistFailed || met || beyondPagingLimit || (lost && deferChat(file))
    if (met) failure = new UiError(uiMessage('streamBError.0550ea75bd'))
    else if (current instanceof TFile && !beyondPagingLimit) {
      for (let attempt = 0; attempt < 3 && current instanceof TFile; attempt++) {
        try {
          const revision = revisionOf(current)
          const joined = await this.joinWithFile(current)
          this.conflict = joined === 'conflict' ? { file: current, revision } : null
          if (joined !== 'conflict') {
            this.host.replyEdits.bindingWriteBlocked = false
            // The file was as this session left it, so it is the write that was refused. The next
            // one is made with what was read just now, not at once into the same trouble.
            if (joined === 'same' && failure && !(failure instanceof ChatAppendRevisionChanged))
              throw failure
            if (joined !== 'theirs') await this.host.writeNow()
            else {
              this.adoptSavedMetadata(this.log.committedMetadata())
              this.joinedContent = undefined
            }
            this.attemptedSnapshot = null
            return
          }
          refused = true
        } catch (error) {
          this.log.interrupted()
          console.warn('[Abele] Could not save a chat over its present file', error)
          if (error instanceof ChatAppendRevisionChanged) {
            failure = error
            current = toRaw(vault.getAbstractFileByPath(file.path))
            continue
          }
          failure ??= error
        }
        break
      }
    } else if (!(current instanceof TFile)) {
      // Deleted while open. Only something said since is a reason to have a file again.
      const said =
        this.transcript.allChatMessages.some((message) => this.log.pageChanged(message)) ||
        Object.values(this.host.attention.value.tools ?? {}).includes('executing')
      if (!said) {
        this.owesFile = changed
        return
      }
      refused = true
    }
    if (this.host.destroyed) return this.writeClosing()
    if (version !== this.host.conversationVersion.value) {
      if (!this.attemptedSnapshot || !vault.getAbstractFileByPath(file.path)) throw failure
      await this.saveBeside(this.attemptedSnapshot.snapshot, file)
      return
    }
    if (!refused) throw failure
    // A phone cannot join with a long file, whatever was changed in it.
    const never =
      this.conflict !== null || (deferChat(file) && this.ownRevision !== revisionOf(file))
    await this.saveBeside(this.wholeSnapshot(), file, false, never)
    if (this.host.currentChatFile.value === file)
      throw failure ?? new UiError(uiMessage('streamBError.0550ea75bd'))
  }

  /**
   * The last write of a session closed meanwhile, made from what it held then: nothing of it is
   * left in memory, and nobody comes back to try again.
   */
  private async writeClosing(): Promise<void> {
    const { closing } = this
    this.closing = null
    if (!closing) return
    const { snapshot, whole, file, phone } = closing
    const { vault } = GlobalStore.getInstance().app
    const gone = () => !!file && !vault.getAbstractFileByPath(file.path)
    // Deleting a chat closes it first. One whose file went away otherwise is kept for what was
    // said since, as an open one is.
    const unwanted = () =>
      gone() &&
      (wasDeletedHere(file) || !whole.messages.some((message) => this.log.pageChanged(message)))
    if (unwanted()) return
    try {
      if (gone()) throw new UiError(uiMessage('streamBError.0550ea75bd'))
      if (this.host.replyEdits.bindingWriteBlocked)
        throw new UiError(uiMessage('streamBError.7d35f0db1e'))
      const plan = await this.log.planCooperatively(snapshot)
      if (plan.kind !== 'noop') await this.store(snapshot, plan, file ?? undefined, phone)
    } catch (error) {
      if (!file) throw error
      if (unwanted()) return
      console.warn('[Abele] A closing chat was refused by its file', error)
      await this.saveBeside(whole, file)
    }
  }

  /** A new conversation starts here: what was refused of the one before says nothing about it. */
  startAnew(): void {
    this.metadataIntent.clear()
    this.joinedContent = undefined
    this.pendingAutomaticRename = undefined
    this.recoverOverrides = false
    this.recoverBranch = false
    this.clearSaveRetry()
    this.saveRetries = 0
    this.persistFailed = false
    this.unsaved.value = null
    this.separateCopy = null
    this.movedTo = null
    this.conflict = null
    this.attemptedSnapshot = null
    this.fileLacksOurs = false
    this.owesFile = false
    this.ownRevision = ''
    this.queueRevision = undefined
    this.queueCheck = undefined
    this.verifiedQueueMetadata = undefined
    this.line = undefined
    this.clearFileCheck()
  }

  /** Called before the session is emptied: what is still to be written is kept for that write. */
  keepForClosing(): void {
    const file = toRaw(this.host.currentChatFile.value)
    const owned = this.host.sending.queued.some(
      (q) => !q.delegationWake && this.host.sending.isLocal(q)
    )
    const kept = this.host.sending.withdrawals.value.length > 0
    if (file && (owned || kept) && !this.queueRevisionMatches(file)) {
      // The watcher may still be reading the replacement as this tab closes.
      if (owned) this.log.noteQueuedEntriesMissing()
      if (kept) this.log.noteQueueWithdrawalsMissing()
      this.dirty = true
    }
    if (
      (this.dirty || this.writing || this.unsaved.value) &&
      (this.transcript.allChatMessages.length ||
        this.host.sending.queued.length ||
        this.host.sending.withdrawals.value.length)
    )
      this.closing = {
        snapshot: this.snapshotForWrite(),
        whole: this.wholeSnapshot(),
        file: this.host.currentChatFile.value,
        phone: this.transcript.displayPages?.phone,
      }
  }

  finishClosing(): void {
    const metadata = this.closing?.snapshot.metadata
    if (metadata?.queuedMessages?.some((q) => q.ownerDeviceId) || metadata?.withdrawnQueue?.length)
      void this.flush()
  }

  /** Everything held in memory; an ordinary snapshot of a paged chat carries only its changes. */
  private wholeSnapshot(): ChatSnapshot {
    const snapshot = this.snapshotForWrite()
    return this.transcript.displayPages
      ? { ...snapshot, messages: this.transcript.allChatMessages }
      : snapshot
  }

  /**
   * Takes up the file as it is now, with every message of it and of this session: `same` when
   * nobody had changed it, `theirs` when this session has nothing to add to it, `conflict` when
   * the two cannot be joined without losing something of one of them.
   */
  private async joinWithFile(file: TFile): Promise<'same' | 'theirs' | 'joined' | 'conflict'> {
    const version = this.host.conversationVersion.value
    if (deferChat(file)) throw new UiError(uiMessage('chat.largeDesktop'))
    let joinedContent: string | undefined
    const disk = await ChatStorage.getInstance().loadChat(file, undefined, (content) => {
      joinedContent = content
    })
    const theirs = disk.metadata
    const known = new Set(this.transcript.allChatMessages.map((message) => message.id))
    if (
      !theirs ||
      theirs.commentId !== this.host.commentIdentity ||
      (theirs.chatId && this.host.chatIdentity && theirs.chatId !== this.host.chatIdentity)
    )
      return 'conflict'
    // Before anything can send the conversation to a file of its own, which would run them.
    const answered = this.host.attentionState.withdrawAnswered(disk)
    const conflict = () => {
      this.host.attentionState.keepAnswers(answered)
      return 'conflict' as const
    }
    if (
      disk.messages.length > 0 &&
      known.size > 0 &&
      !this.transcript.displayPages &&
      !disk.messages.some((message) => known.has(message.id))
    )
      return conflict()
    const next = new ChatLogWriter()
    await next.adoptCooperatively(disk)
    const copy = this.transcript.displayPages && this.separateCopy
    let copyHistory: Message[] = []
    if (copy && stillThere(copy.file) && revisionOf(copy.file) === copy.written) {
      const parsed = await this.host
        .readChatFile(copy.file)
        .then(parseChatCooperatively)
        .catch((): null => null)
      if (
        parsed &&
        stillThere(copy.file) &&
        revisionOf(copy.file) === copy.written &&
        copy.log.matches(parsed)
      )
        copyHistory = parsed.internalMessages
    }
    const lines = new Map<Message, string>()
    await recordEvidence(this.snapshotForWrite().internalMessages, lines)
    if (this.host.destroyed || version !== this.host.conversationVersion.value)
      throw new UiError(uiMessage('streamBError.c85c1160fb'))

    // From here to the end nothing yields, so nothing said meanwhile falls between the two.
    if (!disk.damaged && !disk.torn) this.host.sending.receiveQueueMetadata(theirs)
    const linked = this.host.replyEdits.uncertainBinding
    this.host.replyEdits.uncertainBinding = null
    const landed =
      linked &&
      disk.messages.find(
        (message) => message.id === linked.id && JSON.stringify(message) === JSON.stringify(linked)
      )
    if (landed)
      this.transcript.updateChatMessage(
        (message) => message.id === landed.id,
        (message) => ({
          ...message,
          content: landed.content,
          selection: landed.selection,
          decorationOperations: landed.decorationOperations,
        })
      )
    const paged = this.transcript.displayPages !== null
    const from = paged ? this.transcript.savedPrivateCount : 0
    const heldHistory = this.transcript.recordedHistory()
    const internal = heldHistory.slice(from)
    const wake = this.transcript.displayPages?.phone?.updatedWake
    const snapshot = this.snapshotForWrite()
    const joined = this.log.joinFile(
      disk,
      wake ? [wake, ...this.transcript.allChatMessages] : this.transcript.allChatMessages,
      internal,
      snapshot.internalMessages
        .slice(from)
        .map(
          (row, index) => this.transcript.rowNames.get(internal[index]) ?? evidenceNow(row, lines)
        ),
      next
    )
    // Putting a row in its place writes the file anew, which would drop its unreadable lines.
    if (!joined) return conflict()
    const copiedIds = new Set(copyHistory.map(({ chatMessageId }) => chatMessageId))
    const history = paged
      ? recoverPagedTurns(
          joined.messages,
          joined.internalMessages,
          disk.messages,
          [
            ...copyHistory,
            ...heldHistory.slice(0, from).filter((row) => !copiedIds.has(row.chatMessageId)),
          ],
          this.transcript.displayPages?.compactedThrough
        )
      : joined.internalMessages
    const reordered = joined.reordered || history !== joined.internalMessages
    if (reordered && (disk.damaged || disk.torn)) return conflict()
    if (reordered) next.rewriteInOrder()
    const before = this.log.committedMetadata()
    const same = this.log.sameAs(next) || (disk.version === 1 && this.log.matches(disk))
    const attention = this.host.attentionState
    const adds =
      this.metadataIntent.hasEdits ||
      attention.attentionAcks.size ||
      Object.values(this.host.attention.value.tools ?? {}).includes('executing') ||
      (this.host.attention.value.errors?.length ?? 0) > (before?.attention?.errors?.length ?? 0) ||
      this.lacksOwnedQueue(theirs) ||
      JSON.stringify(this.host.sending.withdrawals.value) !==
        JSON.stringify(mergeQueueWithdrawals(theirs.withdrawnQueue)) ||
      history.length > disk.internalMessages.length ||
      joined.messages.length > disk.messages.length ||
      disk.messages.some((message, index) => joined.messages[index] !== message)
    this.recoverOverrides = true
    this.joinedContent = joinedContent
    this.log = next
    const folder = this.metadataIntent.applySettings(theirs).treeFolderId
    this.host.chatService.folders.noteFile(file, folder)
    this.host.chat.adoptJoinedOverrides(theirs, true)
    this.line = ChatStorage.getInstance().lineRead(disk)
    const leaf = this.transcript.activeLeafId
    // Restoring this session's active message is publishing its turn again.
    if (
      leaf &&
      !disk.messages.some(({ id }) => id === leaf) &&
      joined.messages.some(({ id }) => id === leaf)
    )
      this.metadataIntent.noteBranch()
    const letters = this.transcript.restorePageLetters(joined.messages, history)
    this.transcript.allChatMessages = letters.messages
    this.recoverBranch = true
    this.transcript.allInternalMessages = letters.history
    this.transcript.displayPages = null
    this.transcript.archivedMessageCount.value = 0
    this.transcript.savedPrivateCount = disk.internalMessages.length
    this.host.currentChatFile.value = file
    if (
      JSON.stringify(before?.bindingRecovery) ===
      JSON.stringify(this.host.replyEdits.bindingRecovery)
    )
      this.host.replyEdits.bindingRecovery = theirs.bindingRecovery
    this.host.attentionState.committedAttention = theirs.attention ?? {}
    // Takes up a request waiting there too, which a save without it would withdraw.
    this.host.applyAttentionTruth(theirs)
    this.transcript.updateVisibleMessages()
    if (paged)
      this.transcript.userMessageCount = this.transcript.allChatMessages.filter(
        (message) => message.role === 'user'
      ).length
    console.debug('[Abele] Joined a chat with its changed file', {
      onDisk: disk.messages.length,
      joined: this.transcript.allChatMessages.length,
    })
    return same ? 'same' : adds ? 'joined' : 'theirs'
  }

  /**
   * Writes the conversation to a file of its own beside the one that refuses it, and goes on
   * there. A discussion stays with its file, which a marker in a note leads to, and so does a
   * chat too long to be loaded here: their messages are kept in that file until the first takes
   * them again. One such file is enough: where it refuses too, the chat stays unsaved and says
   * so, unless the person asks for another (`asked`), or that one was changed into something this
   * conversation cannot be joined with here (`contradicted`): it will never take it again.
   */
  private async saveBeside(
    snapshot: ChatSnapshot,
    file: TFile | null,
    asked = false,
    contradicted = false
  ): Promise<string> {
    const storage = ChatStorage.getInstance()
    const version = this.host.conversationVersion.value
    const settleIntent =
      this.attemptedSnapshot?.snapshot === snapshot
        ? this.attemptedSnapshot.settleIntent
        : this.metadataIntent.capture()
    const moves =
      !this.host.destroyed &&
      !this.transcript.displayPages &&
      !snapshot.metadata.commentId &&
      !snapshot.metadata.anchor
    const title = snapshot.metadata.title || file?.basename || ''
    const suffix = agentText('chat.savedBesideTitle')
    const separate: ChatSnapshot = {
      metadata: {
        ...snapshot.metadata,
        chatId: snapshot.metadata.chatId ?? (this.host.chatIdentity ??= crypto.randomUUID()),
        title: title.endsWith(suffix) ? title : `${title} ${suffix}`.trim(),
        commentId: undefined,
        commentLocation: undefined,
        kind: undefined,
        anchor: undefined,
      },
      messages: snapshot.messages.slice(),
      internalMessages: snapshot.internalMessages.slice(),
    }
    const revision = this.host.localRevision
    const kept = moves ? null : this.separateCopy
    if (kept && stillThere(kept.file)) {
      try {
        this.separateCopy = {
          ...(await this.saveKept(separate, kept)),
          revision,
        }
        this.host.sending.noteWritten(separate.messages, kept.file)
        return kept.file.path
      } catch (error) {
        if (!asked) throw error
      }
    }
    if (!asked && !contradicted && !this.host.destroyed && this.movedTo && stillThere(this.movedTo))
      throw new UiError(uiMessage('streamBError.dee0fd6565'))
    const log = new ChatLogWriter()
    const plan = await log.planCooperatively(separate)
    const saved = await storage.saveChat(
      separate,
      plan,
      undefined,
      undefined,
      file?.parent?.path,
      undefined,
      undefined,
      this
    )
    if (!saved) throw new UiError(uiMessage('streamBError.dee0fd6565'))
    if (file) this.host.sending.linkQueueRecovery(file, saved)
    const written = storage.writtenRevision(saved)
    const line = storage.lineOf(saved)
    await log.commitCooperatively(separate, plan)
    this.host.sending.noteWritten(separate.messages, saved)
    console.warn(`[Abele] ${file?.path ?? title}: kept in ${saved.path}`)
    new Notice(t('chat.savedBeside', { path: saved.path }), 0)
    if (!moves) {
      if (!this.host.destroyed)
        this.separateCopy = {
          file: saved,
          log,
          revision,
          written,
        }
      return saved.path
    }
    if (this.host.destroyed || version !== this.host.conversationVersion.value) return saved.path
    settleIntent()
    // Results still to come from a node, and file triggers, belong to the chat that goes on.
    if (file) renameDelegationIdentity(file.path, saved.path)
    this.log = log
    this.movedTo = saved
    this.joinedContent = undefined
    this.transcript.savedPrivateCount = separate.internalMessages.length
    this.separateCopy = null
    this.host.replyEdits.bindingWriteBlocked = false
    this.host.sending.partQueue()
    this.host.chat.pinAccessFolderOnFirstSave(separate.metadata.treeFolderId)
    this.host.currentChatFile.value = saved
    this.noteOwnWrite(written, line)
    this.lookIfReplaced(saved)
    this.chatTitle.value = separate.metadata.title ?? ''
    this.host.attentionState.committedAttention = {}
    this.host.applyAttentionTruth(separate.metadata, false)
    this.host.chatService.folders.noteFile(saved, separate.metadata.treeFolderId)
    this.host.mirrorNoteLinks()
    this.host.chatService.saveTabs()
    return saved.path
  }

  /**
   * Brings the separate file up to date. Somebody may have gone on in it, or a write may have
   * reached it in part: then it is read again and takes only what it does not have.
   */
  private async saveKept(separate: ChatSnapshot, kept: SeparateCopy) {
    const storage = ChatStorage.getInstance()
    const { file } = kept
    const write = async (log: ChatLogWriter, snapshot: ChatSnapshot) => {
      const plan = await log.planCooperatively(snapshot)
      if (plan.kind === 'noop') {
        // Nothing to add is only true of the file as it was left.
        const seen = await storage.diskRevision(file)
        if (!log.matchesDiscussionRevision(await storage.loadChat(file), true))
          throw new UiError(uiMessage('streamBError.0550ea75bd'))
        return seen === (await storage.diskRevision(file)) ? seen : ''
      }
      try {
        await storage.saveChat(
          snapshot,
          plan,
          file,
          (disk) => log.matchesDiscussionRevision(disk, true),
          undefined,
          undefined,
          (disk) => !log.matchesDiscussionRevision(disk, true)
        )
      } catch (error) {
        log.interrupted(plan)
        throw error
      }
      const written = storage.writtenRevision(file)
      await log.commitCooperatively(snapshot, plan)
      return written
    }
    let failure: unknown
    if (!kept.joined) {
      try {
        return { file, written: await write(kept.log, separate), log: kept.log }
      } catch (error) {
        failure = error
      }
    }
    const disk = await storage.loadChat(file)
    const log = new ChatLogWriter()
    await log.adoptCooperatively(disk)
    const lines = new Map<Message, string>()
    await recordEvidence(separate.internalMessages, lines)
    const joined =
      disk.metadata?.chatId === separate.metadata.chatId
        ? kept.log.joinFile(
            disk,
            separate.messages,
            separate.internalMessages,
            separate.internalMessages.map((row) => evidenceNow(row, lines)),
            log
          )
        : null
    if (!joined || (joined.reordered && (disk.damaged || disk.torn)))
      throw failure ?? new UiError(uiMessage('streamBError.0550ea75bd'))
    if (joined.reordered) log.rewriteInOrder()
    return { file, written: await write(log, { ...separate, ...joined }), log, joined: true }
  }

  /** The person's own way out while the chat is unsaved: all of it, in a file they can open. */
  async saveCopy(): Promise<string> {
    while (this.writing) await this.writing.catch(() => {})
    const file = this.host.currentChatFile.value
    const operation = this.saveBeside(this.wholeSnapshot(), file, true)
    this.writing = operation.then(
      (): void => {},
      (): void => {}
    )
    try {
      const path = await operation
      if (this.host.currentChatFile.value !== file) {
        this.persistFailed = false
        this.nothingUnsaved()
        this.clearSaveRetry()
      } else if (this.unsaved.value) this.unsaved.value = { ...this.unsaved.value, copy: path }
      return path
    } finally {
      this.writing = null
    }
  }

  private get copyIsCurrent(): boolean {
    const copy = this.separateCopy
    return (
      !!copy &&
      copy.revision === this.host.localRevision &&
      stillThere(copy.file) &&
      copy.written === revisionOf(copy.file)
    )
  }

  /** Whether closing now would lose something no file holds. */
  get losesUnsaved(): boolean {
    return !!this.unsaved.value && !this.copyIsCurrent
  }

  get canRenameChat(): boolean {
    return this.host.kind === 'chat' && !this.host.commentId
  }

  /** Keeps every other writer waiting until this operation settles. */
  async holdWriter<T>(operation: Promise<T>): Promise<T> {
    // Waiters must not inherit another operation's error. The caller still receives it.
    this.writing = operation.then(
      (): void => {},
      (): void => {}
    )
    try {
      return await operation
    } finally {
      this.writing = null
    }
  }

  get titleForRename(): string {
    return this.chatTitle.value || this.fallbackTitle()
  }

  async renameChat(title: string, signal?: AbortSignal): Promise<void> {
    while (this.writing) await this.writing.catch(() => {})
    signal?.throwIfAborted()

    await this.moveChatTitle(title, true)
    // Stop owns the final checkpoint and may be waiting for this tool to settle.
    if (!signal?.aborted) await this.host.saveForRelease()
  }

  async applyAutomaticTitle(title: string, previous: string): Promise<void> {
    while (this.writing) await this.writing.catch(() => {})
    if (!this.manualTitle.value) await this.moveChatTitle(title, false, previous)
  }

  private async moveChatTitle(title: string, manual: boolean, previous?: string): Promise<void> {
    if (this.transcript.displayPages?.phone) await this.host.ensureModelHistory(manual)
    // Another save may have begun while that was loading: two at once write the same rows twice.
    while (this.writing) await this.writing.catch(() => {})
    if (
      !manual &&
      (this.manualTitle.value || (this.chatTitle.value && this.chatTitle.value !== previous))
    )
      return
    // Hold off append checkpoints while Obsidian moves the file.
    this.writing = this.applyChatTitle(title, manual, previous)
    try {
      await this.writing
    } finally {
      this.writing = null
    }
  }

  private async applyChatTitle(title: string, manual: boolean, previous?: string): Promise<void> {
    const file = this.host.currentChatFile.value
    if (file && manual) {
      const renamed = await ChatStorage.getInstance().renameChat(file, title, manual, true)
      if (renamed) this.host.currentChatFile.value = renamed
    }
    // The title can reach disk even if the save throws before confirming it.
    // Leave the move pending so recovery can finish it without another write.
    this.pendingAutomaticRename = file && !manual ? title : undefined
    this.setTitle(title, manual, previous, !manual)
    this.host.markDirty()
    this.host.chatService.saveTabs()
  }

  setTitle(
    title: string,
    manual = false,
    previous = this.chatTitle.value,
    automatic = false
  ): void {
    this.metadataIntent.noteTitle(
      previous || undefined,
      title,
      manual,
      this.manualTitle.value,
      automatic
    )
    if (manual) this.manualTitle.value = true
    this.chatTitle.value = title
  }

  /** Marks the chat changed and writes it immediately. */
  async save(): Promise<void> {
    this.host.markDirty()
    await this.host.flush()
  }

  /** A presentation release may proceed only when the last flush left no local work behind. */
  async saveForRelease(): Promise<void> {
    await this.host.save()
    // A second refusal is what sends the conversation to a file of its own. A discussion never
    // moves, and what is being done to it now must not succeed behind its own reported failure.
    if (this.dirty && this.persistFailed && this.host.currentChatFile.value && !this.host.commentId)
      await this.host.save()
    // Automatic flush is deliberately best-effort: it logs write errors and keeps dirty=true.
    // Releasing/closing must not mistake that fulfilled Promise for a durable save, nor one that
    // began meanwhile, or a look at the file, for a refusal.
    while (this.writing) await this.writing.catch(() => {})
    // Something was said while that was being written.
    if (this.dirty && !this.persistFailed) await this.host.flush()
    if (this.dirty) throw new UiError(uiMessage('streamBError.dee0fd6565'))
  }

  /** Inspect current source after an expansion's write/confirmation failed, without replaying it. */
  async reconcileFailedExpansion(): Promise<{ metadata: ChatMetadata; unchanged: boolean }> {
    const file = this.host.currentChatFile.value
    const id = this.host.commentId
    if (!file || !id || this.writing || this.host.isBusy || this.host.isMidTurn)
      throw new UiError(uiMessage('streamBError.80d27f4757'))
    const path = file.path,
      version = this.host.conversationVersion.value,
      revision = this.host.localRevision
    const main = await inspectMainChat(GlobalStore.getInstance().app, file)
    if (!main?.metadata || main.metadata.commentId !== id || main.metadata.commentLocation !== path)
      throw new UiError(uiMessage('streamBError.97188092c4'))
    // Refresh the exact file binding too; a failed readback left its pre-write observation stale.
    const { snapshot: saved, identity } = await ChatStorage.getInstance().prepareDiscussion(
      file,
      undefined,
      { recover: false }
    )
    const metadata = saved.metadata
    if (
      !metadata ||
      saved.torn ||
      saved.damaged ||
      identity !== id ||
      metadata.commentLocation !== path ||
      (metadata.kind && metadata.kind !== 'chat' && metadata.kind !== 'comment') ||
      this.host.destroyed ||
      this.host.currentChatFile.value !== file ||
      file.path !== path ||
      this.host.conversationVersion.value !== version ||
      this.host.localRevision !== revision
    )
      throw new UiError(uiMessage('streamBError.ab47750c92'))
    // No confirmed change: preserve local pending work; the caller can restore its old binding.
    if (this.log.matchesDiscussionRevision(saved)) return { metadata, unchanged: true }
    // Never replace local edits that arrived during the failed write, or merge a foreign history
    // by adopting its checkpoint under the stale in-memory conversation.
    if (
      this.lastWriteRevision !== revision ||
      JSON.stringify(saved.messages) !== JSON.stringify(this.transcript.allChatMessages) ||
      JSON.stringify(saved.internalMessages) !== JSON.stringify(this.transcript.allInternalMessages)
    )
      throw new UiError(uiMessage('streamBError.cfe8f23fc1'))
    if (this.persistTimer !== null) window.clearTimeout(this.persistTimer)
    this.persistTimer = null
    this.dirty = false
    this.persistFailed = false
    const restoring = this.host.attentionState.restoringAttention
    this.host.attentionState.restoringAttention = true
    try {
      await this.host.restoreLoadedChat(file, saved, {
        keepLeaf: this.transcript.activeLeafId,
        readOnly: true,
        fallbackKind: 'comment',
      })
    } finally {
      this.host.attentionState.restoringAttention = restoring
    }
    return { metadata, unchanged: false }
  }

  /** Explicit folder creation persists even an empty chat, before its first turn. */
  async createInDirectory(directory: string): Promise<void> {
    if (this.transcript.displayPages) await this.host.ensureCompleteHistory()
    if (this.host.currentChatFile.value) return
    const settleIntent = this.metadataIntent.capture()
    const snapshot = this.snapshotForWrite()
    const plan = this.log.plan(snapshot)
    const file = await ChatStorage.getInstance().saveChat(
      snapshot,
      plan,
      undefined,
      undefined,
      directory,
      undefined,
      undefined,
      this
    )
    if (!file) throw new UiError(uiMessage('chatTree.createFailed'))
    settleIntent()
    this.host.commentIdentity = snapshot.metadata.commentId
    this.log.commit(snapshot, plan)
    this.host.chat.pinAccessFolderOnFirstSave(snapshot.metadata.treeFolderId)
    this.host.currentChatFile.value = file
    this.host.chatService.folders.noteFile(file, snapshot.metadata.treeFolderId)
    this.host.chatService.saveTabs()
  }

  async writeNow(): Promise<void> {
    const started = performance.now()
    // Planning yields, and an unload clears the session meanwhile. The write keeps its target,
    // or the conversation would be saved again as a new file.
    const target = this.host.currentChatFile.value || undefined
    this.host.localRevision++
    // Nothing to write and nowhere to write it: a tab nobody has typed into yet. Once a file
    // exists — a comment's, written before its first turn — a meta change is worth a save.
    if (
      this.transcript.allChatMessages.length === 0 &&
      !this.host.queuedMessages.value.length &&
      !this.host.currentChatFile.value &&
      !this.host.effectiveNodeScope.length
    )
      return

    if (
      this.transcript.displayPages &&
      !this.transcript.displayPages.phone &&
      this.transcript.allChatMessages.length !==
        this.transcript.displayPages.snapshot.messages.length
    )
      await this.host.ensureCompleteHistory()
    const phone = this.transcript.displayPages?.phone
    const acceptingAutomaticTitle = this.metadataIntent.hasAutomaticTitleEdit
    let confirmMetadata = this.captureWriteIntent()
    let snapshot = this.snapshotForWrite()
    let plan =
      this.transcript.displayPages && !phone
        ? this.log.plan(snapshot)
        : await this.log.planCooperatively(snapshot)
    if (plan.kind !== 'noop' && this.transcript.displayPages && (!phone || phone.prepare)) {
      await this.host.ensureModelHistory(false)
      confirmMetadata = this.captureWriteIntent()
      snapshot = this.snapshotForWrite()
      plan = await this.log.planCooperatively(snapshot)
    }
    if (plan.kind === 'noop') {
      confirmMetadata()
      if (this.joinedContent !== undefined) {
        this.adoptSavedMetadata(this.log.committedMetadata())
        this.joinedContent = undefined
      }
      if (target) await this.finishAutomaticRename(target)
      return
    }

    this.attemptedSnapshot = { snapshot, settleIntent: confirmMetadata }
    this.lastWriteRevision = this.host.localRevision
    let file: TFile | null
    const planned = performance.now()
    try {
      file = await this.store(
        snapshot,
        plan,
        target,
        this.host.destroyed ? phone : this.transcript.displayPages?.phone
      )
      if (file) this.transcript.savedPrivateCount = snapshot.internalMessages.length
    } finally {
      console.debug('[Abele] Chat save', {
        plan: plan.kind,
        planningMs: planned - started,
        elapsedMs: performance.now() - started,
      })
    }
    if (!file) return
    confirmMetadata()
    if (this.joinedContent !== undefined || this.recoverBranch || this.recoverOverrides)
      this.adoptSavedMetadata(snapshot.metadata)
    this.joinedContent = undefined

    this.host.commentIdentity = snapshot.metadata.commentId
    this.host.applyAttentionTruth(snapshot.metadata, false)
    this.host.localRevision++
    this.host.chat.pinAccessFolderOnFirstSave(snapshot.metadata.treeFolderId)
    this.host.currentChatFile.value = file
    if (this.pendingAutomaticRename) {
      const verified = ChatStorage.getInstance().writtenRevision(file) === revisionOf(file)
      if (verified) file = await this.finishAutomaticRename(file, snapshot.metadata)
      else if (acceptingAutomaticTitle && !this.host.destroyed) this.host.markDirty()
      else file = await this.finishAutomaticRename(file)
    }
    this.watchFile()
    if (!target) this.lookIfReplaced(file)
    this.host.chatService.folders.noteFile(file, snapshot.metadata.treeFolderId)
    // The first moment a new chat has a path to key its index entry on.
    this.host.mirrorNoteLinks()

    // Update tab state so new chats get persisted
    this.host.chatService.saveTabs()
  }

  private async finishAutomaticRename(file: TFile, confirmed?: ChatMetadata): Promise<TFile> {
    const title = this.pendingAutomaticRename
    if (!title || this.host.destroyed || !stillThere(file)) return file
    const revision = revisionOf(file)
    const path = file.path
    const storage = ChatStorage.getInstance()
    const modifications = storage.modificationCount(file)
    try {
      const metadata =
        confirmed ?? (await parseChatMetadataCooperatively(await this.host.readChatFile(file)))
      if (
        this.host.destroyed ||
        path !== file.path ||
        revision !== revisionOf(file) ||
        modifications !== storage.modificationCount(file) ||
        !stillThere(file)
      )
        return file
      if (!metadata) return file
      if (metadata.title !== title || metadata.manualTitle) {
        this.pendingAutomaticRename = undefined
        return file
      }
      const renamed = await storage.renameChat(file, title, false, true)
      this.pendingAutomaticRename = undefined
      if (renamed) {
        this.host.currentChatFile.value = renamed
        if (!confirmed) this.host.chatService.saveTabs()
      }
      return renamed ?? file
    } catch (error) {
      console.warn('[Abele] Could not move the chat to its generated title', error)
      return file
    }
  }

  private captureWriteIntent(): () => void {
    const saved = this.log.committedMetadata()
    return this.metadataIntent.capture(
      !this.recoverOverrides ||
        !saved ||
        this.metadataIntent.replacesAgentOverrides ||
        this.host.chat.matchesSavedAgent(saved)
    )
  }

  snapshotForWrite(): ChatSnapshot {
    const snapshot = this.host.captureSnapshot()
    const saved = this.log.committedMetadata()
    if (!saved) return snapshot
    if (this.recoverOverrides) {
      const ownsAgentSettings =
        this.metadataIntent.replacesAgentOverrides || this.host.chat.matchesSavedAgent(saved)
      const settings = this.metadataIntent.applySettings(
        ownsAgentSettings
          ? {
              ...saved,
              openToolSections: saved.openToolSections ?? saved.revealedToolGroups,
              interceptors: this.host.chat.savedInterceptors(saved),
            }
          : saved,
        ownsAgentSettings ? { interceptors: this.host.chat.defaultInterceptors() } : undefined,
        ownsAgentSettings
      )
      for (const key of CHAT_SETTINGS) Object.assign(snapshot.metadata, { [key]: settings[key] })
      if (ownsAgentSettings) {
        const mirrors = legacyFields(settings.interceptors ?? [])
        Object.assign(snapshot.metadata, {
          interceptorAgentId: settings.interceptors && mirrors.interceptorAgentId,
          interceptorContextDepth: settings.interceptors && mirrors.interceptorContextDepth,
          interceptorReplyOnly: settings.interceptors && mirrors.interceptorReplyOnly,
          interceptorChecks:
            settings.interceptors && mirrors.interceptorChecks !== 'message'
              ? mirrors.interceptorChecks
              : undefined,
          interceptorScript: settings.interceptors && (mirrors.interceptorScript || undefined),
          interceptorPattern: settings.interceptors && (mirrors.interceptorPattern || undefined),
        })
        const overrides = this.host.chat.recoveredOverrides(saved)
        snapshot.metadata.agentId = this.host.chat.recoveredAgentId(saved)
        snapshot.metadata.overrides =
          saved.overrides !== undefined ||
          Object.values(overrides).some((value) => value !== undefined)
            ? overrides
            : undefined
        snapshot.metadata.providerId = overrides.providerId ?? snapshot.metadata.providerId
        snapshot.metadata.modelId = overrides.modelId ?? snapshot.metadata.modelId
        if (!this.metadataIntent.replacesScope) snapshot.metadata.scopeMarks = saved.scopeMarks
      } else {
        for (const key of [...AGENT_BINDING_SETTINGS, ...AGENT_CHAT_SETTING_MIRRORS])
          Object.assign(snapshot.metadata, { [key]: saved[key] })
      }
    }
    if (this.recoverBranch && !this.metadataIntent.branch) {
      snapshot.metadata.activeLeafId = saved.activeLeafId
      snapshot.metadata.pendingBranchCut = saved.pendingBranchCut
    }
    return snapshot
  }

  private adoptSavedMetadata(saved: ChatMetadata | null): void {
    if (!saved || this.host.destroyed) return
    const settings = this.metadataIntent.applySettings(saved)
    this.host.chat.messageComments.value = settings.comments ?? []
    this.host.chat.summary.value = settings.summary ?? ''
    this.chatTitle.value = settings.title ?? ''
    this.manualTitle.value = settings.manualTitle === true
    if (this.recoverOverrides) {
      this.host.chat.adoptJoinedOverrides(saved, this.host.isMidTurn)
    }
    if (this.recoverBranch) this.adoptBranchWhenIdle(saved)
  }

  private adoptBranchWhenIdle(saved: ChatMetadata): void {
    if (this.host.isMidTurn) return
    this.recoverBranch = false
    if (this.metadataIntent.branch) return
    const leaf = saved.activeLeafId
    if (!leaf || !this.transcript.allChatMessages.some(({ id }) => id === leaf)) return
    this.transcript.activeLeafId = leaf
    this.transcript.pendingBranchCut = saved.pendingBranchCut === leaf ? leaf : undefined
    this.transcript.updateVisibleMessages()
  }

  /** One planned write to the chat's own file, and the writer told how it went. */
  private async store(
    snapshot: ChatSnapshot,
    plan: Exclude<ChatWritePlan, { kind: 'noop' }>,
    target: TFile | undefined,
    phone: PhoneHistory | undefined
  ): Promise<TFile | null> {
    const { log } = this
    const baseline = log.committedMetadata()
    const before = target && revisionOf(target)
    const verifiedBefore = !!target && this.queueRevisionMatches(toRaw(target))
    const starting = this.host.pendingToolCalls.value
      .map(({ id }) => id)
      .filter((id) => snapshot.metadata.attention?.tools?.[id] === 'executing')
      .filter((id) => !this.host.attentionState.ownStarts.has(id))
    // Before the write, whose arrival is noticed before it returns.
    for (const id of starting) this.host.attentionState.ownStarts.add(id)
    const offeredQueue = snapshot.metadata.queuedMessages
    let answered = false
    try {
      const storage = ChatStorage.getInstance()
      const file = await storage.trackQueueWrite(target, snapshot, () =>
        storage.saveChat(
          snapshot,
          plan,
          target,
          (parsed) => log.matchesDiscussionRevision(parsed, plan.kind === 'rewrite'),
          undefined,
          phone,
          (parsed) => {
            answered = this.host.attentionState.answeredIn(parsed, starting).size > 0
            return (
              answered ||
              log.wouldLose(parsed, snapshot.messages, snapshot.internalMessages.length) ||
              log.wouldRepeat(parsed, plan)
            )
          },
          this,
          this.joinedContent,
          baseline
            ? (disk) =>
                canPublishIntentFields(baseline, snapshot.metadata, disk, plan.kind === 'rewrite')
            : undefined,
          target ? undefined : this.host.sending.bindNewQueue()
        )
      )
      if (file) {
        // Before anything else is waited for: another tab may write the file next.
        const written = ChatStorage.getInstance().writtenRevision(file)
        const modifications = storage.writtenModificationCount(file)
        const line = ChatStorage.getInstance().lineOf(file)
        await log.commitCooperatively(snapshot, plan)
        this.host.sending.noteWritten(snapshot.messages, file)
        if (this.log === log) {
          if (modifications !== undefined && (!target || verifiedBefore)) {
            this.queueRevision = { file: toRaw(file), revision: written, modifications }
            this.verifiedQueueMetadata = snapshot.metadata
          }
          this.noteOwnWrite(written, line)
          if (!this.host.destroyed && written && target?.path === file.path) {
            const committed = new Set(snapshot.metadata.queuedMessages?.map(({ id }) => id))
            this.host.sending.receiveQueueMetadata(snapshot.metadata)
            // The locked merge only drops a device-owned entry with positive evidence.
            this.host.sending.settleQueuedEntries(
              new Set(
                offeredQueue
                  ?.filter((q) => q.ownerDeviceId && !committed.has(q.id))
                  .map(({ id }) => id)
              )
            )
            this.host.sending.noteQueueCommit(snapshot.metadata)
            this.host.sending.resumeQueueAfterCheck()
          }
        }
      }
      return file
    } catch (error) {
      // Refused before anything was written: the start found there is somebody else's. So is any
      // start found there later, when this one did not reach the file.
      if (answered) for (const id of starting) this.host.attentionState.ownStarts.delete(id)
      else if (target && starting.length) {
        const disk = phone
          ? null
          : await this.host
              .readChatFile(toRaw(target))
              .then(parseChatCooperatively)
              .catch((): null => null)
        for (const id of starting)
          if (disk ? !disk.metadata?.attention?.tools?.[id] : revisionOf(target) === before)
            this.host.attentionState.ownStarts.delete(id)
      }
      log.interrupted(plan)
      throw error
    }
  }

  /** Reconcile only an intact main file; backup recovery belongs to the ordinary open path. */
  async reconcileForSelectionReturn(isCurrent = () => true): Promise<void> {
    const file = this.host.currentChatFile.value
    const version = this.host.conversationVersion.value
    const previous = this.selectionReconciliation
    // Two opens may inspect the same external revision. The first adoption changes local
    // refs; serialize the second read so it does not mistake that adoption for a user edit.
    // Every caller still owns its own cancellation and source-version checks.
    const operation = (async () => {
      if (previous) await previous.catch(() => {})
      if (!isCurrent()) return
      if (
        this.host.destroyed ||
        this.host.currentChatFile.value !== file ||
        this.host.conversationVersion.value !== version
      )
        throw new UiError(uiMessage('streamB.theSelectionSourceChangedOpenTheLink.cedf06'))
      await this.reconcileSelectionSnapshot(isCurrent)
      if (isCurrent()) await CommentService.getInstance().inheritNodeScope(this.host.chat)
    })()
    this.selectionReconciliation = operation
    try {
      await operation
    } finally {
      if (this.selectionReconciliation === operation) this.selectionReconciliation = null
    }
  }

  private async reconcileSelectionSnapshot(isCurrent: () => boolean): Promise<void> {
    const file = this.host.currentChatFile.value
    const version = this.host.conversationVersion.value
    if (!file) throw new UiError(uiMessage('streamBError.92f4905c24'))
    while (this.writing) await this.writing
    if (!isCurrent()) return
    if (
      this.transcript.displayPages &&
      !this.discussionNeedsReconciliation &&
      !this.host.commentIdentity &&
      `${file.stat.mtime}:${file.stat.size}` === this.transcript.displayRevision &&
      toRaw(GlobalStore.getInstance().app.vault.getAbstractFileByPath(file.path)) === toRaw(file)
    )
      return
    if (this.transcript.displayPages?.phone) return this.transcript.displayPages.phone.check()
    const localRevision = this.host.localRevision
    // A writer may start during this read. Never inspect or adopt its recovery copy: if the
    // main file is torn, selection return uses the conversation already held in memory.
    const main = await inspectMainChat(GlobalStore.getInstance().app, file)
    const result = main
      ? (await ChatStorage.getInstance().prepareDiscussion(file, undefined, { recover: false }))
          .snapshot
      : null
    if (!isCurrent()) return
    if (
      this.host.destroyed ||
      this.host.currentChatFile.value !== file ||
      this.host.conversationVersion.value !== version
    )
      throw new UiError(uiMessage('streamB.theSelectionSourceChangedOpenTheLink.cedf06'))
    if (this.host.localRevision !== localRevision)
      throw new UiError(uiMessage('streamBError.0bda7be5eb'))
    if (!result || this.log.matches(result)) return
    if (
      this.dirty ||
      this.writing ||
      this.host.isBusy ||
      this.host.isMidTurn ||
      this.host.moving.value
    )
      throw new UiError(uiMessage('streamBError.4d4b0467c4'))
    // Do not use load/reset: reset saves the old snapshot and retires the local draft.
    this.host.abortBackground()
    this.host.readGuard.settle()
    this.host.results.settle()
    this.host.summarizer.forgetRecap()
    this.host.errorPresentation.value = null
    this.host.error.value = null
    this.host.turn.lastModelId = ''
    const restoring = this.host.attentionState.restoringAttention
    this.host.attentionState.restoringAttention = true
    try {
      await this.host.restoreLoadedChat(file, result, {
        keepLeaf: this.transcript.activeLeafId,
        readOnly: true,
      })
    } finally {
      this.host.attentionState.restoringAttention = restoring
    }
  }

  async reconcileDiscussionIdentity(metadata: ChatMetadata): Promise<void> {
    if (
      !metadata.commentId ||
      (metadata.commentId === this.host.commentIdentity && !this.discussionNeedsReconciliation)
    )
      return
    this.discussionNeedsReconciliation = true
    // A busy holder can display the incoming identity, but its old log revision remains
    // fenced at storage. Never label or overwrite the arrival with a local assignment.
    this.host.commentIdentity = metadata.commentId
    await this.host.reconcileForSelectionReturn()
    this.discussionNeedsReconciliation = false
  }

  fallbackTitle(): string {
    const firstUser = this.transcript.allChatMessages.find((m) => m.role === 'user')
    const snippet = firstUser
      ? firstUser.content.slice(0, FALLBACK_TITLE_LENGTH).replace(/\n/g, ' ')
      : 'Chat'
    return `${dayjs(firstUser?.timestamp ?? this.fallbackTitleTime).format('YYYY-MM-DD HH-mm')} ${snippet}`
  }
}
