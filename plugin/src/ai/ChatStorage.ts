import { moveQueueEntries } from './session/queueProvenance'
import { mergeQueueForWrite } from './queueWithdrawals'
import {
  confirmWholeChat,
  phoneChatReferences,
  phoneChatPages,
  needsDesktop,
  type PhoneHistory,
} from './phoneChatPages'
import type { chatPreview } from './chatPreview'
import { ChatHistoryIndex, snapshotTimes } from './chatHistoryIndex'
import { pageOpenChat, requireSmallChat } from './chatReadPolicy'
import { COMPACT_MARKER } from './log/chatRecords'
import { adapterEngineReceiver, adapterPathGate } from '@/sync/vaultPathLinks'
import { bytesToHex } from '@noble/hashes/utils'
import { UiError, uiMessage } from '@/i18n/streamBErrors'

import { GlobalStore } from '@/stores/GlobalStore'
import {
  ChatDiscussions,
  commentsFolder,
  type AttentionProjection,
  type PreparedDiscussion,
} from './chatDiscussions'
import { AgentsService } from '@/agents/AgentsService'
import { mergeAttentionTruth, settledAttention } from '@/agents/attention'
import { AbeleConfig } from '@/services/AbeleConfig'
import { Platform, TFile, TFolder, type EventRef, type Vault } from 'obsidian'
import { toRaw } from 'vue'
import { nanoid } from 'nanoid'
import dayjs from 'dayjs'
import { getAvailablePath } from '@/helpers/vaultUtils'
import { renderTemplate } from '@/helpers/notesUtils'
import { DATE_FORMAT } from '@/constants/dates'
import { AiChatHistoryEntry, type ChatMessage, type ChatMetadata, type TouchedNote } from './types'
import { isDiscussion } from './commentIdentity'
import { RunStorage, isRunTranscript } from './RunStorage'
import {
  chatCopyPath,
  deferChat,
  deferRecovery,
  inspectChat,
  rewriteChat,
  rewriteSettled,
} from './chatCopy'
import { leftPaths, movedPath, type PathRename } from './noteRenames'
import {
  chatPrefix,
  encodeRewriteCopy,
  identifyRewriteBytes,
  type ChatPrefix,
} from './chatRewriteIdentity'
import { ChatService } from './ChatService'
import {
  pendingAppend,
  reconcileAttempt,
  readableId,
  type PendingAppend,
} from './chatAppendEvidence'
import { appendOrdinary, ChatAppendRevisionChanged, chatStamp } from './chatTailAppend'
import {
  ChatPages,
  browserChatPageDisk,
  coldDisplayPages,
  type OpenChatPages,
  type ChatPageChanges,
} from './chatPages'
import {
  appendBase,
  appendOwner,
  appendedChatMetadata,
  finishChatWorkCooperatively,
  compactionDigest,
  parseChat,
  parseChatCooperatively,
  parseColdChatDisplay,
  parseChatMetadata,
  parseChatMetadataCooperatively,
  serializeChat,
  serializeMetadata,
  writtenChatMessages,
  type ChatSnapshot,
  type ChatWritePlan,
  type ParsedChat,
  type ChatAttentionSnapshot,
} from './ChatLog'

const PAGED_CHAT_MIN_BYTES = 64 * 1024

function assertChatTarget(content: string): void {
  if (isRunTranscript(content)) throw new UiError(uiMessage('streamBError.79654b25ba'))
}

interface AppendCheckpoint {
  path: string
  // Without a revision the prefix is only usable for a locked byte comparison.
  revision?: string
  metadata: ChatMetadata
  toolResolutions: Set<string>
  helperMessages: Map<string, ChatMessage>
  stamp?: string
  source?: string
  prefix?: ChatPrefix
  awaitingModify?: boolean
  published?: boolean
}

function inlineImages(messages: ChatSnapshot['internalMessages']) {
  const images = new Map<string, string>()
  for (const message of messages) {
    if (message.role !== 'user' || !Array.isArray(message.content)) continue
    for (const part of message.content) {
      if (part?.type !== 'image_url') continue
      const url = part.image_url?.url
      if (typeof url === 'string' && url.length >= 4096 && url.startsWith('data:image/'))
        images.set(url, url)
    }
  }
  return images
}

/** Chat files deleted here on purpose, not ones that went away by themselves. */
const deletedHere = new WeakSet<TFile>()

export const wasDeletedHere = (file: TFile): boolean => deletedHere.has(toRaw(file))

export class ChatStorage {
  private readonly appendSources = new WeakMap<TFile, { source: string; chars: number }>()
  private readonly uncertain = new WeakMap<object, PendingAppend>()
  private readonly appendCheckpoints = new WeakMap<TFile, AppendCheckpoint>()
  private readonly loadedWholeAbovePagingLimit = new WeakSet<TFile>()
  private readonly ordinaryAppends = new WeakSet<TFile>()
  private readonly modificationCounts = new WeakMap<TFile, number>()
  private readonly pageDisk = browserChatPageDisk()
  private readonly pages = this.pageDisk ? new ChatPages(this.pageDisk) : null

  // The vault owns TFiles even after their tabs close. Only the most recently
  // used checkpoint needs chunks for the locked append. Other files revalidate.
  private latestPrefix?: WeakRef<AppendCheckpoint>

  /**
   * Files whose creation failed, by the path asked for, with what was to be in them. Each belongs
   * to the session that tried: one that landed all the same may alone hold what was said there.
   */
  private readonly leftovers = new WeakMap<
    object,
    Map<string, { path: string; content: string; chatId?: string }>
  >()

  /** `base` is what the bytes before an append were known by. */
  private publishCheckpoint(file: TFile, checkpoint: AppendCheckpoint, base?: string) {
    if (checkpoint.prefix) {
      const previous = this.latestPrefix?.deref()
      if (previous) previous.prefix = undefined
      checkpoint.source = bytesToHex(checkpoint.prefix.state.clone().digest())
      this.appendSources.set(file, {
        source: checkpoint.source,
        chars: checkpoint.prefix.chars,
      })
      this.latestPrefix = new WeakRef(checkpoint)
      const { source, revision } = checkpoint
      const known = this.lines.get(file)
      const goesOn = known && (known.source === base || known.source === source)
      this.lines.set(file, { line: goesOn ? known.line : {}, source, revision })
    }
    this.appendCheckpoints.set(file, checkpoint)
  }

  private pageKey(file: TFile): string {
    const vault = GlobalStore.getInstance().app.vault
    return vault.getResourcePath(file).replace(/[?#].*$/, '')
  }

  private pageRevision(file: TFile): string {
    return `${file.stat.mtime}:${file.stat.size}`
  }

  private currentAppendCheckpoint(file: TFile): AppendCheckpoint | undefined {
    const checkpoint = this.appendCheckpoints.get(toRaw(file))
    return checkpoint?.path === file.path && checkpoint.revision === this.pageRevision(file)
      ? checkpoint
      : undefined
  }

  hasPublishedLocalRevision(file: TFile): boolean {
    return this.currentAppendCheckpoint(file)?.published === true
  }

  private readonly writtenRevisions = new WeakMap<
    TFile,
    { revision: string; modifications: number }
  >()

  private readonly queueWrites = new WeakMap<
    TFile,
    {
      path: string
      revision: string
      metadata: ChatMetadata
      sent: Set<string>
      awaitingModify: boolean
      modifications: number
    }
  >()
  private readonly pendingQueueWrites = new WeakMap<TFile, Promise<void>>()

  modificationCount(file: TFile): number {
    return this.modificationCounts.get(toRaw(file)) ?? 0
  }

  /** Queue evidence from a local publication, reusable only for its confirmed revision. */
  async queueWriteEvidence(file: TFile) {
    file = toRaw(file)
    await this.pendingQueueWrites.get(file)
    const receipt = this.queueWrites.get(file)
    return receipt?.path === file.path &&
      receipt.revision === this.pageRevision(file) &&
      receipt.modifications === this.modificationCount(file)
      ? receipt
      : undefined
  }

  trackQueueWrite(
    file: TFile | undefined,
    snapshot: ChatSnapshot,
    write: () => Promise<TFile | null>
  ) {
    if (!file) return write()
    file = toRaw(file)
    const target = file
    const path = target.path
    const offered = snapshot.metadata.queuedMessages
    const operation = Promise.resolve()
      .then(write)
      .then((saved) => {
        const confirmed = saved && this.writtenRevisions.get(toRaw(saved))
        if (confirmed && confirmed.revision && toRaw(saved) === target && target.path === path)
          this.publishQueueWrite(
            target,
            confirmed.revision,
            confirmed.modifications,
            snapshot,
            offered
          )
        return saved
      })
    const pending = operation.then(
      () => {},
      () => {}
    )
    this.pendingQueueWrites.set(target, pending)
    void pending.then(() => {
      if (this.pendingQueueWrites.get(target) === pending) this.pendingQueueWrites.delete(target)
    })
    return operation
  }

  private publishQueueWrite(
    file: TFile,
    revision: string,
    modifications: number,
    snapshot: ChatSnapshot,
    offered?: ChatMetadata['queuedMessages']
  ): void {
    if (modifications !== this.modificationCount(file)) return
    const relevant = new Set(snapshot.settledQueueIds)
    for (const { id } of offered ?? []) relevant.add(id)
    for (const { id } of snapshot.metadata.withdrawnQueue ?? []) relevant.add(id)
    const sent = new Set<string>()
    if (relevant.size) for (const { id } of snapshot.messages) if (relevant.has(id)) sent.add(id)
    this.queueWrites.set(file, {
      path: file.path,
      revision,
      metadata: snapshot.metadata,
      sent,
      awaitingModify: revision !== this.pageRevision(file),
      modifications,
    })
  }

  /** The file as the last write of this app left it, or '' where that could not be made out. */
  writtenRevision(file: TFile): string {
    return this.writtenRevisions.get(toRaw(file))?.revision ?? ''
  }

  /** The file as the disk has it: a phone tells the vault of its own write only some time later. */
  async diskRevision(file: TFile): Promise<string> {
    try {
      const { adapter } = GlobalStore.getInstance().app.vault
      const stat = Platform.isPhone ? await adapter.stat(file.path) : null
      return stat ? `${stat.mtime}:${stat.size}` : this.pageRevision(file)
    } catch {
      // The write is over and went well: not knowing this only costs another look at the file.
      return ''
    }
  }

  writtenModificationCount(file: TFile): number | undefined {
    return this.writtenRevisions.get(toRaw(file))?.modifications
  }

  /** `seen` is how the file was before its bytes were compared: only the same now stands for them. */
  private async noteWritten(file: TFile, seen: string): Promise<void> {
    const same = seen && seen === (await this.diskRevision(file))
    this.writtenRevisions.set(toRaw(file), {
      revision: same ? seen : '',
      modifications: this.modificationCount(file),
    })
  }

  /**
   * Every state of a file that this app has got by adding to one it knew byte for byte shares a
   * line. Whoever has read or written the file on that line knows that nothing of it is gone,
   * without reading a long one again for each thing another tab says in it.
   */
  private readonly lines = new WeakMap<TFile, { line: object; source: string; revision?: string }>()
  private readonly readRevisions = new WeakMap<
    ParsedChat,
    { file: TFile; path: string; revision: string; modifications: number | undefined }
  >()

  revisionRead(parsed: ParsedChat, file: TFile): string | undefined {
    const read = this.readRevisions.get(parsed)
    if (read?.file !== file || read.path !== file.path) return undefined
    if (read.modifications !== this.modificationCounts.get(file)) {
      // The change can preserve the file stat, which also keys local write evidence.
      if (this.queueWrites.get(file)?.revision === read.revision) this.queueWrites.delete(file)
      return undefined
    }
    return read.revision
  }

  private readonly readLines = new WeakMap<ParsedChat, object>()

  /** The line the file is on now, unless somebody else has written it since. */
  lineOf(file: TFile): object | undefined {
    const known = this.lines.get(toRaw(file))
    return known?.revision === this.pageRevision(file) ? known.line : undefined
  }

  /** The line a chat was on when it was loaded. */
  lineRead(parsed: ParsedChat): object | undefined {
    return this.readLines.get(parsed)
  }

  pendingOrdinaryAppend(file: TFile): Promise<unknown> | undefined {
    file = toRaw(file)
    if (this.ordinaryAppends.has(file)) return this.discussions.pendingWrite(file)
  }

  async navigationCheckpoint(file: TFile) {
    file = toRaw(file)
    let checkpoint = this.currentAppendCheckpoint(file)
    const pending = this.pendingOrdinaryAppend(file)
    if (!checkpoint && pending !== undefined) {
      await pending.catch(() => {})
      checkpoint = this.currentAppendCheckpoint(file)
    }
    if (checkpoint)
      return { metadata: checkpoint.metadata, helpers: checkpoint.helperMessages.values() }
  }

  private updateHelperMessages(helpers: Map<string, ChatMessage>, messages: ChatMessage[]): void {
    for (const message of messages)
      if (message.subAgentRun) helpers.set(message.id, message)
      else helpers.delete(message.id)
  }

  private addToolResolutions(ids: Set<string>, messages: ChatMessage[]): void {
    for (const message of messages)
      if (
        message.toolCallId &&
        (message.toolResult !== undefined || message.toolStatus === 'rejected')
      )
        ids.add(message.toolCallId)
  }

  private async largeRecovery(file: TFile) {
    if (!Platform.isPhone) return false
    const { app } = GlobalStore.getInstance()
    const adapter = app.vault.adapter
    const path = chatCopyPath(app, file.path)
    if (!(await adapter.exists(path))) return false
    const stat = await adapter.stat(path)
    return !stat || pageOpenChat({ stat })
  }

  async recentPages(file: TFile, interactive = true): Promise<OpenChatPages | null> {
    const fallback = interactive ? confirmWholeChat : needsDesktop
    if (pageOpenChat(file)) {
      file = toRaw(file)
      this.bindDiscussionVault()
      const { app } = GlobalStore.getInstance()
      const copy = () => app.vault.adapter.exists(chatCopyPath(app, file.path))
      const recovery = await copy()
      let revision = this.pageRevision(file)
      let changes = this.modificationCounts.get(file)
      let lateSize: number | undefined
      const publish = (size: number) => {
        revision = this.pageRevision(file)
        changes = this.modificationCounts.get(file)
        lateSize = file.stat.size === size ? undefined : size
      }
      const current = () => {
        if (toRaw(app.vault.getAbstractFileByPath(file.path)) !== file) return false
        if (lateSize === file.stat.size) publish(file.stat.size)
        return revision === this.pageRevision(file) && changes === this.modificationCounts.get(file)
      }
      const source = async (matches?: (message: ChatMessage) => boolean) => {
        if (!current()) throw new UiError(uiMessage('streamBError.c85c1160fb'))
        const pages = await phoneChatPages(
          app.vault,
          () => file.path,
          revision,
          current,
          publish,
          matches
        )
        if (!current()) throw new UiError(uiMessage('streamBError.c85c1160fb'))
        if (!pages) throw new UiError(uiMessage('chat.damagedHistory'))
        if (recovery || (await copy())) {
          pages.phone = { ...pages.phone, writable: false, append: needsDesktop }
          pages.snapshot.internalMessages = []
        }
        this.readRevisions.set(pages.snapshot, {
          file,
          path: file.path,
          revision,
          modifications: changes,
        })
        return pages
      }
      const cached = !recovery && (await this.cachedPages(file))
      if (cached && !isDiscussion(cached.snapshot.metadata) && current()) {
        const count = cached.remaining + cached.snapshot.messages.length
        const older = cached.older.bind(cached)
        cached.phone = {
          writable: false,
          append: needsDesktop,
          check: () => {
            if (!current()) throw new UiError(uiMessage('streamBError.c85c1160fb'))
          },
          async prepare(matches) {
            const disk = await source(matches)
            if (
              disk.rootId !== cached.rootId ||
              disk.remaining + disk.snapshot.messages.length !== count ||
              disk.snapshot.messages.at(-1)?.id !== cached.snapshot.messages.at(-1)?.id
            )
              throw new UiError(uiMessage('streamBError.c85c1160fb'))
            return disk
          },
        }
        cached.older = async () => {
          cached.phone.check()
          return older()
        }
        return cached
      }
      try {
        return await source()
      } catch (error) {
        console.debug('[Abele] Bounded chat open failed', error)
        throw error
      }
    }
    if (await this.largeRecovery(file)) return fallback()
    // A write that was cut short is settled by whoever reads the file, which then is another one
    // than the pages were kept for.
    const { app } = GlobalStore.getInstance()
    if (await app.vault.adapter.exists(chatCopyPath(app, file.path))) return null
    return this.cachedPages(file)
  }

  private async cachedPages(file: TFile): Promise<OpenChatPages | null> {
    file = toRaw(file)
    // Small conversations open directly from their source, without a display-cache detour.
    if (file.stat.size < PAGED_CHAT_MIN_BYTES) return null
    this.bindDiscussionVault()
    try {
      // A rewrite that was interrupted is finished by whoever reads the whole file next, and that
      // must not happen under a chat already open from these pages: it could not be saved again.
      const { app } = GlobalStore.getInstance()
      if (await app.vault.adapter.exists(chatCopyPath(app, file.path))) return null
      const revision = this.pageRevision(file)
      const path = file.path
      const modifications = this.modificationCounts.get(file)
      const key = this.pageKey(file)
      const pages = (await this.pages?.open(key, revision)) ?? null
      if (pages) {
        this.readRevisions.set(pages.snapshot, { file, path, revision, modifications })
        const older = pages.older.bind(pages)
        pages.older = async () => {
          try {
            return await older()
          } catch (error) {
            // A valid tail cannot certify the archive. Let the source fallback rebuild it.
            await this.pageDisk?.removePrefix?.(`${key}/`).catch((cleanupError) => {
              console.debug('[Abele] Could not invalidate incomplete chat pages', cleanupError)
            })
            throw error
          }
        }
      }
      return this.pageRevision(file) === revision &&
        toRaw(GlobalStore.getInstance().app.vault.getAbstractFileByPath(file.path)) === toRaw(file)
        ? pages
        : null
    } catch (error) {
      console.debug('[Abele] Chat display cache unavailable', error)
      return null
    }
  }

  async openDisplayPages(file: TFile, interactive = true): Promise<OpenChatPages | null> {
    const recent = await this.recentPages(file, interactive)
    if (recent || pageOpenChat(file) || file.stat.size < PAGED_CHAT_MIN_BYTES) return recent
    file = toRaw(file)
    const { app } = GlobalStore.getInstance()
    const path = file.path
    const revision = this.pageRevision(file)
    const modifications = this.modificationCounts.get(file)
    const hasCopy = () => app.vault.adapter.exists(chatCopyPath(app, path))
    // Let the authoritative loader inspect and recover an interrupted rewrite.
    if (await hasCopy()) return null
    const display = await this.withNavigationSource(file, parseColdChatDisplay)
    if (!display) return null
    const { parsed, hasInternalMessages, compactedThrough } = display
    if (
      isDiscussion(parsed.metadata) ||
      (parsed.metadata?.kind && parsed.metadata.kind !== 'chat') ||
      (await hasCopy()) ||
      file.path !== path ||
      this.pageRevision(file) !== revision ||
      this.modificationCounts.get(file) !== modifications ||
      toRaw(app.vault.getAbstractFileByPath(path)) !== file
    )
      return null
    const pages = coldDisplayPages(revision, parsed, hasInternalMessages, compactedThrough)
    this.readRevisions.set(pages.snapshot, { file, path, revision, modifications })
    return pages
  }

  private async cachePages(
    file: TFile,
    snapshot: ChatSnapshot,
    changes: ChatPageChanges = {},
    revision = this.pageRevision(file)
  ): Promise<void> {
    if (file.stat.size < PAGED_CHAT_MIN_BYTES || isDiscussion(snapshot.metadata)) return
    try {
      await this.pages?.write(this.pageKey(file), revision, snapshot, {
        ...changes,
        isCurrent: () =>
          this.pageRevision(file) === revision &&
          toRaw(GlobalStore.getInstance().app.vault.getAbstractFileByPath(file.path)) ===
            toRaw(file),
      })
    } catch (error) {
      // The durable transcript has already been saved. A cache failure must not undo it.
      console.debug('[Abele] Could not cache chat display pages', error)
    }
  }
  // Share only overlapping projections. Write verification and recovery must always
  // read independently. Release the source when the last projection finishes.
  private readonly projections = new WeakMap<
    TFile,
    { path: string; revision: string; read: Promise<string>; users: number }
  >()

  /** Passive scans must not pull a large transcript through the phone bridge. */
  deferInventory(file: TFile): boolean {
    return deferChat(file)
  }

  /** A large phone chat needs bounded access unless loaded whole or still at our verified write. */
  requiresBoundedAppend(file: TFile): boolean {
    return (
      pageOpenChat(file) &&
      !this.loadedWholeAbovePagingLimit.has(toRaw(file)) &&
      this.writtenRevision(file) !== this.pageRevision(file)
    )
  }

  /** Content access for the navigation's chat metadata and folder policy files. */
  readNavigationFile(file: TFile, cached = false): Promise<string> {
    requireSmallChat(file)
    return this.withNavigationSource(file, (text) => text, cached)
  }

  // A cold display yields during parsing. Inventory starting in those turns can
  // use the same bytes even though the vault read has already completed.
  private async withNavigationSource<T>(
    file: TFile,
    project: (text: string) => T | Promise<T>,
    cached = false
  ): Promise<T> {
    const vault = GlobalStore.getInstance().app.vault
    if (file.extension !== 'abchat' || file.stat.size < PAGED_CHAT_MIN_BYTES)
      return project(await (cached ? vault.cachedRead(file) : vault.read(file)))
    this.bindDiscussionVault()
    file = toRaw(file)
    const path = file.path
    const revision = this.pageRevision(file)
    let pending = this.projections.get(file)
    if (!pending || pending.path !== path || pending.revision !== revision) {
      pending = { path, revision, read: vault.read(file), users: 0 }
      this.projections.set(file, pending)
    }
    pending.users++
    try {
      return await project(await pending.read)
    } finally {
      if (--pending.users === 0 && this.projections.get(file) === pending)
        this.projections.delete(file)
    }
  }

  /** `change` gets the file as it is at the write, or null for none, and answers what it becomes. */
  async writeFolderAccess(path: string, change: (text: string | null) => string): Promise<void> {
    const vault = GlobalStore.getInstance().app.vault
    const file = vault.getAbstractFileByPath(path)
    if (file instanceof TFile) await vault.process(file, change)
    else await vault.create(path, change(null))
  }

  private static instance: ChatStorage | null = null

  static getInstance(): ChatStorage {
    if (!ChatStorage.instance) {
      ChatStorage.instance = new ChatStorage()
    }
    return ChatStorage.instance
  }

  private readonly history = new ChatHistoryIndex({
    read: (file) => this.readNavigationFile(file),
    changes: (file) => this.modificationCounts.get(file),
    isCommentPath: (path) => this.isCommentPath(path),
  })

  private selectionIdentities = new Map<string, string | undefined>()
  private discussionVault?: Vault
  private discussionEvents: EventRef[] = []
  private readonly discussions = new ChatDiscussions({
    watch: () => this.bindDiscussionVault(),
    read: (file) => GlobalStore.getInstance().app.vault.read(file),
    hasCopy: (file) => {
      const { app } = GlobalStore.getInstance()
      return app.vault.adapter.exists(chatCopyPath(app, file.path))
    },
    metadata: async (file) =>
      (await this.navigationCheckpoint(file))?.metadata ??
      (this.deferInventory(file)
        ? (await this.preview(file))?.metadata
        : await parseChatMetadataCooperatively(await this.readNavigationFile(file))),
    prepare: (file) => this.prepareDiscussion(file),
    noteRename: (file, oldPath) => this.noteDiscussionRename(file, oldPath),
    forgetAppend: (file) => this.appendCheckpoints.delete(toRaw(file)),
    largeRecovery: (file) => this.largeRecovery(file),
  })

  /** The live index, by path. Read by diagnostics, changed only by the discussions themselves. */
  get discussionPaths() {
    return this.discussions.discussionPaths
  }

  private bindDiscussionVault(): void {
    const vault = GlobalStore.getInstance().app.vault
    if (this.discussionVault === vault) return
    for (const event of this.discussionEvents) this.discussionVault?.offref(event)
    this.discussionVault = vault
    this.invalidateDiscussion()
    const changed = (file: import('obsidian').TAbstractFile, modified = false) => {
      if (this.discussionVault === vault && file instanceof TFile && file.extension === 'abchat') {
        this.projections.delete(file)
        const checkpoint = this.appendCheckpoints.get(file)
        // The host may deliver one matching modify notification after resolving append.
        // A different revision or another notification invalidates the checkpoint.
        if (
          modified &&
          checkpoint?.awaitingModify &&
          checkpoint.path === file.path &&
          checkpoint.revision === this.pageRevision(file)
        ) {
          checkpoint.awaitingModify = false
          return
        }
        if (
          modified &&
          Platform.isPhone &&
          checkpoint?.prefix?.bytes === file.stat.size &&
          (checkpoint.awaitingModify || checkpoint.revision === undefined) &&
          checkpoint.path === file.path
        ) {
          checkpoint.revision = undefined
          checkpoint.awaitingModify = false
        } else this.appendCheckpoints.delete(file)
        this.modificationCounts.set(file, (this.modificationCounts.get(file) ?? 0) + 1)
        const receipt = this.queueWrites.get(file)
        if (
          modified &&
          receipt?.awaitingModify &&
          receipt.path === file.path &&
          receipt.revision === this.pageRevision(file)
        ) {
          receipt.awaitingModify = false
          receipt.modifications = this.modificationCount(file)
        } else this.queueWrites.delete(file)

        this.invalidateDiscussion(file.path)
      }
    }
    this.discussionEvents = [
      vault.on('create', changed),
      vault.on('modify', (file) => changed(file, true)),
      vault.on('delete', changed),
      vault.on('delete', (file) => {
        if (file instanceof TFile && file.extension === 'abchat')
          void this.pageDisk
            ?.removePrefix?.(`${this.pageKey(file)}/`)
            .catch((error) =>
              console.debug('[Abele] Could not remove deleted chat display pages', error)
            )
      }),
      vault.on('rename', (file, oldPath) => {
        if (this.discussionVault !== vault) return
        if (file instanceof TFile && file.extension === 'abchat')
          this.noteDiscussionRename(file, oldPath)
        else if (file instanceof TFolder) {
          for (const child of vault.getFiles())
            if (child.extension === 'abchat' && child.path.startsWith(`${file.path}/`))
              this.noteDiscussionRename(child, oldPath + child.path.slice(file.path.length))
        }
      }),
    ]
  }

  /** Provenance is attached synchronously, before a rename handler awaits an existing load. */
  noteDiscussionRename(file: TFile, oldPath: string): void {
    this.bindDiscussionVault()
    file = toRaw(file)
    this.projections.delete(file)
    this.appendCheckpoints.delete(file)
    if (file.path === oldPath) return
    moveQueueEntries(GlobalStore.getInstance().app, `file:${oldPath}`, `file:${file.path}`)
    this.discussions.noteRename(file, oldPath)
  }

  invalidateDiscussion(path?: string): void {
    this.discussions.invalidateDiscussion(path)
  }

  discussionIdAt(path: string): string | undefined {
    return this.discussions.discussionIdAt(path)
  }

  discussionPathFor(id: string): string | undefined {
    return this.discussions.discussionPathFor(id)
  }

  prepareDiscussion(
    file: TFile,
    oldLogicalPath?: string,
    options: { recover?: boolean } = {}
  ): Promise<PreparedDiscussion> {
    return this.discussions.prepareDiscussion(file, oldLogicalPath, options)
  }

  prepareDiscussionAttention(
    file: TFile,
    project: AttentionProjection
  ): Promise<ChatAttentionSnapshot> {
    return this.discussions.prepareDiscussionAttention(file, project)
  }

  transformDiscussion(
    file: TFile,
    change: (content: string) => string,
    check?: () => void
  ): Promise<void> {
    return this.discussions.transformDiscussion(file, change, check)
  }

  rewriteDiscussion(
    file: TFile,
    content: string,
    check: (previous: string) => void,
    retainPublication = false
  ): Promise<void> {
    return this.discussions.rewriteDiscussion(file, content, check, retainPublication)
  }

  findDiscussion(
    id: string,
    passive = false,
    onPrepared?: (prepared: PreparedDiscussion) => void
  ): Promise<TFile | null> {
    return this.discussions.findDiscussion(id, passive, onPrepared)
  }

  discussionFiles(skip?: ReadonlySet<string>): Promise<TFile[]> {
    return this.discussions.discussionFiles(skip)
  }

  /** Rebuild from all chat files, not history: unopened and nested discussions count too. */
  async selectionIdentity(file: TFile): Promise<string | undefined> {
    const { app } = GlobalStore.getInstance()
    if (deferChat(file) && !(await app.vault.adapter.exists(chatCopyPath(app, file.path)))) {
      const { metadata } = await phoneChatReferences(app.vault, file.path)
      return metadata?.type === 'abele-chat' ? metadata.chatId : undefined
    }
    if (pageOpenChat(file) || (await this.largeRecovery(file))) await confirmWholeChat()
    const { metadata } = await inspectChat(app, file)
    return metadata?.type === 'abele-chat' ? metadata.chatId : undefined
  }

  async selectionIdentityIndex(): Promise<{ path: string; chatId?: string }[]> {
    const { app } = GlobalStore.getInstance()
    const next = new Map<string, string | undefined>()
    for (const file of app.vault.getFiles().filter((file) => file.extension === 'abchat')) {
      next.set(file.path, await this.selectionIdentity(file))
    }
    this.selectionIdentities = next
    return [...this.selectionIdentities].map(([path, chatId]) => ({ path, chatId }))
  }

  private resolveChatPath(title: string): string {
    const template = AbeleConfig.getInstance().ai.chatFolder
    const name = title.replace(/[\\/:*?"<>|]/g, '-')
    const rendered = renderTemplate(template, {
      name,
      date: dayjs().format(DATE_FORMAT),
    })
    return rendered.endsWith('.abchat') ? rendered : `${rendered}.abchat`
  }

  /**
   * Writes what the plan says, and nothing more.
   *
   * The plan comes from the session's `ChatLogWriter`, which knows what the file already
   * holds. A turn usually appends a few lines; the whole file is rewritten only for a new
   * chat, a migration, or a compaction.
   */
  async saveChat(
    snapshot: ChatSnapshot,
    plan: ChatWritePlan,
    existingFile?: TFile,
    matchesRevision?: (snapshot: ParsedChat) => boolean,
    newDirectory?: string,
    phone?: PhoneHistory,
    /** Whether this write would hide that the file lost something, or undo what it says now. */
    wouldLose?: (snapshot: ParsedChat) => boolean,
    /** Whose new file it is: nobody else may go on with one whose creation failed. */
    owner?: object,
    joinedContent?: string,
    matchesMetadata?: (metadata: ChatMetadata) => boolean,
    beforeCreate?: (path: string) => void
  ): Promise<TFile | null> {
    if (!existingFile)
      return this.savePreparedChat(snapshot, plan, undefined, undefined, {
        newDirectory,
        owner,
        beforeCreate,
      })
    const file = toRaw(existingFile)
    return this.discussions.withDiscussionFile(file, async () => {
      if (
        joinedContent !== undefined &&
        GlobalStore.getInstance().app.vault.getAbstractFileByPath(file.path) !== file
      )
        throw new ChatAppendRevisionChanged()
      if (phone) return this.appendFromPhone(file, snapshot, plan, phone)
      const baseRevision = this.pageRevision(file)
      const checkpoint = this.appendCheckpoints.get(file)
      const owner = appendOwner(plan) ?? file
      const interrupted = this.uncertain.get(owner)
      let revalidateAppend =
        plan.kind === 'append' &&
        (interrupted || file.stat.size >= PAGED_CHAT_MIN_BYTES) &&
        !isDiscussion(snapshot.metadata)
      if (
        plan.kind === 'append' &&
        joinedContent === undefined &&
        !interrupted &&
        checkpoint?.prefix !== undefined &&
        (checkpoint.revision === baseRevision ||
          (Platform.isPhone && checkpoint.revision === undefined)) &&
        checkpoint.path === file.path &&
        // Another reader may have verified a version of the file this writer never saw.
        (!appendBase(plan) || !checkpoint.source || appendBase(plan) === checkpoint.source) &&
        !isDiscussion(snapshot.metadata) &&
        toRaw(GlobalStore.getInstance().app.vault.getAbstractFileByPath(file.path)) === file
      ) {
        if (checkpoint.metadata && matchesMetadata && !matchesMetadata(checkpoint.metadata))
          throw new ChatAppendRevisionChanged()
        this.ordinaryAppends.add(file)
        const attemptedSnapshot = { ...snapshot }
        const attemptedPlan = { ...plan }
        const prefix = checkpoint.prefix
        let attempted = false
        const source = checkpoint.source
        try {
          const saved = await this.savePreparedChat(
            attemptedSnapshot,
            attemptedPlan,
            file,
            undefined,
            undefined,
            undefined,
            checkpoint.revision,
            { ...checkpoint, prefix: checkpoint.prefix },
            false,
            undefined,
            () => {
              attempted = true
            }
          )
          this.uncertain.delete(owner)
          snapshot.metadata = attemptedSnapshot.metadata
          Object.assign(plan, attemptedPlan)
          return saved
        } catch (error) {
          if (attempted && source)
            this.uncertain.set(
              owner,
              await finishChatWorkCooperatively(pendingAppend(prefix, source, attemptedPlan.data))
            )
          if (!(error instanceof ChatAppendRevisionChanged)) throw error
          snapshot.metadata = attemptedSnapshot.metadata
          Object.assign(plan, attemptedPlan)
          revalidateAppend = true
        } finally {
          this.ordinaryAppends.delete(file)
        }
      }
      if (joinedContent === undefined && revalidateAppend && plan.kind === 'append')
        return this.appendRevalidated(
          file,
          snapshot,
          plan,
          owner,
          !!interrupted,
          matchesRevision,
          wouldLose,
          matchesMetadata
        )
      const prepared = await this.discussions.prepareDiscussionLocked(
        file,
        undefined,
        plan.kind === 'rewrite'
      )
      if (joinedContent !== undefined && prepared.content !== joinedContent)
        throw new ChatAppendRevisionChanged()
      if (
        prepared.snapshot.metadata &&
        matchesMetadata &&
        !matchesMetadata(prepared.snapshot.metadata)
      )
        throw new ChatAppendRevisionChanged()
      if (wouldLose?.(prepared.snapshot)) throw new UiError(uiMessage('streamBError.0550ea75bd'))
      const digest =
        plan.kind === 'rewrite' && (plan.compaction || checkpoint?.source)
          ? await compactionDigest(prepared.content)
          : undefined
      let downgraded = false
      if (
        plan.kind === 'rewrite' &&
        plan.compaction &&
        (prepared.snapshot.compactionSource === undefined || digest !== plan.compaction.source)
      ) {
        const { append, addedRecords } = plan.compaction
        const { messages } = await writtenChatMessages(append)
        const ids = new Set(prepared.snapshot.messages.map((message) => message.id))
        if (
          prepared.snapshot.version !== 2 ||
          (!matchesRevision?.(prepared.snapshot) &&
            (!snapshot.metadata.chatId ||
              snapshot.metadata.chatId !== prepared.snapshot.metadata?.chatId ||
              messages.some((message) => ids.has(message.id))))
        )
          throw new UiError(uiMessage('streamBError.0550ea75bd'))
        if (prepared.snapshot.torn && !append.data.startsWith('\n'))
          append.data = '\n' + append.data
        Object.assign(plan, append, {
          records: prepared.snapshot.records + addedRecords,
          unqualified: true,
        })
        downgraded = true
      }
      if (
        plan.kind === 'rewrite' &&
        ((checkpoint?.source !== undefined && digest !== checkpoint.source) ||
          ((plan.compaction || plan.migration || plan.fenced) &&
            !matchesRevision?.(prepared.snapshot)))
      )
        throw new UiError(uiMessage('streamBError.0550ea75bd'))
      if (
        prepared.identity !== snapshot.metadata.commentId &&
        (prepared.identity || isDiscussion(snapshot.metadata))
      )
        throw new UiError(uiMessage('streamBError.33d4df464a'))
      if (prepared.identity && matchesRevision && !matchesRevision(prepared.snapshot))
        throw new UiError(uiMessage('streamBError.0550ea75bd'))
      return this.savePreparedChat(
        snapshot,
        plan,
        file,
        prepared.content,
        undefined,
        prepared.snapshot,
        baseRevision === this.pageRevision(file) ? baseRevision : undefined,
        undefined,
        downgraded || joinedContent !== undefined,
        undefined,
        undefined,
        wouldLose,
        joinedContent !== undefined,
        matchesMetadata
      )
    })
  }

  /**
   * Appends to a chat a phone opened as pages: the phone's own reader proves the end of the file
   * under the publication lock, since the whole of it was never read.
   */
  private async appendFromPhone(
    file: TFile,
    snapshot: ChatSnapshot,
    plan: ChatWritePlan,
    phone: PhoneHistory
  ): Promise<TFile> {
    const { app } = GlobalStore.getInstance()
    if (plan.kind !== 'append' || (await app.vault.adapter.exists(chatCopyPath(app, file.path))))
      needsDesktop()
    const base = this.pageRevision(file)
    const { vault } = app
    const path = file.path
    const backup = chatCopyPath(app, path)
    // Share the publication lock with adapter writers. Only this append's
    // receiver already owns the gate. Other vault calls still queue behind it.
    const offeredQueue = snapshot.metadata.queuedMessages
    const stamp = await adapterPathGate(vault.adapter).run([path, backup], async () => {
      if (file.path !== path || (await vault.adapter.exists(backup)))
        throw new UiError(uiMessage('streamBError.c85c1160fb'))
      const receiver = new Proxy(vault, {
        get(target, key) {
          return key === 'adapter'
            ? adapterEngineReceiver(target.adapter)
            : Reflect.get(target, key)
        },
      })
      const disk = phone.queueMetadata
      if (
        disk &&
        (disk.queuedMessages ||
          disk.withdrawnQueue ||
          snapshot.metadata.queuedMessages ||
          snapshot.metadata.withdrawnQueue)
      ) {
        const ids = new Set(snapshot.messages.map(({ id }) => id))
        const queue = mergeQueueForWrite(
          snapshot.metadata,
          disk,
          (id) => ids.has(id) || !!phone.hasSavedBubble?.(id),
          snapshot.settledQueueIds
        )
        const planned = await appendedChatMetadata(plan.data, disk)
        if (
          JSON.stringify(planned.queuedMessages) !== JSON.stringify(queue.queuedMessages) ||
          JSON.stringify(planned.withdrawnQueue) !== JSON.stringify(queue.withdrawnQueue)
        ) {
          plan.data += serializeMetadata({ ...planned, ...queue }, planned)
          plan.records++
        }
        snapshot.metadata = { ...snapshot.metadata, ...queue }
      }
      const result = await phone.append(plan.data, () => receiver.append(file, plan.data))
      phone.queueMetadata = snapshot.metadata
      return result
    })
    // The stamp is of the bytes that were compared; the vault may round its time another way.
    const [mtime, bytes] = (await this.diskRevision(file)).split(':').map(Number)
    const written = stamp?.size === bytes && Math.round(stamp.mtime) === Math.round(mtime)
    const modifications = this.modificationCount(file)
    this.writtenRevisions.set(file, { revision: written ? `${mtime}:${bytes}` : '', modifications })
    // The adapter can confirm the append while the vault still reports the
    // old size. Publish only under the revision of the verified bytes.
    const revision =
      stamp && stamp.size !== file.stat.size
        ? `${Math.round(stamp.mtime)}:${stamp.size}`
        : this.pageRevision(file)
    if (stamp) this.publishQueueWrite(file, revision, modifications, snapshot, offeredQueue)
    if (this.pages && phone.cached && base !== revision) {
      try {
        const written = await writtenChatMessages(plan)
        await this.pages.append(
          this.pageKey(file),
          base,
          revision,
          snapshot.metadata,
          written.messages,
          written.hasInternalMessages,
          () => this.pageRevision(file) === revision || this.pageRevision(file) === base
        )
      } catch (error) {
        console.debug('[Abele] Could not advance phone display pages', error)
      }
    }
    // The append has committed. Index failures must not replay it.
    void this.refreshEntry(file, snapshot.metadata).catch((error) =>
      console.debug('[Abele] Could not update opened chat history', error)
    )
    AgentsService.getInstance().saved(file.path, snapshot.metadata, false)
    return file
  }

  /**
   * Appends without a usable checkpoint: reads the file again and publishes only the records it
   * does not hold yet, so an interrupted append is finished rather than repeated.
   *
   * `interrupted` is about an earlier save. The one just refused leaves evidence of its own.
   */
  private async appendRevalidated(
    file: TFile,
    snapshot: ChatSnapshot,
    plan: Extract<ChatWritePlan, { kind: 'append' }>,
    owner: object,
    interrupted: boolean,
    matchesRevision?: (snapshot: ParsedChat) => boolean,
    wouldLose?: (snapshot: ParsedChat) => boolean,
    matchesMetadata?: (metadata: ChatMetadata) => boolean
  ): Promise<TFile | null> {
    const { app } = GlobalStore.getInstance()
    // A replacement may have crossed the paging limit since the chat was opened whole.
    // Without a usable append checkpoint, let the session keep its changes separately.
    if (this.requiresBoundedAppend(file)) needsDesktop()
    let content = await app.vault.read(file)
    assertChatTarget(content)
    const attempt = this.uncertain.get(owner)
    const base = attempt ?? this.appendSources.get(file)
    const known =
      base &&
      content.length >= base.chars &&
      (await compactionDigest(content.slice(0, base.chars))) === base.source
    if (attempt && content.length < attempt.chars)
      throw new UiError(uiMessage('streamBError.0550ea75bd'))
    // Only a strict prefix of this exact write can be completed without
    // merging. Compare under the guarded rewrite lock before repairing it.
    if (known && attempt) {
      const tail = content.slice(attempt.chars)
      let partial =
        tail.length > 0 && tail.length < attempt.data.length && attempt.data.startsWith(tail)
      // A split UTF-8 character decodes as a replacement character. Only
      // repair it if the actual bytes match our exact interrupted write.
      if (tail.endsWith('\uFFFD')) {
        const original = content.slice(0, attempt.chars)
        const expected = await encodeRewriteCopy(file.path, original, original + attempt.data)
        const bytes = new Uint8Array(await app.vault.readBinary(file))
        partial =
          bytes.length > expected.original.bytes &&
          (await identifyRewriteBytes(expected, bytes)) === 'torn'
      }
      if (partial) {
        content = await rewriteChat(
          app,
          file,
          content.slice(0, attempt.chars) + attempt.data,
          () => {
            if (toRaw(app.vault.getAbstractFileByPath(file.path)) !== file)
              throw new UiError(uiMessage('streamBError.0550ea75bd'))
          },
          content
        )
      }
    }
    const parsed = await parseChatCooperatively(content)
    if (parsed.metadata && matchesMetadata && !matchesMetadata(parsed.metadata))
      throw new ChatAppendRevisionChanged()
    if (wouldLose?.(parsed)) throw new UiError(uiMessage('streamBError.0550ea75bd'))
    const unchanged = known && content.length === base.chars
    if (
      !parsed.metadata ||
      isDiscussion(parsed.metadata) ||
      (parsed.metadata.chatId
        ? parsed.metadata.chatId !== snapshot.metadata.chatId
        : !known && !matchesRevision?.(parsed))
    )
      throw new UiError(uiMessage('streamBError.0550ea75bd'))
    let missing: ((data: string) => string) | undefined
    let remainder = ''
    const ownTail = attempt && known && content.slice(attempt.chars) === attempt.data
    if (!unchanged) {
      const stored = new Map(parsed.messages.map((message) => [message.id, message]))
      const { messages } = await writtenChatMessages(plan)
      const local = new Map(messages.map((message) => [message.id, message]))
      for (const message of messages)
        if (message.parentId && !stored.has(message.parentId) && !local.has(message.parentId))
          throw new UiError(uiMessage('streamBError.0550ea75bd'))
      const records = attempt
        ? await finishChatWorkCooperatively(reconcileAttempt(attempt, content, !!known))
        : new Map<string, number>()
      const identical = new Set<string>()
      for (const message of messages) {
        const disk = stored.get(message.id)
        if (!disk) continue
        // The previous progress record is the writer's own verified
        // intermediate state. Publish a newer result only after settling it.
        if (attempt?.history.has(message.id)) continue
        if (JSON.stringify(disk) !== JSON.stringify(message)) {
          // The writer has compared the two already: the file has the version it knows, or none
          // of its own. The base here can be from before its last write, or not be there at all.
          if (!attempt && wouldLose) continue
          throw new UiError(uiMessage('streamBError.0550ea75bd'))
        }
        identical.add(message.id)
      }
      // The writer must still commit the complete delta, including records
      // persisted before a failed confirmation. Only publish missing lines.
      if (known && !attempt) {
        // Last-wins parsing alone hides a conflicting update immediately
        // before our own. Inspect every record past the verified boundary.
        const intended = new Set(plan.data.split('\n'))
        for (const line of content.slice(base.chars).split('\n')) {
          if (!line) continue
          if (line.startsWith('{"k":"msg"') && !intended.has(line)) {
            // A line cut short says nothing, and must not refuse every save from now on.
            const id = readableId(line)
            if (id && local.has(id) && !wouldLose)
              throw new UiError(uiMessage('streamBError.0550ea75bd'))
          }
          records.set(line, (records.get(line) ?? 0) + 1)
        }
      }
      if (!attempt && !known && content.endsWith(plan.data))
        for (const line of plan.data.split('\n'))
          if (line) records.set(line, (records.get(line) ?? 0) + 1)
      missing = (data) => {
        remainder = (attempt && data.startsWith('\n') ? data.slice(1) : data)
          .split('\n')
          .filter((line) => {
            const count = records.get(line)
            if (count) {
              records.set(line, count - 1)
              return false
            }
            return !line.startsWith('{"k":"msg"') || !identical.has(JSON.parse(line).id)
          })
          .join('\n')
        return remainder
      }
      if (!ownTail) plan.unqualified = true
    }
    let publishing = false
    let saved: TFile | null
    try {
      saved = await this.savePreparedChat(
        snapshot,
        plan,
        file,
        content,
        undefined,
        parsed,
        undefined,
        undefined,
        true,
        missing,
        () => {
          publishing = true
        }
      )
    } catch (error) {
      // A guarded retry can itself reach disk before confirmation fails.
      // Only extend the contiguous evidence after the locked comparison.
      if (publishing && attempt && (ownTail || unchanged)) {
        const data = ownTail ? attempt.data + remainder : plan.data
        const prefix = { chars: attempt.chars, parts: [content.slice(0, attempt.chars)] }
        this.uncertain.set(
          owner,
          await finishChatWorkCooperatively(pendingAppend(prefix, attempt.source, data))
        )
      }
      throw error
    }
    // Commit the intermediate state before the later records. The
    // resulting writer digest then describes exactly what reached disk.
    if (ownTail) {
      plan.data = attempt.data + remainder
      plan.records = parsed.records + remainder.split('\n').filter(Boolean).length
    }
    if (interrupted && !unchanged && !remainder) {
      const source = await compactionDigest(content)
      if (source) this.appendSources.set(file, { source, chars: content.length })
    }
    this.uncertain.delete(owner)
    return saved
  }

  private async savePreparedChat(
    snapshot: ChatSnapshot,
    plan: ChatWritePlan,
    existingFile?: TFile,
    verifiedContent?: string,
    created?: { newDirectory?: string; owner?: object; beforeCreate?: (path: string) => void },
    verifiedSnapshot?: ParsedChat,
    baseRevision?: string,
    checkpoint?: AppendCheckpoint & { prefix: ChatPrefix },
    revalidateAppend = false,
    missing?: (data: string) => string,
    onWrite?: () => void,
    wouldLose?: (snapshot: ParsedChat) => boolean,
    joined = false,
    matchesMetadata?: (metadata: ChatMetadata) => boolean
  ): Promise<TFile | null> {
    const { app } = GlobalStore.getInstance()
    let { metadata } = snapshot
    if (metadata.type !== 'abele-chat') throw new UiError(uiMessage('streamBError.bd60b807a8'))

    if (plan.kind === 'noop') return existingFile ?? null

    if (existingFile) {
      // A stale holder must never undo a disk-confirmed answer or acknowledgement, even
      // when its file-change notification has not reached the view yet.
      // Never replace the verified revision with a newer unverified read. The protected
      // write compares these exact bytes, including for a compaction or metadata-only append.
      const previous = checkpoint ? '' : (verifiedContent ?? (await app.vault.read(existingFile)))
      if (!checkpoint) assertChatTarget(previous)
      const disk: Pick<
        ParsedChat,
        'metadata' | 'torn' | 'damaged' | 'messages' | 'internalMessages'
      > = checkpoint
        ? {
            metadata: checkpoint.metadata,
            torn: false,
            damaged: 0,
            messages: [],
            internalMessages: [],
          }
        : (verifiedSnapshot ?? parseChat(previous ?? ''))
      if (
        isDiscussion(metadata) &&
        (!disk.metadata ||
          disk.metadata.commentId !== metadata.commentId ||
          disk.metadata.commentLocation !== existingFile.path)
      )
        throw new UiError(uiMessage('streamBError.33d4df464a'))
      if (
        plan.kind === 'append' &&
        (!disk.metadata ||
          ((disk.torn || disk.damaged) &&
            (await app.vault.adapter.exists(chatCopyPath(app, existingFile.path)))))
      ) {
        throw new UiError(uiMessage('streamBError.1117c0caf4'))
      }
      const attention = mergeAttentionTruth(
        metadata.attention ?? {},
        disk.metadata?.attention ?? {}
      )
      const settled = settledAttention(attention)
      let localIds: Set<string> | undefined
      let diskIds: Set<string> | undefined
      const sentHere = (id: string) =>
        (localIds ??= new Set(snapshot.messages.map((message) => message.id))).has(id)
      const sentOnDisk = (id: string) =>
        (diskIds ??= new Set(disk.messages.map((message) => message.id))).has(id)
      const carriesQueue =
        metadata.queuedMessages ||
        metadata.withdrawnQueue ||
        disk.metadata?.queuedMessages ||
        disk.metadata?.withdrawnQueue
      const queue = carriesQueue
        ? mergeQueueForWrite(
            metadata,
            disk.metadata,
            (id) => sentHere(id) || sentOnDisk(id),
            snapshot.settledQueueIds
          )
        : undefined
      const next = {
        ...metadata,
        ...queue,
        // The session's placement is read from the folder catalog, which follows the file; keep
        // the file's own value only when the session has none.
        treeFolderId:
          metadata.treeFolderId !== undefined ? metadata.treeFolderId : disk.metadata?.treeFolderId,
        attention,
        pendingToolCalls: metadata.pendingToolCalls?.filter((tc) => !settled.has(tc.id)),
      }
      if (!next.pendingToolCalls?.length) next.pendingToolCalls = undefined
      if (JSON.stringify(next) !== JSON.stringify(metadata)) {
        if (plan.kind === 'append') {
          const before = serializeMetadata(metadata)
          if (plan.data.includes(before))
            plan.data = plan.data.replace(
              before,
              serializeMetadata(next, disk.metadata ?? metadata)
            )
          else {
            // Apply after the session delta (if any), not after an unrelated full snapshot.
            // In particular, do not append the growing resolved ledger on every message.
            plan.data += serializeMetadata(next, metadata)
            plan.records++
          }
        } else plan.content = serializeChat({ ...snapshot, metadata: next })
        snapshot.metadata = metadata = next
      }
      if (queue && disk.metadata && plan.kind === 'append') {
        const planned = await appendedChatMetadata(plan.data, disk.metadata)
        if (
          JSON.stringify(planned.queuedMessages) !== JSON.stringify(queue.queuedMessages) ||
          JSON.stringify(planned.withdrawnQueue) !== JSON.stringify(queue.withdrawnQueue)
        ) {
          plan.data += serializeMetadata({ ...planned, ...queue }, planned)
          plan.records++
        }
      }
      if (missing && plan.kind === 'append') {
        const data = missing(plan.data)
        if (!data) {
          if (
            (await app.vault.read(existingFile)) !== previous ||
            toRaw(app.vault.getAbstractFileByPath(existingFile.path)) !== existingFile
          )
            throw new UiError(uiMessage('streamBError.0550ea75bd'))
          return existingFile
        }
        // Keep the incomplete record as evidence and start the retry on a new line.
        plan = { ...plan, data: disk.torn && !data.startsWith('\n') ? '\n' + data : data }
      }
      this.appendCheckpoints.delete(existingFile)
      const path = existingFile.path
      const size = existingFile.stat.size
      const modifications = this.modificationCounts.get(existingFile) ?? 0
      const committedContent = plan.kind === 'append' ? previous + plan.data : plan.content
      const nextPrefix =
        checkpoint?.prefix && plan.kind === 'append'
          ? await chatPrefix(
              plan.data,
              checkpoint.prefix,
              plan.data.includes('"data:image/')
                ? inlineImages(snapshot.internalMessages)
                : undefined
            )
          : undefined
      const writeStarted = performance.now()
      let writePath: string
      let verifiedWrite: string | undefined
      let appended: string | undefined
      let confirmedStamp: string | undefined
      let confirmationEvents: number | undefined
      let seen = ''
      const beforeConfirmation = async () => {
        seen = await this.diskRevision(existingFile)
        confirmationEvents = this.modificationCounts.get(existingFile)
        if (!isDiscussion(metadata) && existingFile.stat.size >= PAGED_CHAT_MIN_BYTES)
          confirmedStamp = (await chatStamp(app.vault.adapter, path))?.key
      }
      if (plan.kind === 'append' && (checkpoint || revalidateAppend || isDiscussion(metadata))) {
        const check = (current: string) => {
          if (
            (!checkpoint && current !== previous) ||
            existingFile.path !== path ||
            toRaw(app.vault.getAbstractFileByPath(path)) !== existingFile
          ) {
            if (checkpoint || joined) throw new ChatAppendRevisionChanged()
            throw new UiError(uiMessage('streamBError.0550ea75bd'))
          }
          if (revalidateAppend) onWrite?.()
        }
        if (checkpoint?.prefix && nextPrefix) {
          appended = await appendOrdinary(
            app.vault,
            app.vault.adapter,
            existingFile,
            path,
            checkpoint.revision ? checkpoint.stamp : undefined,
            checkpoint.prefix,
            nextPrefix,
            chatCopyPath(app, path),
            () => onWrite?.(),
            () => {
              seen = this.pageRevision(existingFile)
            }
          )
          if (appended) {
            writePath = 'tail append'
          } else {
            writePath = 'checkpoint rewrite'
            verifiedWrite = await rewriteChat(
              app,
              existingFile,
              {
                prior: checkpoint.prefix,
                next: nextPrefix,
                data: plan.data,
                changed: new ChatAppendRevisionChanged(),
              },
              check,
              undefined,
              false,
              beforeConfirmation
            )
          }
        } else {
          writePath = revalidateAppend ? 'revalidated rewrite' : 'discussion process'
          verifiedWrite = await rewriteChat(
            app,
            existingFile,
            committedContent,
            check,
            previous,
            false,
            beforeConfirmation
          )
        }
      } else if (plan.kind === 'append') {
        writePath = 'append'
        await app.vault.append(existingFile, plan.data)
        seen = await this.diskRevision(existingFile)
      } else {
        writePath = 'rewrite'
        verifiedWrite = await rewriteChat(
          app,
          existingFile,
          plan.content,
          joined
            ? (current) => {
                if (
                  current !== previous ||
                  toRaw(app.vault.getAbstractFileByPath(path)) !== existingFile
                )
                  throw new ChatAppendRevisionChanged()
              }
            : undefined,
          previous,
          false,
          beforeConfirmation
        )
      }
      console.debug('[Abele] Chat disk write', {
        path: writePath,
        previousVersion: verifiedSnapshot?.version,
        previousBytes: size,
        elapsedMs: performance.now() - writeStarted,
      })
      // A phone can confirm the exact bytes before the vault reports their
      // size. Keep that prefix for the next locked comparison even if the
      // notifications overlap. Only a current revision may serve navigation.
      // A replacement during readback invalidates even a revisionless prefix.
      const phoneAppend = Platform.isPhone && nextPrefix && verifiedWrite !== undefined
      const eventsCurrent = () =>
        phoneAppend
          ? confirmationEvents === this.modificationCounts.get(existingFile)
          : (this.modificationCounts.get(existingFile) ?? 0) <= modifications + 1
      const readBackRevision = this.pageRevision(existingFile)
      // Both guarded writes and tail appends have already confirmed the bytes.
      const recordedContent = checkpoint
        ? undefined
        : (verifiedWrite ?? (await app.vault.read(existingFile)))
      await this.noteWritten(
        existingFile,
        checkpoint || recordedContent === committedContent ? seen : ''
      )
      // An unguarded append goes to whatever file is there by then. Where that is another version
      // of it, and these records do not belong after it, they are taken back and joined with it.
      // So they are where its last record had no line break: glued to it, they hide that record.
      if (
        plan.kind === 'append' &&
        writePath === 'append' &&
        recordedContent !== committedContent &&
        recordedContent?.endsWith(plan.data)
      ) {
        const theirs = recordedContent.slice(0, -plan.data.length)
        const found = await parseChatCooperatively(theirs)
        const glued = found.torn && !plan.data.startsWith('\n')
        const foundIds = new Set(found.messages.map(({ id }) => id))
        const corrected =
          queue || found.metadata?.queuedMessages || found.metadata?.withdrawnQueue
            ? mergeQueueForWrite(
                metadata,
                found.metadata,
                (id) => sentHere(id) || foundIds.has(id),
                snapshot.settledQueueIds
              )
            : undefined
        const lostQueue =
          corrected &&
          (JSON.stringify(corrected.queuedMessages) !== JSON.stringify(metadata.queuedMessages) ||
            JSON.stringify(corrected.withdrawnQueue) !== JSON.stringify(metadata.withdrawnQueue))
        // Records are only added to a log: what is not one was cut short in its first line.
        const lostMetadata = found.metadata && matchesMetadata && !matchesMetadata(found.metadata)
        if (
          glued ||
          lostQueue ||
          lostMetadata ||
          (wouldLose && (found.version !== 2 || wouldLose(found)))
        ) {
          await rewriteSettled(app, existingFile)
          await rewriteChat(app, existingFile, theirs, undefined, recordedContent)
          throw new UiError(uiMessage('streamBError.0550ea75bd'))
        }
      }
      // What was compared is known by the revision it had then, not by one that came right after:
      // that is another file already. A phone tells the vault of its own write only later.
      const confirmed = this.writtenRevision(existingFile)
      const cacheRevision =
        confirmed &&
        (Platform.isPhone || confirmed === readBackRevision) &&
        readBackRevision === this.pageRevision(existingFile)
          ? readBackRevision
          : undefined
      // A successful host append at the expected file and byte size can advance
      // a known revision. An intervening event or replacement forces a fresh read.
      const exactWrite =
        checkpoint && plan.kind === 'append'
          ? path === existingFile.path &&
            toRaw(app.vault.getAbstractFileByPath(path)) === existingFile &&
            (!!appended || verifiedWrite !== undefined) &&
            eventsCurrent()
          : recordedContent === committedContent
      const recorded =
        checkpoint && plan.kind === 'append'
          ? exactWrite
            ? await appendedChatMetadata(plan.data, checkpoint.metadata)
            : await parseChatMetadataCooperatively(await app.vault.read(existingFile))
          : await parseChatMetadataCooperatively(recordedContent ?? '')
      const verifiedOrdinary =
        recorded &&
        !isDiscussion(recorded) &&
        exactWrite &&
        cacheRevision &&
        cacheRevision === this.pageRevision(existingFile) &&
        eventsCurrent() &&
        !disk.damaged &&
        !disk.torn
      const written = verifiedOrdinary ? await writtenChatMessages(plan) : undefined
      let prefix: ChatPrefix | undefined
      let base = checkpoint?.source
      if (verifiedOrdinary && existingFile.stat.size >= PAGED_CHAT_MIN_BYTES) {
        prefix = nextPrefix
        if (!prefix) {
          const images = inlineImages(snapshot.internalMessages)
          const before =
            plan.kind === 'append' ? await chatPrefix(previous, undefined, images) : undefined
          base = before && bytesToHex(before.state.clone().digest())
          prefix = await chatPrefix(
            before && plan.kind === 'append' ? plan.data : committedContent,
            before,
            images
          )
        }
      }
      const toolResolutions = checkpoint?.toolResolutions ?? new Set<string>()
      const helperMessages = checkpoint?.helperMessages ?? new Map<string, ChatMessage>()
      if (
        verifiedOrdinary &&
        written &&
        cacheRevision &&
        recorded &&
        cacheRevision === this.pageRevision(existingFile) &&
        eventsCurrent()
      ) {
        if (!checkpoint && plan.kind === 'append') {
          this.addToolResolutions(toolResolutions, disk.messages)
          this.updateHelperMessages(helperMessages, disk.messages)
        }
        this.addToolResolutions(toolResolutions, written.messages)
        this.updateHelperMessages(helperMessages, written.messages)
        this.publishCheckpoint(
          existingFile,
          {
            path,
            revision:
              phoneAppend &&
              ((this.modificationCounts.get(existingFile) ?? 0) > modifications + 1 ||
                existingFile.stat.size !== nextPrefix.bytes)
                ? undefined
                : cacheRevision,
            stamp: appended ?? confirmedStamp,
            metadata: recorded,
            toolResolutions,
            helperMessages,
            prefix,
            awaitingModify:
              plan.kind === 'append' &&
              (this.modificationCounts.get(existingFile) ?? 0) === modifications,
          },
          base
        )
      }
      if (recorded)
        snapshot.metadata = metadata = {
          ...metadata,
          attention: mergeAttentionTruth(metadata.attention ?? {}, recorded.attention ?? {}),
        }
      this.history.updateHistoryEntry(
        existingFile.path,
        metadata.title || existingFile.basename,
        metadata.summary
      )
      if (!checkpoint) this.history.noteMessageTimes(existingFile.path, snapshot)
      else if (plan.kind === 'append') {
        const delta = written ?? (await writtenChatMessages(plan))
        this.history.noteAppendedTimes(path, delta.messages)
      }
      // Discussion publication still needs exact identity arbitration.
      let confirmedMetadata = recorded ?? metadata
      if (isDiscussion(metadata)) {
        const confirmed = await this.discussions.prepareDiscussionLocked(existingFile)
        if (confirmed.identity !== metadata.commentId)
          throw new UiError(uiMessage('streamBError.8f516a3c74'))
        confirmedMetadata = confirmed.snapshot.metadata ?? metadata
      }
      const currentCheckpoint = this.appendCheckpoints.get(existingFile)
      const coversPendingChange = currentCheckpoint?.revision === this.pageRevision(existingFile)
      if (coversPendingChange && toolResolutions.size)
        confirmedMetadata = {
          ...confirmedMetadata,
          attention: {
            ...confirmedMetadata.attention,
            resolved: [
              ...new Set([...(confirmedMetadata.attention?.resolved ?? []), ...toolResolutions]),
            ],
          },
        }
      AgentsService.getInstance().saved(existingFile.path, confirmedMetadata, coversPendingChange)
      // The agent index retains settled decisions. Future appends need only publish
      // the result records they have just written.
      if (currentCheckpoint && coversPendingChange) {
        currentCheckpoint.published = true
        toolResolutions.clear()
      }
      if (
        checkpoint &&
        coversPendingChange &&
        cacheRevision &&
        baseRevision &&
        recorded &&
        written
      ) {
        try {
          await this.pages?.append(
            this.pageKey(existingFile),
            baseRevision,
            cacheRevision,
            recorded,
            written.messages,
            written.hasInternalMessages,
            () =>
              this.pageRevision(existingFile) === cacheRevision &&
              this.appendCheckpoints.get(existingFile)?.revision === cacheRevision,
            written.compactedThrough
          )
        } catch (error) {
          console.debug('[Abele] Could not advance chat display pages', error)
        }
      }
      if (
        this.pages &&
        !checkpoint &&
        !isDiscussion(metadata) &&
        cacheRevision &&
        (plan.kind === 'rewrite' || (!disk.damaged && !disk.torn)) &&
        exactWrite
      ) {
        const committed = written ?? (await writtenChatMessages(plan))
        const changes = new Map(committed.messages.map((message) => [message.id, message]))
        const ids = new Set(changes.keys())
        const messages =
          plan.kind === 'rewrite'
            ? committed.messages
            : disk.messages.map((message) => {
                const next = changes.get(message.id)
                changes.delete(message.id)
                return next ?? message
              })
        if (plan.kind === 'append') for (const message of changes.values()) messages.push(message)
        const previousSummary =
          plan.kind === 'append' && committed.compactedThrough === undefined
            ? disk.internalMessages.findLast(
                (row) => row.role === 'system' && row.content.startsWith(COMPACT_MARKER)
              )
            : undefined
        await this.cachePages(
          existingFile,
          {
            metadata: recorded ?? metadata,
            messages,
            internalMessages: [],
          },
          {
            baseRevision: plan.kind === 'append' ? baseRevision : undefined,
            ids,
            compactedThrough: previousSummary
              ? (previousSummary.chatMessageId ?? null)
              : committed.compactedThrough,
            hasInternalMessages:
              committed.hasInternalMessages ||
              (plan.kind === 'append' && disk.internalMessages.length > 0),
          },
          cacheRevision
        )
      }
      return existingFile
    }

    return this.createChat(
      snapshot,
      plan,
      created?.newDirectory,
      created?.owner,
      created?.beforeCreate
    )
  }

  private async createChat(
    snapshot: ChatSnapshot,
    plan: ChatWritePlan,
    newDirectory?: string,
    owner?: object,
    beforeCreate?: (path: string) => void
  ): Promise<TFile> {
    const { app } = GlobalStore.getInstance()
    let { metadata } = snapshot
    let content = plan.kind === 'rewrite' ? plan.content : serializeChat(snapshot)
    const title = metadata.title || `Chat ${dayjs().format('YYYY-MM-DD HH-mm')}`
    const defaultPath = this.resolveChatPath(title)
    const desiredPath = newDirectory
      ? `${newDirectory}/${defaultPath.slice(defaultPath.lastIndexOf('/') + 1)}`
      : defaultPath

    // Ensure parent folder exists
    const folder = desiredPath.substring(0, desiredPath.lastIndexOf('/'))
    if (folder) await this.ensureFolder(folder)

    // A creation that failed may have left its file behind: whoever asked for it goes on with it.
    // To another tab of the chat it is a file like any other, with what was said in the first.
    const left = owner && this.leftovers.get(owner)?.get(desiredPath)
    let reused: TFile | null = null
    if (left && metadata.chatId && left.chatId === metadata.chatId) {
      const held = app.vault.getAbstractFileByPath(left.path)
      if (held instanceof TFile) {
        if (left.content.startsWith(await app.vault.read(held))) reused = held
      } else if (await app.vault.adapter.exists(left.path))
        // On disk and not yet known to the app: another name would only make another file.
        throw new UiError(uiMessage('streamBError.dee0fd6565'))
    }
    const path = reused?.path ?? (await getAvailablePath(desiredPath))
    if (isDiscussion(metadata)) {
      // A new discussion's birth is committed together with its location, before notification.
      metadata = snapshot.metadata = { ...metadata, commentId: nanoid(), commentLocation: path }
      content = serializeChat(snapshot)
      if (plan.kind === 'rewrite') plan.content = content
    }
    const make = async () => {
      beforeCreate?.(path)
      if (reused)
        await app.vault.process(reused, (current) => {
          if (!left?.content.startsWith(current))
            throw new UiError(uiMessage('streamBError.0550ea75bd'))
          return content
        })
      const file = reused ?? (await app.vault.create(path, content))
      const revision = this.pageRevision(file)
      const seen = await this.diskRevision(file)
      const prepared = await this.prepareDiscussion(file)
      await this.noteWritten(file, prepared.content === content ? seen : '')
      return { file, revision, prepared }
    }
    const { file, revision, prepared } = await make().catch((error) => {
      if (owner) {
        const mine = this.leftovers.get(owner) ?? new Map()
        this.leftovers.set(owner, mine.set(desiredPath, { path, content, chatId: metadata.chatId }))
      }
      throw error
    })
    if (owner) this.leftovers.get(owner)?.delete(desiredPath)
    if (prepared.content === content)
      await this.noteCreated(file, prepared, revision).catch((error) =>
        // The file is there and whole: this only spares the next save a doubt.
        console.debug('[Abele] Could not note the contents of a new chat', error)
      )

    AgentsService.getInstance().saved(file.path, metadata)
    this.addHistoryEntry({
      path: file.path,
      title: metadata.title || title,
      created: metadata.created || dayjs().format('YYYY-MM-DD'),
      summary: metadata.summary || undefined,
      ...snapshotTimes(snapshot),
    })

    if (prepared.content === content && prepared.snapshot.metadata)
      await this.cachePages(
        file,
        { ...prepared.snapshot, metadata: prepared.snapshot.metadata },
        {},
        revision
      )
    return file
  }

  /**
   * A file just made is known byte for byte, and the next save has to know that too: without it
   * a long one took its own update of a message it holds for somebody else's, and refused it.
   */
  private async noteCreated(file: TFile, prepared: PreparedDiscussion, revision: string) {
    file = toRaw(file)
    const { metadata, messages, internalMessages } = prepared.snapshot
    if (!metadata || isDiscussion(metadata) || file.stat.size < PAGED_CHAT_MIN_BYTES) return
    const { path } = file
    const modifications = this.modificationCounts.get(file)
    const stamp = await chatStamp(GlobalStore.getInstance().app.vault.adapter, path)
    const prefix = await chatPrefix(prepared.content, undefined, inlineImages(internalMessages))
    // Holds whatever the app says about the file meanwhile: it is compared with the bytes there.
    this.appendSources.set(file, {
      source: bytesToHex(prefix.state.clone().digest()),
      chars: prefix.chars,
    })
    if (
      revision !== this.pageRevision(file) ||
      modifications !== this.modificationCounts.get(file) ||
      path !== file.path
    )
      return
    const toolResolutions = new Set<string>()
    const helperMessages = new Map<string, ChatMessage>()
    this.addToolResolutions(toolResolutions, messages)
    this.updateHelperMessages(helperMessages, messages)
    this.publishCheckpoint(file, {
      path,
      revision,
      stamp: stamp?.key,
      metadata,
      toolResolutions,
      helperMessages,
      prefix,
    })
  }

  async loadChat(
    file: TFile,
    prepared?: PreparedDiscussion,
    captureContent?: (content: string) => void
  ): Promise<ParsedChat> {
    const { app } = GlobalStore.getInstance()
    file = toRaw(file)
    this.bindDiscussionVault()
    const revision = this.pageRevision(file)
    const path = file.path
    const modifications = this.modificationCounts.get(file)
    const stamp =
      file.stat.size >= PAGED_CHAT_MIN_BYTES ? await chatStamp(app.vault.adapter, path) : undefined
    // Reuse only an ordinary chat's prepared snapshot, after reset has finished and an
    // exact-byte read proves no sync edit or replacement occurred in the meantime.
    let verified: PreparedDiscussion | undefined
    if (
      prepared &&
      !prepared.identity &&
      prepared.snapshot.metadata &&
      !isDiscussion(prepared.snapshot.metadata)
    ) {
      const content = await app.vault.read(file)
      assertChatTarget(content)
      if (
        content === prepared.content &&
        toRaw(app.vault.getAbstractFileByPath(file.path)) === file
      )
        verified = prepared
    }
    verified ??= await this.discussions.prepareDiscussionWith(
      file,
      undefined,
      true,
      undefined,
      assertChatTarget
    )
    captureContent?.(verified.content)
    const parsed = verified.snapshot
    this.readRevisions.delete(parsed)
    if (
      revision === this.pageRevision(file) &&
      path === file.path &&
      modifications === this.modificationCounts.get(file) &&
      toRaw(app.vault.getAbstractFileByPath(path)) === file
    )
      this.readRevisions.set(parsed, { file, path, revision, modifications })
    if (revision === this.pageRevision(file)) {
      if (pageOpenChat(file)) this.loadedWholeAbovePagingLimit.add(file)
      else this.loadedWholeAbovePagingLimit.delete(file)
    }
    if (
      parsed.metadata &&
      !isDiscussion(parsed.metadata) &&
      parsed.version === 2 &&
      !parsed.damaged &&
      !parsed.torn &&
      revision === this.pageRevision(file) &&
      modifications === this.modificationCounts.get(file) &&
      path === file.path &&
      toRaw(app.vault.getAbstractFileByPath(path)) === file
    ) {
      const toolResolutions = new Set<string>()
      const helperMessages = new Map<string, ChatMessage>()
      this.addToolResolutions(toolResolutions, parsed.messages)
      this.updateHelperMessages(helperMessages, parsed.messages)
      const prefix =
        file.stat.size >= PAGED_CHAT_MIN_BYTES
          ? await chatPrefix(verified.content, undefined, inlineImages(parsed.internalMessages))
          : undefined
      if (prefix && parsed.compactionSource === verified.content)
        parsed.compactionSource = prefix.state
      if (
        revision === this.pageRevision(file) &&
        modifications === this.modificationCounts.get(file) &&
        path === file.path
      )
        this.publishCheckpoint(file, {
          path,
          revision,
          stamp: stamp?.key,
          metadata: parsed.metadata,
          toolResolutions,
          helperMessages,
          prefix,
        })
      const line = prefix && this.lineOf(file)
      if (line) this.readLines.set(parsed, line)
    }

    if (parsed.damaged) {
      console.warn(`[Abele] ${file.path}: skipped ${parsed.damaged} unreadable record(s)`)
    }

    // The append checkpoint above still verifies writes. Do not arm the optional
    // rewrite or build a second display archive for a large phone conversation.
    if (this.deferInventory(file)) {
      parsed.compactionSource = undefined
      return parsed
    }
    const cached = await this.recentPages(file)
    if (
      revision === this.pageRevision(file) &&
      !parsed.damaged &&
      !parsed.torn &&
      parsed.metadata &&
      !cached
    )
      await this.cachePages(file, { ...parsed, metadata: parsed.metadata }, {}, revision)

    return parsed
  }

  getHistory(): AiChatHistoryEntry[] {
    return this.history.getHistory()
  }

  refreshHistory(skip?: ReadonlySet<string>): Promise<AiChatHistoryEntry[]> {
    return this.history.refreshHistory(skip)
  }

  refreshEntry(file: TFile, opened?: ChatMetadata): Promise<void> {
    return this.history.refreshEntry(file, opened)
  }

  preview(file: TFile): ReturnType<typeof chatPreview> {
    return this.history.preview(file)
  }

  noteTreeFolder(path: string, folder: string | null | undefined): void {
    this.history.noteTreeFolder(path, folder)
  }

  /** Public because expansion adds a comment file to the history the moment it becomes a chat. */
  addHistoryEntry(entry: AiChatHistoryEntry): void {
    this.history.addHistoryEntry(entry)
  }

  linkNotes(chatPath: string, notes: TouchedNote[], recap?: string, agentId?: string): void {
    this.history.linkNotes(chatPath, notes, recap, agentId)
  }

  setSummary(path: string, summary: string): void {
    this.history.setSummary(path, summary)
  }

  removeHistoryEntry(path: string): void {
    this.history.removeHistoryEntry(path)
  }

  async renameChat(
    file: TFile,
    newTitle: string,
    manual = false,
    opened = false
  ): Promise<TFile | null> {
    const { app } = GlobalStore.getInstance()
    if (manual && !AbeleConfig.getInstance().ai.chatFolder.split('/').at(-1)?.includes('{{name}}'))
      return null
    if (manual && !(opened && pageOpenChat(file))) {
      const metadata = parseChatMetadata(
        opened && Platform.isPhone
          ? await app.vault.read(file)
          : await this.readNavigationFile(file)
      )
      if (metadata?.commentId || metadata?.kind === 'comment') return null
    }
    const oldPath = file.path
    const proposed = this.resolveChatPath(newTitle)
    const prefix = oldPath.includes('/') ? oldPath.slice(0, oldPath.lastIndexOf('/') + 1) : ''
    const newPath = `${prefix}${proposed.slice(proposed.lastIndexOf('/') + 1)}`

    // Same path — nothing to do
    if (oldPath === newPath) return null

    const folder = newPath.substring(0, newPath.lastIndexOf('/'))
    if (folder) await this.ensureFolder(folder)

    const availablePath = manual
      ? await getAvailablePath(newPath, oldPath, 'space')
      : await getAvailablePath(newPath)
    await app.fileManager.renameFile(file, availablePath)
    moveQueueEntries(app, `file:${oldPath}`, `file:${availablePath}`)

    // Update history entry
    const config = AbeleConfig.getInstance()
    const entry = config.ai.chatHistory?.find((e) => e.path === oldPath)
    if (entry) {
      entry.path = availablePath
      entry.title = newTitle
      // The card opens the chat by path, and the title is what it shows.
      GlobalStore.getInstance().chatLinksVersion.value++
      await config.saveChatIndex()
    }

    return app.vault.getFileByPath(availablePath)
  }

  async deleteChat(path: string, opened?: TFile): Promise<void> {
    const { app } = GlobalStore.getInstance()
    const file = app.vault.getAbstractFileByPath(path)
    if (file instanceof TFile) {
      this.bindDiscussionVault()
      const revision = this.pageRevision(file)
      const changes = this.modificationCounts.get(toRaw(file))
      const assertCurrent = () => {
        if (
          file.path !== path ||
          toRaw(app.vault.getAbstractFileByPath(path)) !== toRaw(file) ||
          this.pageRevision(file) !== revision ||
          this.modificationCounts.get(toRaw(file)) !== changes
        )
          throw new UiError(uiMessage('streamBError.c85c1160fb'))
      }

      if (toRaw(opened) !== toRaw(file)) requireSmallChat(file)
      // Both discovery and walking the delegated tree can yield to a replacement.
      const runIds = await this.delegatedRunIds(file)
      if (runIds.length) {
        assertCurrent()
        await RunStorage.getInstance().deleteRuns(runIds, assertCurrent)
      }
      assertCurrent()
      deletedHere.add(toRaw(file))
      try {
        await app.fileManager.trashFile(file)
      } catch (error) {
        deletedHere.delete(toRaw(file))
        throw error
      }
    }
    this.removeHistoryEntry(path)
  }

  private async delegatedRunIds(file: TFile): Promise<string[]> {
    const { app } = GlobalStore.getInstance()
    if (pageOpenChat(file)) return (await phoneChatReferences(app.vault, file.path)).runs
    try {
      const data = await parseChatCooperatively(await app.vault.read(file), true)
      return (data.messages ?? [])
        .map((m) => m.subAgentRun?.runId)
        .filter((id): id is string => Boolean(id))
    } catch {
      // An unreadable chat file has no runs we can identify; deleting it is still correct.
      return []
    }
  }

  async migrateChats(): Promise<number> {
    const { app } = GlobalStore.getInstance()
    const config = AbeleConfig.getInstance()
    const history = [...(config.ai.chatHistory || [])]
    let moved = 0

    for (const entry of history) {
      const file = app.vault.getAbstractFileByPath(entry.path)
      if (!(file instanceof TFile)) continue

      const newDesired = this.resolveChatPath(entry.title || file.basename)
      if (newDesired === entry.path) continue

      const folder = newDesired.substring(0, newDesired.lastIndexOf('/'))
      if (folder) await this.ensureFolder(folder)

      const availablePath = await getAvailablePath(newDesired)
      await app.fileManager.renameFile(file, availablePath)
      entry.path = availablePath
      moved++
    }

    config.ai.chatHistory = history
    await config.saveChatIndex()
    return moved
  }

  /** The folder comments live in. */
  static commentsFolder(): string {
    return commentsFolder()
  }

  /** Whether a chat file lives in the comments folder, and so is a comment's to rewrite. */
  private isCommentPath(path: string): boolean {
    return path.startsWith(`${commentsFolder()}/`)
  }

  /**
   * Rewrites one note path in a list of links, keeping when it was written.
   *
   * Static because `CommentService` needs the same rewrite over a comment's file, and a rename
   * that produced two different answers in the two places is the bug this avoids.
   */
  static renamedNotes(notes: TouchedNote[], renames: readonly PathRename[]): TouchedNote[] {
    return notes.map((note) => {
      const path = movedPath(note.path, renames)
      return path === note.path ? note : { path, at: note.at }
    })
  }

  handleNoteRename(oldPath: string, newPath: string): Promise<void> {
    return this.handleNoteRenames([[oldPath, newPath]])
  }

  /**
   * Follows renamed notes into every chat that wrote them — the index entry and the file both.
   *
   * Only the chats that name an old path are read: a rename of a note nothing worked on costs
   * one walk of an in-memory array and no disk at all.
   */
  async handleNoteRenames(renames: readonly PathRename[]): Promise<void> {
    const left = leftPaths(renames)
    const affected = this.getHistory().filter((entry) =>
      entry.notes?.some((note) => left.has(note.path))
    )
    if (!affected.length) return

    // One chat that cannot be written must not keep the ones after it, or the index, behind.
    const failures: unknown[] = []
    for (const entry of affected) {
      entry.notes = ChatStorage.renamedNotes(entry.notes ?? [], renames)
      try {
        await this.followNotes(entry.path, renames)
      } catch (error) {
        console.error('[Abele] Chat links did not follow a rename', entry.path, error)
        failures.push(error)
      }
    }

    GlobalStore.getInstance().chatLinksVersion.value++
    await AbeleConfig.getInstance().saveChatIndex()
    if (failures.length) throw failures[0]
  }

  private async followNotes(path: string, renames: readonly PathRename[]): Promise<void> {
    const { app } = GlobalStore.getInstance()
    // Through the open session when there is one, so its log writer stays in step with the
    // file it thinks it wrote; otherwise straight onto the end of the file, which is what a
    // chat log is — the last meta record wins.
    const session = ChatService.getInstance().getSessionByFile(path)
    if (session) {
      session.setTouchedNotes(ChatStorage.renamedNotes(session.touched.value, renames))
      await session.save()
      return
    }

    // A comment's file belongs to `CommentService.handleRenames`, which rewrites `touched`
    // there alongside the anchor. Both walks run on the same rename, and two of them reading
    // this file and appending to it would leave whichever landed last overwriting the
    // other's field — the anchor or the links, at random.
    if (this.isCommentPath(path)) return

    const file = app.vault.getAbstractFileByPath(path)
    if (!(file instanceof TFile)) return
    if (await deferRecovery(app, file)) return
    const metadata = parseChatMetadata(await app.vault.read(file))
    if (isDiscussion(metadata)) return // Its anchor and touched links have one writer.
    if (!metadata?.touched?.length) return
    const touched = ChatStorage.renamedNotes(metadata.touched, renames)
    if (JSON.stringify(touched) === JSON.stringify(metadata.touched)) return
    await this.transformDiscussion(file, (content) => {
      const current = parseChatMetadata(content)
      if (!current) throw new UiError(uiMessage('streamBError.1af2ceac85'))
      return (
        content +
        serializeMetadata(
          { ...current, touched: ChatStorage.renamedNotes(current.touched ?? [], renames) },
          current
        )
      )
    })
  }

  /** Public because `CommentService` creates the comment folder before writing into it. */
  async ensureFolder(path: string): Promise<void> {
    const { app } = GlobalStore.getInstance()
    const parts = path.split('/')
    let current = ''
    for (const part of parts) {
      current = current ? `${current}/${part}` : part
      if (!app.vault.getAbstractFileByPath(current)) {
        await app.vault.createFolder(current)
      }
    }
  }

  static destroy(): void {
    const storage = ChatStorage.instance
    if (storage)
      for (const event of storage.discussionEvents) storage.discussionVault?.offref(event)
    ChatStorage.instance = null
  }
}
