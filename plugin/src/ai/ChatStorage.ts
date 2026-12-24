import {
  confirmWholeChat,
  phoneChatReferences,
  phoneChatPages,
  needsDesktop,
  type PhoneHistory,
} from './phoneChatPages'
import { chatPreview } from './chatPreview'
import { pageOpenChat, requireSmallChat } from './chatReadPolicy'
import { adapterEngineReceiver, adapterPathGate, nativeChunkPort } from '@/sync/vaultPathLinks'
import { sha256 } from '@noble/hashes/sha2'
import { bytesToHex } from '@noble/hashes/utils'
import { UiError, uiMessage } from '@/i18n/streamBErrors'

import { GlobalStore } from '@/stores/GlobalStore'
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
import {
  AiChatHistoryEntry,
  DEFAULT_AI_SETTINGS,
  type ChatMessage,
  type ChatMetadata,
  type TouchedNote,
} from './types'
import {
  canonicalDiscussionPath,
  discussionIdentity,
  DiscussionIdentityConflict,
  isDiscussion,
} from './commentIdentity'
import { RunStorage, isRunTranscript } from './RunStorage'
import {
  chatCopyPath,
  deferChat,
  deferRecovery,
  inspectChat,
  readChat,
  readChatSnapshot,
  rewriteChat,
  transformChat,
} from './chatCopy'
import {
  chatPrefix,
  encodeRewriteCopy,
  identifyRewriteBytes,
  type ChatPrefix,
} from './chatRewriteIdentity'
import { ChatService } from './ChatService'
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
  messageTimesCooperatively,
  conversationMessageTime,
  MESSAGE_TIMES_VERSION,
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

type AttentionProjection = (content: string) => Promise<ChatAttentionSnapshot>

const PAGED_CHAT_MIN_BYTES = 64 * 1024

function assertChatTarget(content: string): void {
  if (isRunTranscript(content)) throw new UiError(uiMessage('streamBError.79654b25ba'))
}

/** The same dates `messageTimes` reads from a file, from a conversation in memory. */
function snapshotTimes(snapshot: ChatSnapshot) {
  let first = 0
  let last = 0
  for (const message of snapshot.messages) {
    const at = conversationMessageTime(message)
    if (!at) continue
    if (!first || at < first) first = at
    if (at > last) last = at
  }
  return { firstMessageAt: first, lastMessageAt: last, messageTimesVersion: MESSAGE_TIMES_VERSION }
}

interface PreparedDiscussion {
  snapshot: ParsedChat
  identity?: string
  revision: string
  /** Transient exact verified bytes, never retained by the lookup index. */
  content: string
}
interface DiscussionObservation {
  id?: string
  revision: string
  file: TFile
  mtime: number
  size: number
  discussion: boolean
  normalized: boolean
  failed?: boolean
  failedOwnerId?: string
  failedOwners?: string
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

class ChatAppendRevisionChanged extends Error {}

const TAIL_BYTES = 8192

function tailDigest(prefix: ChatPrefix) {
  let tail = ''
  for (let i = prefix.parts.length - 1; i >= 0 && tail.length < TAIL_BYTES; i--)
    tail = prefix.parts[i].slice(-TAIL_BYTES) + tail
  return bytesToHex(sha256(new TextEncoder().encode(tail).subarray(-TAIL_BYTES)))
}

type ChatHandle = Awaited<ReturnType<NonNullable<ReturnType<typeof nativeChunkPort>['open']>>>

async function identity(handle: ChatHandle) {
  if (!handle.stat) return
  const stat = await handle.stat({ bigint: true })
  if (!stat.ino || !stat.ctimeNs || !stat.mtimeNs) return
  return {
    key: [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':'),
    size: Number(stat.size),
  }
}

async function chatStamp(vault: Vault, path: string) {
  if (Platform.isMobile) return
  try {
    const { open, fullPath } = nativeChunkPort(vault.adapter)
    if (!open || !fullPath) return
    const handle = await open(fullPath(path), 'r')
    try {
      return await identity(handle)
    } finally {
      await handle.close()
    }
  } catch {
    return
  }
}

// O_APPEND without O_CREAT pins the destination across renames. A concurrent
// append preserves both records. On any uncertain outcome reconcile the plan
// against the current path instead of replaying it on a replacement inode.
async function appendOrdinary(
  vault: Vault,
  file: TFile,
  path: string,
  stamp: string | undefined,
  prior: ChatPrefix,
  next: ChatPrefix,
  backup: string,
  onWrite: () => void
) {
  const adapter = vault.adapter as Vault['adapter'] & {
    queue?<T>(action: () => Promise<T>): Promise<T>
    reconcileInternalFile?(path: string): Promise<void>
  }
  if (
    !stamp ||
    Platform.isMobile ||
    !adapter.queue ||
    !adapter.reconcileInternalFile ||
    prior.bytes < TAIL_BYTES
  )
    return
  const current = () => file.path === path && toRaw(vault.getAbstractFileByPath(path)) === file
  let attempted = false
  try {
    if (await adapter.exists(backup)) return
    const { open, fullPath } = nativeChunkPort(adapter)
    if (!open || !fullPath) return
    const digest = tailDigest(prior)
    // Keep a single append syscall even for a multi-record plan.
    const bytes = new Uint8Array(next.bytes - prior.bytes)
    const encoder = new TextEncoder()
    await finishChatWorkCooperatively(
      (function* (): Generator<void, void> {
        let offset = 0
        for (let i = prior.parts.length; i < next.parts.length; i++) {
          const part = next.parts[i]
          for (let start = 0; start < part.length; ) {
            let end = Math.min(start + 131072, part.length)
            if (end < part.length && /[\uD800-\uDBFF]/.test(part[end - 1])) end++
            offset += encoder.encodeInto(part.slice(start, end), bytes.subarray(offset)).written
            start = end
            yield
          }
        }
        if (offset !== bytes.length) throw Error('Chat byte count changed')
      })()
    )
    let readBytes = 0
    const result = await adapter.queue(async () => {
      const handle = await open(fullPath(path), 'append-existing')
      try {
        const read = async (offset: number, length: number) => {
          const block = new Uint8Array(length)
          const result = await handle.read(block, 0, length, offset)
          if (result.bytesRead !== length) throw Error('Short chat tail read')
          readBytes += length
          return block
        }
        const tailMatches = async () =>
          bytesToHex(sha256(await read(prior.bytes - TAIL_BYTES, TAIL_BYTES))) === digest
        const before = await identity(handle)
        if (
          before?.key !== stamp ||
          before.size !== prior.bytes ||
          !(await tailMatches()) ||
          (await identity(handle))?.key !== stamp ||
          !current()
        )
          return
        onWrite()
        attempted = true
        const { bytesWritten } = await handle.write(bytes, 0, bytes.length, null)
        const after = await identity(handle)
        if (
          bytesWritten !== bytes.length ||
          (after && after.size > prior.bytes && after.size < next.bytes)
        )
          throw new UiError(uiMessage('streamBError.0550ea75bd'))
        if (after?.size !== next.bytes || !(await tailMatches()))
          throw new ChatAppendRevisionChanged()
        const hash = prior.state.clone()
        for (let offset = prior.bytes; offset < next.bytes; offset += 131072)
          hash.update(await read(offset, Math.min(next.bytes - offset, 131072)))
        if (
          bytesToHex(hash.digest()) !== bytesToHex(next.state.clone().digest()) ||
          (await identity(handle))?.key !== after.key ||
          (await chatStamp(vault, path))?.key !== after.key ||
          !current()
        )
          throw new ChatAppendRevisionChanged()
        return after.key
      } finally {
        await handle.close()
      }
    })
    if (!result) return
    await adapter.reconcileInternalFile(path)
    if (!current() || (await chatStamp(vault, path))?.key !== result)
      throw new ChatAppendRevisionChanged()
    console.debug('[Abele] Chat tail verified', { readBytes, writtenBytes: bytes.length })
    return result
  } catch (error) {
    if (attempted) throw error
    return
  }
}

interface PendingAppend {
  chars: number
  source: string
  data: string
  history: Map<string, string[]>
  counts: Map<string, number>
}

function* prefixLines(parts: string[]) {
  let carry = ''
  for (const part of parts) {
    let start = 0
    for (let end = part.indexOf('\n'); end >= 0; end = part.indexOf('\n', start)) {
      yield carry + part.slice(start, end)
      carry = ''
      start = end + 1
    }
    carry += part.slice(start)
  }
  if (carry) yield carry
}

function recordId(line: string): string | undefined {
  if (!line.startsWith('{"k":"msg"')) return
  try {
    return JSON.parse(line).id
  } catch {
    throw new UiError(uiMessage('streamBError.0550ea75bd'))
  }
}

const fingerprint = (line: string) => bytesToHex(sha256(new TextEncoder().encode(line)))

// Only a failed native write needs historical evidence. Keep counts for
// repeated internal records and ordered fingerprints for affected message IDs,
// so an uncertain writer cannot pin a second transcript after eviction.
function* pendingAppend(
  prefix: Pick<ChatPrefix, 'parts' | 'chars'>,
  source: string,
  data: string
): Generator<void, PendingAppend> {
  const history = new Map<string, string[]>()
  const counts = new Map<string, number>()
  for (const line of data.split('\n')) {
    const id = recordId(line)
    if (id) history.set(id, [])
    else if (line) counts.set(line, 0)
  }
  for (const line of prefixLines(prefix.parts)) {
    yield
    const id = recordId(line)
    if (id) history.get(id)?.push(fingerprint(line))
    else if (counts.has(line)) counts.set(line, (counts.get(line) ?? 0) + 1)
  }
  return { chars: prefix.chars, source, data, history, counts }
}

// Compare the raw history before consulting the last-wins projection. An
// unrelated edit can move every offset, including the end of our old prefix.
function* reconcileAttempt(
  attempt: PendingAppend,
  content: string,
  known: boolean
): Generator<void, Map<string, number>> {
  const records = new Map<string, number>()
  const intended = new Set(attempt.data.split('\n'))
  const positions = new Map<string, number>()
  const counts = new Map(attempt.counts)
  for (const line of prefixLines([known ? content.slice(attempt.chars) : content])) {
    yield
    if (!line) continue
    const id = recordId(line)
    const prior = id && attempt.history.get(id)
    if (id && prior) {
      const index = positions.get(id) ?? 0
      if (!known && index < prior.length) {
        if (prior[index] !== fingerprint(line))
          throw new UiError(uiMessage('streamBError.0550ea75bd'))
        positions.set(id, index + 1)
        continue
      }
      if (!intended.has(line)) throw new UiError(uiMessage('streamBError.0550ea75bd'))
    } else if (!known) {
      if (!intended.has(line)) continue
      const old = counts.get(line) ?? 0
      if (old) {
        counts.set(line, old - 1)
        continue
      }
    }
    records.set(line, (records.get(line) ?? 0) + 1)
  }
  if (!known)
    for (const [id, lines] of attempt.history)
      if ((positions.get(id) ?? 0) !== lines.length)
        throw new UiError(uiMessage('streamBError.0550ea75bd'))
  return records
}

/** Chat files deleted here on purpose, not ones that went away by themselves. */
const deletedHere = new WeakSet<TFile>()

export const wasDeletedHere = (file: TFile): boolean => deletedHere.has(toRaw(file))

export class ChatStorage {
  private readonly appendSources = new WeakMap<TFile, { source: string; chars: number }>()
  private readonly uncertain = new WeakMap<object, PendingAppend>()
  private readonly appendCheckpoints = new WeakMap<TFile, AppendCheckpoint>()
  private readonly ordinaryAppends = new WeakSet<TFile>()
  private readonly modificationCounts = new WeakMap<TFile, number>()
  private readonly pageDisk = browserChatPageDisk()
  private readonly pages = this.pageDisk ? new ChatPages(this.pageDisk) : null

  // The vault owns TFiles even after their tabs close. Only the most recently
  // used checkpoint needs chunks for the locked append. Other files revalidate.
  private latestPrefix?: WeakRef<AppendCheckpoint>

  /** Files whose creation did not finish, by the path asked for, with what was to be in them. */
  private leftovers = new Map<string, { path: string; content: string; chatId?: string }>()

  private publishCheckpoint(file: TFile, checkpoint: AppendCheckpoint) {
    if (checkpoint.prefix) {
      const previous = this.latestPrefix?.deref()
      if (previous) previous.prefix = undefined
      checkpoint.source = bytesToHex(checkpoint.prefix.state.clone().digest())
      this.appendSources.set(file, {
        source: checkpoint.source,
        chars: checkpoint.prefix.chars,
      })
      this.latestPrefix = new WeakRef(checkpoint)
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

  pendingOrdinaryAppend(file: TFile): Promise<unknown> | undefined {
    file = toRaw(file)
    if (this.ordinaryAppends.has(file)) return this.discussionWrites.get(file)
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
    return this.cachedPages(file)
  }

  private async cachedPages(file: TFile): Promise<OpenChatPages | null> {
    // Small conversations open directly from their source, without a display-cache detour.
    if (file.stat.size < PAGED_CHAT_MIN_BYTES) return null
    this.bindDiscussionVault()
    try {
      const revision = this.pageRevision(file)
      const key = this.pageKey(file)
      const pages = (await this.pages?.open(key, revision)) ?? null
      if (pages) {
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
    const { parsed, hasInternalMessages } = display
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
    return coldDisplayPages(revision, parsed, hasInternalMessages)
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

  async writeFolderAccess(path: string, content: string): Promise<void> {
    const vault = GlobalStore.getInstance().app.vault
    const file = vault.getAbstractFileByPath(path)
    if (file instanceof TFile) await vault.modify(file, content)
    else await vault.create(path, content)
  }

  private static instance: ChatStorage | null = null

  static getInstance(): ChatStorage {
    if (!ChatStorage.instance) {
      ChatStorage.instance = new ChatStorage()
    }
    return ChatStorage.instance
  }

  private selectionIdentities = new Map<string, string | undefined>()
  private readonly discussionPaths = new Map<string, DiscussionObservation>()
  private readonly discussionIds = new Map<string, Set<string>>()
  private readonly discussionWrites = new WeakMap<TFile, Promise<unknown>>()
  private readonly discussionRenames = new WeakMap<TFile, { logicalPath: string }>()
  private readonly discussionObservedPaths = new WeakMap<TFile, string>()
  private readonly discussionDirty = new Set<string>()
  private discussionVault?: Vault
  private discussionEvents: EventRef[] = []
  private discussionIndexComplete = false
  private discussionScanning?: Promise<void>
  private discussionRevision = 0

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
    if (!this.discussionRenames.has(file))
      this.discussionRenames.set(file, { logicalPath: canonicalDiscussionPath(oldPath) })
    this.invalidateDiscussion(oldPath)
    this.invalidateDiscussion(file.path)
  }

  private forgetDiscussionObservation(path: string): void {
    const entry = this.discussionPaths.get(path)
    this.discussionPaths.delete(path)
    if (entry?.id) {
      const paths = this.discussionIds.get(entry.id)
      paths?.delete(path)
      if (!paths?.size) this.discussionIds.delete(entry.id)
    }
  }

  private recordDiscussionObservation(path: string, entry: DiscussionObservation): void {
    const previous = this.discussionObservedPaths.get(entry.file)
    if (previous && previous !== path) this.forgetDiscussionObservation(previous)
    this.discussionObservedPaths.set(entry.file, path)
    this.forgetDiscussionObservation(path)
    this.discussionPaths.set(path, entry)
    if (entry.id) {
      const paths = this.discussionIds.get(entry.id) ?? new Set<string>()
      paths.add(path)
      this.discussionIds.set(entry.id, paths)
    }
    this.discussionDirty.delete(path)
  }

  private observationCurrent(path: string, file: TFile, entry?: DiscussionObservation): boolean {
    return (
      !!entry &&
      entry.file === toRaw(file) &&
      file.path === path &&
      entry.mtime === file.stat.mtime &&
      entry.size === file.stat.size &&
      !this.discussionDirty.has(path)
    )
  }

  /** Metadata-only inventory: one read per changed revision, with no sessions or ownership tie-break. */
  private async refreshDiscussionIndex(inventory = false): Promise<void> {
    this.bindDiscussionVault()
    if (this.discussionScanning) {
      await this.discussionScanning
      return this.refreshDiscussionIndex(inventory)
    }
    if (this.discussionIndexComplete && !inventory && !this.discussionDirty.size) return
    const scan = async () => {
      const vault = GlobalStore.getInstance().app.vault
      if (inventory || !this.discussionIndexComplete) {
        const files = vault.getFiles().filter((file) => file.extension === 'abchat')
        const present = new Set(files.map((file) => file.path))
        for (const path of this.discussionPaths.keys())
          if (!present.has(path)) this.forgetDiscussionObservation(path)
        for (const file of files)
          if (!this.observationCurrent(file.path, file, this.discussionPaths.get(file.path)))
            this.discussionDirty.add(file.path)
      }
      while (this.discussionDirty.size) {
        const path = this.discussionDirty.values().next().value!
        this.discussionDirty.delete(path)
        const file = vault.getAbstractFileByPath(path)
        if (!(file instanceof TFile) || file.extension !== 'abchat') {
          this.forgetDiscussionObservation(path)
          continue
        }
        const mtime = file.stat.mtime
        const size = file.stat.size
        let data
        try {
          data =
            (await this.navigationCheckpoint(file))?.metadata ??
            (this.deferInventory(file)
              ? (await this.preview(file))?.metadata
              : await parseChatMetadataCooperatively(await this.readNavigationFile(file)))
        } catch (error) {
          this.forgetDiscussionObservation(path)
          this.discussionDirty.add(path)
          throw error
        }
        if (GlobalStore.getInstance().app.vault !== vault)
          throw new UiError(uiMessage('streamBError.705ef1d387'))
        if (
          file.path !== path ||
          file.stat.mtime !== mtime ||
          file.stat.size !== size ||
          this.discussionDirty.has(path)
        ) {
          this.discussionDirty.add(file.path)
          this.forgetDiscussionObservation(path)
          continue
        }
        const discussion = isDiscussion(data)
        let id: string | undefined
        let normalized = false
        let failed = false
        if (discussion && data) {
          try {
            if (
              data.commentId &&
              data.commentLocation &&
              canonicalDiscussionPath(data.commentLocation) === path
            ) {
              id = data.commentId
              // A preview can identify a candidate, never grant marker ownership.
              normalized = !this.deferInventory(file)
            } else if (!data.commentLocation) {
              const historical = data.commentId ?? file.basename
              if (`${ChatStorage.commentsFolder()}/${historical}.abchat` === path) id = historical
            }
          } catch {
            failed = true
          }
        }
        this.recordDiscussionObservation(path, {
          id,
          normalized,
          discussion,
          failed,
          file: toRaw(file),
          mtime,
          size,
          revision: String(++this.discussionRevision),
        })
      }
      this.discussionIndexComplete = true
    }
    const pending = scan()
    this.discussionScanning = pending
    try {
      await pending
    } finally {
      if (this.discussionScanning === pending) this.discussionScanning = undefined
    }
  }

  /** A file reservation shared by preparation, discovery, rename and normal saves. */
  private async withDiscussionFile<T>(file: TFile, work: () => Promise<T>): Promise<T> {
    file = toRaw(file)
    const previous = this.discussionWrites.get(file)
    const task = (previous ?? Promise.resolve()).catch(() => {}).then(work)
    this.discussionWrites.set(file, task)
    try {
      return await task
    } finally {
      if (this.discussionWrites.get(file) === task) this.discussionWrites.delete(file)
    }
  }

  invalidateDiscussion(path?: string): void {
    if (path === undefined) {
      this.discussionPaths.clear()
      this.discussionIds.clear()
      this.discussionDirty.clear()
      this.discussionIndexComplete = false
      return
    }
    this.forgetDiscussionObservation(path)
    this.discussionDirty.add(path)
  }

  discussionIdAt(path: string): string | undefined {
    const entry = this.discussionPaths.get(path)
    const file = GlobalStore.getInstance().app.vault.getAbstractFileByPath(path)
    return entry?.normalized && file instanceof TFile && this.observationCurrent(path, file, entry)
      ? entry.id
      : undefined
  }

  /** Synchronous UI hint only; authoritative opening/deletion uses findDiscussion. */
  discussionPathFor(id: string): string | undefined {
    if (!this.discussionIndexComplete) return undefined
    const paths = this.discussionIds.get(id)
    if (paths?.size !== 1) return undefined
    const path = [...paths][0]
    return this.discussionIdAt(path) === id ? path : undefined
  }

  private discussionOwnerStamp(id: string): string {
    return JSON.stringify([id, [...(this.discussionIds.get(id) ?? [])].sort()])
  }

  /** Mandatory before restoration, migration, discovery publication or a session write. */
  prepareDiscussion(
    file: TFile,
    oldLogicalPath?: string,
    options: { recover?: boolean } = {}
  ): Promise<PreparedDiscussion> {
    return this.prepareDiscussionWith(file, oldLogicalPath, options.recover ?? true)
  }

  /** Discovery uses the same exact-byte identity gate, but cannot expose a partial transcript
   * to a writer. Its projection has already validated the log and collected terminal IDs. */
  async prepareDiscussionAttention(
    file: TFile,
    project: AttentionProjection
  ): Promise<ChatAttentionSnapshot> {
    const { snapshot } = await this.prepareDiscussionWith(file, undefined, false, project)
    return {
      metadata: snapshot.metadata,
      records: snapshot.records,
      version: snapshot.version,
      damaged: snapshot.damaged,
      torn: snapshot.torn,
    }
  }

  private prepareDiscussionWith(
    file: TFile,
    oldLogicalPath: string | undefined,
    recover: boolean,
    project?: AttentionProjection,
    validateTarget?: (content: string) => void
  ): Promise<PreparedDiscussion> {
    this.bindDiscussionVault()
    if (oldLogicalPath) this.noteDiscussionRename(file, oldLogicalPath)
    return this.withDiscussionFile(file, () =>
      this.prepareDiscussionLocked(file, oldLogicalPath, recover, project, validateTarget)
    ).catch((error) => {
      if (error instanceof DiscussionIdentityConflict) {
        const entry = this.discussionPaths.get(file.path)
        if (entry) {
          entry.failed = true
          entry.failedOwnerId = error.ownerId
          entry.failedOwners = error.ownerId ? this.discussionOwnerStamp(error.ownerId) : undefined
        }
      } else this.invalidateDiscussion(file.path)
      throw error
    })
  }

  private async prepareDiscussionLocked(
    file: TFile,
    oldLogicalPath?: string,
    recover = true,
    project?: AttentionProjection,
    validateTarget?: (content: string) => void
  ): Promise<PreparedDiscussion> {
    this.bindDiscussionVault()
    file = toRaw(file)
    const { app } = GlobalStore.getInstance()
    if (oldLogicalPath) this.invalidateDiscussion(oldLogicalPath)
    const projectSnapshot = async (text: string): Promise<ParsedChat> =>
      project
        ? { ...(await project(text)), messages: [], internalMessages: [] }
        : parseChatCooperatively(text)
    let initial: { content: string; parsed: ParsedChat } | undefined
    if (recover && !project) initial = await readChatSnapshot(app, file, validateTarget)
    else {
      if (recover) await readChat(app, file)
      const content = await app.vault.read(file)
      const parsed = await projectSnapshot(content)
      if (
        !recover &&
        (parsed.torn || parsed.damaged || !parsed.metadata) &&
        (await app.vault.adapter.exists(chatCopyPath(app, file.path)))
      )
        throw new UiError(uiMessage('streamBError.3fe6722d6b'))
      initial = { content, parsed }
    }
    // Discussion publication relies on a fresh candidate read after recovery, including
    // trusted renames while inventory/publication is suspended. Reuse only ordinary chats.
    if (initial?.parsed.metadata && isDiscussion(initial.parsed.metadata)) initial = undefined
    for (let attempt = 0; attempt < 8; attempt++) {
      const path = canonicalDiscussionPath(file.path)
      const previous = initial?.content ?? (await app.vault.read(file))
      const snapshot = initial?.parsed ?? (await projectSnapshot(previous))
      initial = undefined
      const metadata = snapshot.metadata
      if (!metadata) {
        this.recordDiscussionObservation(path, {
          file,
          revision: String(++this.discussionRevision),
          mtime: file.stat.mtime,
          size: file.stat.size,
          discussion: false,
          normalized: false,
        })
        return { snapshot, revision: String(++this.discussionRevision), content: previous }
      }
      // Ordinary chats have no discussion binding to normalize or publish. Validate the
      // same bytes once, but do not retain/reparse another complete transcript on return.
      if (!isDiscussion(metadata)) {
        if (file.path !== path) continue
        const confirmed = await app.vault.read(file)
        // A trusted title rename can finish during the read. Retry at its new path before
        // interpreting a missing old-path entry as deletion.
        if (file.path !== path || confirmed !== previous) continue
        if (toRaw(app.vault.getAbstractFileByPath(path)) !== file)
          throw new UiError(uiMessage('streamBError.653067e964'))
        const revision = String(++this.discussionRevision)
        this.recordDiscussionObservation(path, {
          file,
          revision,
          mtime: file.stat.mtime,
          size: file.stat.size,
          discussion: false,
          normalized: false,
        })
        return { snapshot, revision, content: previous }
      }
      await this.refreshDiscussionIndex()
      if (file.path !== path) continue
      // A forced candidate read can supersede an older observation before its modify event
      // arrives. Record its self-declaration for conflict detection, not as an adopted owner.
      let declaredId: string | undefined
      if (isDiscussion(metadata)) {
        if (
          metadata.commentId &&
          metadata.commentLocation &&
          canonicalDiscussionPath(metadata.commentLocation) === path
        )
          declaredId = metadata.commentId
        else if (!metadata.commentLocation) {
          const historical = metadata.commentId ?? file.basename
          if (`${ChatStorage.commentsFolder()}/${historical}.abchat` === path)
            declaredId = historical
        }
      }
      if (this.discussionPaths.get(path)?.id !== declaredId)
        this.recordDiscussionObservation(path, {
          id: declaredId,
          revision: String(++this.discussionRevision),
          file,
          mtime: file.stat.mtime,
          size: file.stat.size,
          discussion: isDiscussion(metadata),
          normalized: false,
        })
      // Use provenance attached to this file's active operation, not just a queued callback.
      const rename = this.discussionRenames.get(file)
      const logical =
        metadata.commentLocation === path ? path : (rename?.logicalPath ?? oldLogicalPath ?? path)
      const markerPath = (id: string) => `${ChatStorage.commentsFolder()}/${id}.abchat`
      let legacyOwnerEstablished = false
      if (
        !metadata.commentLocation &&
        metadata.commentId &&
        markerPath(metadata.commentId) !== logical
      ) {
        const original = this.discussionPaths.get(markerPath(metadata.commentId))
        legacyOwnerEstablished = original?.id === metadata.commentId
      }
      const identity = await discussionIdentity(
        metadata,
        logical,
        markerPath,
        legacyOwnerEstablished
      )
      if (identity) {
        const owners = this.discussionIds.get(identity)
        if (owners && [...owners].some((owner) => owner !== path))
          throw new DiscussionIdentityConflict(uiMessage('streamBError.a32bd46d12'), identity)
      }
      if (file.path !== path) continue
      if (toRaw(app.vault.getAbstractFileByPath(path)) !== file)
        throw new UiError(uiMessage('streamBError.653067e964'))
      let committed = previous
      if (identity && (metadata.commentId !== identity || metadata.commentLocation !== path)) {
        const next = { ...metadata, commentId: identity, commentLocation: path }
        // Legacy JSON cannot accept a log record; encode its entire recognized snapshot.
        const content =
          snapshot.version === 1
            ? serializeChat({
                ...(project ? await parseChatCooperatively(previous) : snapshot),
                metadata: next,
              })
            : previous + (previous.endsWith('\n') ? '' : '\n') + serializeMetadata(next, metadata)
        let changed = false
        try {
          await rewriteChat(app, file, content, (current) => {
            if (current !== previous) {
              changed = true
              throw new UiError(uiMessage('streamBError.f43a0fbfa4'))
            }
            if (file.path !== path) {
              changed = true
              throw new UiError(uiMessage('streamBError.3fcb34cb40'))
            }
            if (toRaw(app.vault.getAbstractFileByPath(path)) !== file)
              throw new UiError(uiMessage('streamBError.653067e964'))
          })
        } catch (error) {
          if (changed) continue
          throw error
        }
        committed = content
        if (project) Object.assign(snapshot, await project(content))
      }
      // The next trusted move starts at this committed checkpoint, even if another rename
      // arrived while the rewrite's cleanup or the following confirmation was awaiting I/O.
      if (identity && rename && this.discussionRenames.get(file) === rename)
        rename.logicalPath = path
      if ((await app.vault.read(file)) !== committed) continue
      // A local observation token, not an identity or a persisted assignment. Exact bytes
      // are checked at the storage boundary; the cache keeps no transcript.
      const revision = String(++this.discussionRevision)
      // No identity is visible until its exact revision was committed and read back.
      if (file.path !== path) continue
      this.recordDiscussionObservation(path, {
        id: identity,
        revision,
        file,
        mtime: file.stat.mtime,
        size: file.stat.size,
        discussion: isDiscussion(metadata),
        normalized: identity !== undefined,
      })
      if (identity) {
        await this.refreshDiscussionIndex()
        if ([...(this.discussionIds.get(identity) ?? [])].some((owner) => owner !== path))
          throw new DiscussionIdentityConflict(uiMessage('streamBError.a32bd46d12'), identity)
      }
      const confirmedSnapshot =
        project || committed === previous ? snapshot : await parseChatCooperatively(committed)
      // Index reconciliation itself awaits I/O. A rename or sync replacement during that
      // final await must be reread before returning the committed snapshot to an adopter.
      if (file.path !== path || (await app.vault.read(file)) !== committed) continue
      if (toRaw(app.vault.getAbstractFileByPath(path)) !== file)
        throw new UiError(uiMessage('streamBError.653067e964'))
      if (this.discussionRenames.get(file) === rename) this.discussionRenames.delete(file)
      return {
        snapshot: confirmedSnapshot,
        identity,
        revision,
        content: committed,
      }
    }
    throw new UiError(uiMessage('streamBError.8bbaf67475'))
  }

  /** Non-session writers use the same reservation and gate as session saves. */
  async transformDiscussion(
    file: TFile,
    change: (content: string) => string,
    check?: () => void
  ): Promise<void> {
    requireSmallChat(file)
    const prepared = await this.withDiscussionFile(file, () =>
      this.prepareDiscussionLocked(file, undefined, false)
    )
    const write = async (verified: PreparedDiscussion) => {
      // Metadata append callbacks need a log, not JSON followed by an unreadable meta line.
      // This migration is computed only after identity preparation and written against the
      // original verified bytes, preserving every recognized message and metadata field.
      const base =
        verified.snapshot.version === 1 && verified.snapshot.metadata
          ? serializeChat({ ...verified.snapshot, metadata: verified.snapshot.metadata })
          : verified.content
      const next = change(base)
      if (next === base) return
      check?.()
      this.appendCheckpoints.delete(toRaw(file))
      await rewriteChat(
        GlobalStore.getInstance().app,
        file,
        next,
        () => check?.(),
        verified.content
      )
    }
    if (!prepared.identity) {
      await write(prepared)
      return
    }
    await this.withDiscussionFile(file, async () => {
      const verified = await this.prepareDiscussionLocked(file, undefined, false)
      await write(verified)
      await this.prepareDiscussionLocked(file)
    })
  }

  async rewriteDiscussion(
    file: TFile,
    content: string,
    check: (previous: string) => void,
    retainPublication = false
  ): Promise<void> {
    const prepared = await this.withDiscussionFile(file, () =>
      this.prepareDiscussionLocked(file, undefined, false)
    )
    // Rewrite recovery can leave a valid prefix before a vault event arrives.
    // An earlier append checkpoint must not veto rewriting that prefix from live state.
    this.appendCheckpoints.delete(toRaw(file))
    if (!prepared.identity) {
      await rewriteChat(
        GlobalStore.getInstance().app,
        file,
        content,
        check,
        prepared.content,
        retainPublication
      )
      return
    }
    await this.withDiscussionFile(file, async () => {
      const verified = await this.prepareDiscussionLocked(file, undefined, false)
      await rewriteChat(
        GlobalStore.getInstance().app,
        file,
        content,
        check,
        verified.content,
        retainPublication
      )
      await this.prepareDiscussionLocked(file)
    })
  }

  /** Even an explicit opening must validate the candidate's declared identity. */
  async findDiscussion(
    id: string,
    passive = false,
    onPrepared?: (prepared: PreparedDiscussion) => void
  ): Promise<TFile | null> {
    const { app } = GlobalStore.getInstance()
    await this.refreshDiscussionIndex(true)
    for (const entry of [...this.discussionPaths.values()]) {
      if (!entry.discussion || entry.normalized || (await deferRecovery(app, entry.file))) continue
      if (
        entry.failed &&
        (!entry.failedOwnerId ||
          entry.failedOwners === this.discussionOwnerStamp(entry.failedOwnerId))
      )
        continue
      try {
        await this.prepareDiscussion(entry.file)
      } catch {
        /* Conflicted/ambiguous revisions grant no ownership; unchanged conflicts need no repeated normalization. */
      }
    }
    await this.refreshDiscussionIndex()
    let path = this.discussionPathFor(id)
    if (!path && !passive && Platform.isPhone) {
      const candidates = this.discussionIds.get(id)
      if (candidates?.size === 1) path = [...candidates][0]
      else if (!candidates && !id.includes('/')) {
        const conventional = app.vault.getAbstractFileByPath(
          `${ChatStorage.commentsFolder()}/${id}.abchat`
        )
        if (conventional instanceof TFile && (await deferRecovery(app, conventional)))
          path = conventional.path
      }
    }
    if (!path) return null
    const file = app.vault.getAbstractFileByPath(path)
    if (!(file instanceof TFile)) return null
    if (passive && (await deferRecovery(app, file))) return null
    try {
      if (onPrepared && (pageOpenChat(file) || (await this.largeRecovery(file))))
        await confirmWholeChat()
      const prepared = await this.prepareDiscussion(file)
      if (prepared.identity !== id) return null
      onPrepared?.(prepared)
      return file
    } catch {
      return null
    }
  }

  /** Discussion files may be filed alongside their parent chats. */
  async discussionFiles(): Promise<TFile[]> {
    await this.refreshDiscussionIndex(true)
    return [...this.discussionPaths.values()]
      .filter((entry) => entry.discussion)
      .map((entry) => entry.file)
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
    wouldLose?: (snapshot: ParsedChat) => boolean
  ): Promise<TFile | null> {
    if (!existingFile)
      return this.savePreparedChat(snapshot, plan, undefined, undefined, newDirectory)
    const file = toRaw(existingFile)
    return this.withDiscussionFile(file, async () => {
      if (phone) {
        const { app } = GlobalStore.getInstance()
        if (
          plan.kind !== 'append' ||
          (await app.vault.adapter.exists(chatCopyPath(app, file.path)))
        )
          needsDesktop()
        const base = this.pageRevision(file)
        const { vault } = app
        const path = file.path
        const backup = chatCopyPath(app, path)
        // Share the publication lock with adapter writers. Only this append's
        // receiver already owns the gate. Other vault calls still queue behind it.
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
          return phone.append(plan.data, () => receiver.append(file, plan.data))
        })
        // The adapter can confirm the append while the vault still reports the
        // old size. Publish only under the revision of the verified bytes.
        const revision =
          stamp && stamp.size !== file.stat.size
            ? `${Math.round(stamp.mtime)}:${stamp.size}`
            : this.pageRevision(file)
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
      if (revalidateAppend && plan.kind === 'append') {
        const { app } = GlobalStore.getInstance()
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
            if (JSON.stringify(disk) !== JSON.stringify(message))
              throw new UiError(uiMessage('streamBError.0550ea75bd'))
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
                const id = recordId(line)
                if (id && local.has(id)) throw new UiError(uiMessage('streamBError.0550ea75bd'))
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
      const prepared = await this.prepareDiscussionLocked(file, undefined, plan.kind === 'rewrite')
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
        downgraded
      )
    })
  }

  private async savePreparedChat(
    snapshot: ChatSnapshot,
    plan: ChatWritePlan,
    existingFile?: TFile,
    verifiedContent?: string,
    newDirectory?: string,
    verifiedSnapshot?: ParsedChat,
    baseRevision?: string,
    checkpoint?: AppendCheckpoint & { prefix: ChatPrefix },
    revalidateAppend = false,
    missing?: (data: string) => string,
    onWrite?: () => void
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
      const next = {
        ...metadata,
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
      const beforeConfirmation = async () => {
        confirmationEvents = this.modificationCounts.get(existingFile)
        if (!isDiscussion(metadata) && existingFile.stat.size >= PAGED_CHAT_MIN_BYTES)
          confirmedStamp = (await chatStamp(app.vault, path))?.key
      }
      if (plan.kind === 'append' && (checkpoint || revalidateAppend || isDiscussion(metadata))) {
        const check = (current: string) => {
          if (
            (!checkpoint && current !== previous) ||
            existingFile.path !== path ||
            toRaw(app.vault.getAbstractFileByPath(path)) !== existingFile
          ) {
            if (checkpoint) throw new ChatAppendRevisionChanged()
            throw new UiError(uiMessage('streamBError.0550ea75bd'))
          }
          if (revalidateAppend) onWrite?.()
        }
        if (checkpoint?.prefix && nextPrefix) {
          appended = await appendOrdinary(
            app.vault,
            existingFile,
            path,
            checkpoint.revision ? checkpoint.stamp : undefined,
            checkpoint.prefix,
            nextPrefix,
            chatCopyPath(app, path),
            () => onWrite?.()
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
      } else {
        writePath = 'rewrite'
        verifiedWrite = await rewriteChat(
          app,
          existingFile,
          plan.content,
          undefined,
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
      const cacheRevision =
        readBackRevision === this.pageRevision(existingFile) ? readBackRevision : undefined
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
      const prefix =
        verifiedOrdinary && existingFile.stat.size >= PAGED_CHAT_MIN_BYTES
          ? (nextPrefix ??
            (await chatPrefix(
              committedContent,
              undefined,
              inlineImages(snapshot.internalMessages)
            )))
          : undefined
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
        this.publishCheckpoint(existingFile, {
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
        })
      }
      if (recorded)
        snapshot.metadata = metadata = {
          ...metadata,
          attention: mergeAttentionTruth(metadata.attention ?? {}, recorded.attention ?? {}),
        }
      this.updateHistoryEntry(
        existingFile.path,
        metadata.title || existingFile.basename,
        metadata.summary
      )
      if (!checkpoint) this.noteMessageTimes(existingFile.path, snapshot)
      else if (plan.kind === 'append') {
        const delta = written ?? (await writtenChatMessages(plan))
        const entry = this.getHistory().find((item) => item.path === path)
        if (entry) {
          for (const message of delta.messages) {
            const at = conversationMessageTime(message)
            if (!at) continue
            if (!entry.firstMessageAt || at < entry.firstMessageAt) entry.firstMessageAt = at
            if (!entry.lastMessageAt || at > entry.lastMessageAt) entry.lastMessageAt = at
          }
        }
      }
      // Discussion publication still needs exact identity arbitration.
      let confirmedMetadata = recorded ?? metadata
      if (isDiscussion(metadata)) {
        const confirmed = await this.prepareDiscussionLocked(existingFile)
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
              this.appendCheckpoints.get(existingFile)?.revision === cacheRevision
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
            hasInternalMessages:
              committed.hasInternalMessages ||
              (plan.kind === 'append' && disk.internalMessages.length > 0),
          },
          cacheRevision
        )
      }
      return existingFile
    }

    let content = plan.kind === 'rewrite' ? plan.content : serializeChat(snapshot)
    const title = metadata.title || `Chat ${dayjs().format('YYYY-MM-DD HH-mm')}`
    const defaultPath = this.resolveChatPath(title)
    const desiredPath = newDirectory
      ? `${newDirectory}/${defaultPath.slice(defaultPath.lastIndexOf('/') + 1)}`
      : defaultPath

    // Ensure parent folder exists
    const folder = desiredPath.substring(0, desiredPath.lastIndexOf('/'))
    if (folder) await this.ensureFolder(folder)

    // A creation that failed may have left its file behind: the same chat goes on with that one.
    const left = this.leftovers.get(desiredPath)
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
    this.leftovers.set(desiredPath, { path, content, chatId: metadata.chatId })
    if (reused)
      await app.vault.process(reused, (current) => {
        if (!left?.content.startsWith(current))
          throw new UiError(uiMessage('streamBError.0550ea75bd'))
        return content
      })
    const file = reused ?? (await app.vault.create(path, content))
    const revision = this.pageRevision(file)
    const prepared = await this.prepareDiscussion(file)
    this.leftovers.delete(desiredPath)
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
    const stamp = await chatStamp(GlobalStore.getInstance().app.vault, path)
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

  async loadChat(file: TFile, prepared?: PreparedDiscussion): Promise<ParsedChat> {
    const { app } = GlobalStore.getInstance()
    file = toRaw(file)
    this.bindDiscussionVault()
    const revision = this.pageRevision(file)
    const path = file.path
    const modifications = this.modificationCounts.get(file)
    const stamp =
      file.stat.size >= PAGED_CHAT_MIN_BYTES ? await chatStamp(app.vault, path) : undefined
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
    verified ??= await this.prepareDiscussionWith(
      file,
      undefined,
      true,
      undefined,
      assertChatTarget
    )
    const parsed = verified.snapshot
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
    return AbeleConfig.getInstance().ai.chatHistory || []
  }

  /** A confirmed local placement write updates the same device-local cache as a remote edit. */
  noteTreeFolder(path: string, folder: string | null | undefined): void {
    const entry = this.getHistory().find((entry) => entry.path === path)
    if (!entry || (entry.treeFolderIndexed && entry.treeFolderId === folder)) return
    entry.treeFolderId = folder
    entry.treeFolderIndexed = true
    this.saveHistory()
  }

  /**
   * Walks the chat folder: adds what is not in the index, and re-reads what has changed.
   *
   * Both halves exist for the same reason. The file is the source of truth for a chat's links,
   * its recap and its agent; the index is a copy each device keeps for itself
   * (`chatIndexFile.ts`), and nothing merges it across devices. A chat answered on a phone arrives here as a file this machine has either
   * never seen — the first half — or has an entry for that was written before any of that
   * happened, and names no notes at all. That second one is what a person saw as "I only see
   * the linked chats on the phone".
   *
   * `mtime` is what keeps it cheap: a chat folder is every conversation ever had, and each
   * file is the whole of one. Only a file that has moved on since it was last read is read.
   */
  async refreshHistory(): Promise<AiChatHistoryEntry[]> {
    const config = AbeleConfig.getInstance()
    const { app } = GlobalStore.getInstance()

    if (!config.ai.chatHistory) config.ai.chatHistory = []

    // A chat deleted in the file explorer, or by sync from another device, left its entry
    // behind: the history went on listing it and opening it found nothing.
    const seen = new Set<string>()
    const present = config.ai.chatHistory.filter((e) => {
      if (seen.has(e.path) || !(app.vault.getAbstractFileByPath(e.path) instanceof TFile))
        return false
      seen.add(e.path)
      return true
    })
    const pruned = present.length !== config.ai.chatHistory.length
    if (pruned) config.ai.chatHistory = present
    const settle = (): AiChatHistoryEntry[] => {
      if (pruned) {
        GlobalStore.getInstance().chatLinksVersion.value++
        this.saveHistory()
      }
      return config.ai.chatHistory
    }

    const known = new Map(config.ai.chatHistory.map((e) => [e.path, e]))

    // Derive base folder from chatFolder template (strip {{...}} parts)
    const baseFolder = config.ai.chatFolder.replace(/\/?\{\{.*$/, '').replace(/\/$/, '')
    if (!baseFolder) return settle()

    const folder = app.vault.getAbstractFileByPath(baseFolder)
    if (!folder) return settle()

    const files: TFile[] = []
    const collect = (f: any) => {
      if (f instanceof TFile && (f.extension === 'abchat' || f.extension === 'json')) {
        files.push(f)
      }
      if (f.children) f.children.forEach(collect)
    }
    collect(folder)

    let added = 0
    let changed = pruned
    for (const file of files) {
      if (this.deferInventory(file)) {
        const result = await this.previewHistory(file)
        if (result === 'added') added++
        else if (result === 'updated') changed = true
        continue
      }
      const entry = known.get(file.path)
      if (entry) {
        // Ours and open in a tab writes through `linkNotes` as it goes, so the index is
        // already ahead of anything read here; everything else is judged by the clock.
        // An entry from before the dates were kept is read once more to fill them in.
        if (
          entry.mtime === file.stat.mtime &&
          entry.size === file.stat.size &&
          entry.treeFolderIndexed === true &&
          entry.lastMessageAt !== undefined &&
          entry.messageTimesVersion === MESSAGE_TIMES_VERSION
        )
          continue
        changed = (await this.syncEntry(entry, file)) || changed
        continue
      }

      try {
        // Only the metadata is needed here, and in a log that is one line out of thousands.
        const mtime = file.stat.mtime,
          size = file.stat.size
        const changes = this.modificationCounts.get(file)
        const content = await this.readNavigationFile(file)
        const metadata = await parseChatMetadataCooperatively(content)
        if (metadata?.type !== 'abele-chat' || metadata.kind === 'comment') continue
        const times = await messageTimesCooperatively(content)
        if (
          file.stat.mtime !== mtime ||
          file.stat.size !== size ||
          changes !== this.modificationCounts.get(file)
        )
          continue
        // Another refresh or an open chat may have published while this read was pending.
        if (config.ai.chatHistory.some((entry) => entry.path === file.path)) continue
        config.ai.chatHistory.push({
          path: file.path,
          title: metadata.title || file.basename,
          created: metadata.created || '',
          // The file is the source of truth for these three; this is where the index is
          // rebuilt out of it, for a chat that arrived by sync or a restore.
          notes: metadata.touched?.length ? metadata.touched : undefined,
          recap: metadata.recap || undefined,
          summary: metadata.summary || undefined,
          agentId: metadata.agentId || undefined,
          firstMessageAt: times.first,
          lastMessageAt: times.last,
          messageTimesVersion: MESSAGE_TIMES_VERSION,
          mtime: file.stat.mtime,
          size: file.stat.size,
          treeFolderId: metadata.treeFolderId,
          treeFolderIndexed: true,
        })
        added++
      } catch {
        // Not a valid chat file
      }
    }

    if (added) {
      config.ai.chatHistory.sort((a, b) => (b.created || '').localeCompare(a.created || ''))
    }
    if (added || changed) {
      // Those entries were built out of the files' own `touched`, so they carry links nothing
      // has drawn yet.
      GlobalStore.getInstance().chatLinksVersion.value++
      this.saveHistory()
    }

    return config.ai.chatHistory
  }

  private previewQueue = Promise.resolve()
  private readonly pendingPreviews = new WeakMap<
    TFile,
    {
      revision: string
      result: ReturnType<typeof chatPreview>
    }
  >()

  /** History, attention and discussion discovery share one native copy at a time.
   * The persisted hint is partial evidence only, never a full inventory stamp. */
  async preview(file: TFile): ReturnType<typeof chatPreview> {
    const source = this.previewSource(file)
    if (await this.previewHistory(file, undefined, source)) {
      GlobalStore.getInstance().chatLinksVersion.value++
      this.saveHistory()
    }
    return source
  }

  private previewSource(file: TFile): ReturnType<typeof chatPreview> {
    file = toRaw(file)
    const { path } = file
    const { mtime, size } = file.stat
    const revision = this.pageRevision(file) + ':' + path
    const pending = this.pendingPreviews.get(file)
    if (pending?.revision === revision) return pending.result
    const entry = this.getHistory().find((row) => row.path === path)
    const hint = entry?.phonePreview
    if (hint?.mtime === mtime && hint.size === size) {
      const recent: ChatMetadata = {
        type: 'abele-chat',
        providerId: '',
        modelId: hint.modelId ?? '',
        created: entry.created,
        attention: hint.attention,
        pendingToolCalls: hint.approvals?.map(({ id, name }) => ({ id, name, arguments: {} })),
      }
      return Promise.resolve({
        metadata: { ...recent, title: entry.title, agentId: entry.agentId },
        recent,
      })
    }
    const { vault } = GlobalStore.getInstance().app
    const result = this.previewQueue.then(() => {
      if (
        file.path !== path ||
        file.stat.mtime !== mtime ||
        file.stat.size !== size ||
        toRaw(vault.getAbstractFileByPath(path)) !== file
      )
        return null
      return chatPreview(vault, file)
    })
    this.pendingPreviews.set(file, { revision, result })
    const clear = () => {
      if (this.pendingPreviews.get(file)?.result === result) this.pendingPreviews.delete(file)
    }
    this.previewQueue = result.then(clear, clear)
    return result
  }

  /** A partial read must never certify a complete history revision. */
  private async previewHistory(
    file: TFile,
    opened?: ChatMetadata,
    source?: ReturnType<typeof chatPreview>
  ): Promise<'added' | 'updated' | undefined> {
    const config = AbeleConfig.getInstance()
    const { app } = GlobalStore.getInstance()
    const { path } = file
    const { mtime, size, ctime } = file.stat
    const changes = this.modificationCounts.get(file)
    const base = config.ai.chatFolder.replace(/\/?\{\{.*$/, '').replace(/\/$/, '')
    if (file.extension !== 'abchat' || path.startsWith(RunStorage.getInstance().runsFolder() + '/'))
      return
    const history = (config.ai.chatHistory ??= [])
    const existing = history.find((e) => e.path === path)
    if (
      !opened &&
      ((existing?.phonePreview?.size === size && existing.phonePreview.mtime === mtime) ||
        (source === undefined &&
          existing?.size === size &&
          existing.mtime === mtime &&
          existing.messageTimesVersion === MESSAGE_TIMES_VERSION))
    )
      return
    if (!existing && !opened && (!base || !path.startsWith(base + '/') || this.isCommentPath(path)))
      return
    const prior = JSON.stringify(existing)
    const preview = opened
      ? { metadata: opened, recent: opened }
      : await (source ?? this.previewSource(file))
    if (
      file.path !== path ||
      file.stat.mtime !== mtime ||
      file.stat.size !== size ||
      this.modificationCounts.get(file) !== changes ||
      toRaw(app.vault.getAbstractFileByPath(path)) !== toRaw(file) ||
      config.ai.chatHistory !== history ||
      history.find((e) => e.path === path) !== existing ||
      JSON.stringify(existing) !== prior ||
      isDiscussion(preview?.metadata)
    )
      return
    const entry: AiChatHistoryEntry = existing ?? {
      path,
      title: file.basename,
      created: dayjs(ctime || mtime).format(DATE_FORMAT),
      firstMessageAt: ctime,
      lastMessageAt: mtime,
    }
    if (preview && !opened) {
      entry.phonePreview = {
        mtime,
        size,
        modelId: preview.metadata.modelId,
        attention: preview.recent.attention,
        approvals: preview.recent.pendingToolCalls?.map(({ id, name }) => ({ id, name })),
      }
    }
    const metadata = existing ? preview?.recent : preview?.metadata
    if (metadata) {
      if (metadata.title) entry.title = metadata.title
      if (metadata.created) entry.created = metadata.created
      if (metadata.agentId) entry.agentId = metadata.agentId
      // A rename can update the index without rewriting the closed transcript.
      if (metadata.touched?.length) {
        const known = entry.notes
        entry.notes = !known?.length
          ? metadata.touched
          : metadata.touched.map((note, index) => {
              const priorLink = known[index]
              return priorLink &&
                priorLink.at === note.at &&
                priorLink.path !== note.path &&
                !app.vault.getFileByPath(note.path)
                ? priorLink
                : note
            })
      }
      if (metadata.summary) entry.summary = metadata.summary
      if (metadata.recap) entry.recap = metadata.recap
      if (metadata.treeFolderId !== undefined) entry.treeFolderId = metadata.treeFolderId
    }
    if (!existing) {
      history.push(entry)
      return 'added'
    }
    if (JSON.stringify(entry) !== prior) return 'updated'
  }

  async refreshEntry(file: TFile, opened?: ChatMetadata): Promise<void> {
    if (this.deferInventory(file)) {
      if (await this.previewHistory(file, opened)) {
        GlobalStore.getInstance().chatLinksVersion.value++
        this.saveHistory()
      }
      return
    }
    const config = AbeleConfig.getInstance()
    const entry = config.ai.chatHistory?.find((e) => e.path === file.path)
    if (
      !entry ||
      (entry.mtime === file.stat.mtime &&
        entry.size === file.stat.size &&
        entry.treeFolderIndexed === true &&
        entry.messageTimesVersion === MESSAGE_TIMES_VERSION)
    )
      return

    if (await this.syncEntry(entry, file)) {
      GlobalStore.getInstance().chatLinksVersion.value++
      this.saveHistory()
    }
  }

  /**
   * Copies what a chat file says about itself into its index entry.
   *
   * Answers whether anything a reader would notice moved, so the caller can decide whether to
   * pay for an index write: the index is one JSON file holding every chat's entry.
   */
  private async syncEntry(entry: AiChatHistoryEntry, file: TFile): Promise<boolean> {
    const changes = this.modificationCounts.get(file)
    let metadata
    let times
    const mtime = file.stat.mtime,
      size = file.stat.size
    try {
      const content = await this.readNavigationFile(file)
      metadata = await parseChatMetadataCooperatively(content)
      times = await messageTimesCooperatively(content)
    } catch {
      return false
    }
    if (
      file.stat.mtime !== mtime ||
      file.stat.size !== size ||
      changes !== this.modificationCounts.get(file)
    )
      return false
    // The clock is recorded either way: a file that cannot be parsed as a chat is not a file
    // to try again on every refresh.
    const seen = entry.mtime
    const seenSize = entry.size
    entry.mtime = file.stat.mtime
    entry.size = file.stat.size
    if (metadata?.type !== 'abele-chat') return seen === undefined

    // The three the type calls mirrored, and not the title: a chat renamed here has its new
    // name in the index before the file has been written again, and reading the file back
    // would take that name away from the person who just gave it.
    const notes = metadata.touched?.length ? metadata.touched : undefined
    const recap = metadata.recap || undefined
    const agentId = metadata.agentId || undefined
    // A summary is only ever added, never taken away: an entry that has one keeps it against a
    // file written by an older build that did not know the field.
    const summary = metadata.summary || entry.summary

    const same =
      JSON.stringify(entry.notes) === JSON.stringify(notes) &&
      entry.recap === recap &&
      entry.summary === summary &&
      entry.agentId === agentId &&
      entry.treeFolderIndexed === true &&
      entry.treeFolderId === metadata.treeFolderId &&
      entry.firstMessageAt === times.first &&
      entry.lastMessageAt === times.last &&
      entry.messageTimesVersion === MESSAGE_TIMES_VERSION

    entry.messageTimesVersion = MESSAGE_TIMES_VERSION
    entry.firstMessageAt = times.first
    entry.lastMessageAt = times.last
    entry.notes = notes
    entry.recap = recap
    entry.summary = summary
    entry.agentId = agentId
    entry.treeFolderId = metadata.treeFolderId
    entry.treeFolderIndexed = true

    return !same || seen !== entry.mtime || seenSize !== entry.size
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

  // ── History management (stored in the plugin's chat-index.json: `chatIndexFile.ts`) ──

  /**
   * Writes the history without the caller waiting on it. Those callers are chat writes and
   * index syncs that must not stall on the index file, so nobody awaits this — and a write
   * that fails, or that lands after the plugin unloaded, is logged here rather than left as an
   * unhandled rejection.
   */
  private saveHistory(): void {
    AbeleConfig.getInstance()
      .saveChatIndex()
      .catch((err) => console.error('[Abele] Failed to save the chat history', err))
  }

  /** Public because expansion adds a comment file to the history the moment it becomes a chat. */
  addHistoryEntry(entry: AiChatHistoryEntry): void {
    const config = AbeleConfig.getInstance()
    if (!config.ai.chatHistory) config.ai.chatHistory = []
    // The path keys the history index, independently of the durable selection chatId.
    // Expansion runs on every reopen, so without this the same conversation is listed twice.
    if (config.ai.chatHistory.some((e) => e.path === entry.path)) return
    config.ai.chatHistory.unshift(entry)
    // A chat arriving in the index may already name notes — an expanded comment does, and so
    // does one that came in by sync. Without this its card never appears under them.
    GlobalStore.getInstance().chatLinksVersion.value++
    this.saveHistory()
  }

  /**
   * Mirrors a chat's note links into its history entry, so a footer never opens a chat file.
   *
   * A no-op when the path has no entry — which is how an unexpanded comment stays out of every
   * footer without a rule of its own: a comment is not in the history until it is expanded.
   */
  linkNotes(chatPath: string, notes: TouchedNote[], recap?: string, agentId?: string): void {
    const config = AbeleConfig.getInstance()
    const entry = config.ai.chatHistory?.find((e) => e.path === chatPath)
    if (!entry) return

    const next = notes.length ? notes : undefined
    const unchanged =
      JSON.stringify(entry.notes) === JSON.stringify(next) &&
      entry.recap === (recap || undefined) &&
      entry.agentId === (agentId || undefined)
    // The index is one JSON file holding every chat's entry, so a save that changed nothing
    // costs more than the chat write that prompted it. Same guard as `updateHistoryEntry`.
    if (unchanged) return

    entry.notes = next
    entry.recap = recap || undefined
    entry.agentId = agentId || undefined
    GlobalStore.getInstance().chatLinksVersion.value++
    this.saveHistory()
  }

  /**
   * The folder comments live in.
   *
   * Here rather than on `CommentService`, which reads it through this: the two answers have to
   * be the same one, and a blank setting meaning the built-in folder to one reader and nothing
   * at all to the other is how the rename skip stopped holding.
   */
  static commentsFolder(): string {
    return AbeleConfig.getInstance().ai.commentFolder || DEFAULT_AI_SETTINGS.commentFolder
  }

  /** Whether a chat file lives in the comments folder, and so is a comment's to rewrite. */
  private isCommentPath(path: string): boolean {
    return path.startsWith(`${ChatStorage.commentsFolder()}/`)
  }

  /**
   * Rewrites one note path in a list of links, keeping when it was written.
   *
   * Static because `CommentService` needs the same rewrite over a comment's file, and a rename
   * that produced two different answers in the two places is the bug this avoids.
   */
  static renamedNotes(notes: TouchedNote[], oldPath: string, newPath: string): TouchedNote[] {
    return notes.map((note) => (note.path === oldPath ? { path: newPath, at: note.at } : note))
  }

  /**
   * Follows a renamed note into every chat that wrote it — the index entry and the file both.
   *
   * Only the chats that name the old path are read: a rename of a note nothing worked on costs
   * one walk of an in-memory array and no disk at all.
   */
  async handleNoteRename(oldPath: string, newPath: string): Promise<void> {
    const { app } = GlobalStore.getInstance()
    const config = AbeleConfig.getInstance()
    const affected = this.getHistory().filter((entry) =>
      entry.notes?.some((note) => note.path === oldPath)
    )
    if (!affected.length) return

    for (const entry of affected) {
      entry.notes = ChatStorage.renamedNotes(entry.notes ?? [], oldPath, newPath)

      // Through the open session when there is one, so its log writer stays in step with the
      // file it thinks it wrote; otherwise straight onto the end of the file, which is what a
      // chat log is — the last meta record wins.
      const session = ChatService.getInstance().getSessionByFile(entry.path)
      if (session) {
        session.touched.value = ChatStorage.renamedNotes(session.touched.value, oldPath, newPath)
        await session.save()
        continue
      }

      // A comment's file belongs to `CommentService.handleRename`, which rewrites `touched`
      // there alongside the anchor. Both walks run on the same rename, and two of them reading
      // this file and appending to it would leave whichever landed last overwriting the
      // other's field — the anchor or the links, at random.
      if (this.isCommentPath(entry.path)) continue

      const file = app.vault.getAbstractFileByPath(entry.path)
      if (!(file instanceof TFile)) continue
      if (await deferRecovery(app, file)) continue
      const metadata = parseChatMetadata(await app.vault.read(file))
      if (isDiscussion(metadata)) continue // Its anchor and touched links have one writer.
      if (!metadata?.touched?.length) continue
      const touched = ChatStorage.renamedNotes(metadata.touched, oldPath, newPath)
      if (JSON.stringify(touched) === JSON.stringify(metadata.touched)) continue
      await this.transformDiscussion(file, (content) => {
        const current = parseChatMetadata(content)
        if (!current) throw new UiError(uiMessage('streamBError.1af2ceac85'))
        return (
          content +
          serializeMetadata(
            {
              ...current,
              touched: ChatStorage.renamedNotes(current.touched ?? [], oldPath, newPath),
            },
            current
          )
        )
      })
    }

    GlobalStore.getInstance().chatLinksVersion.value++
    await config.saveChatIndex()
  }

  /**
   * The index is a single JSON file holding every chat's history entry, so
   * writing it on a save that changed no title would cost more than the chat write itself.
   */
  private updateHistoryEntry(path: string, title: string, summary?: string): void {
    const config = AbeleConfig.getInstance()
    const entry = config.ai.chatHistory?.find((e) => e.path === path)
    if (!entry) return
    const nextSummary = summary || entry.summary
    if (entry.title === title && entry.summary === nextSummary) return
    entry.title = title
    entry.summary = nextSummary
    this.saveHistory()
  }

  /**
   * Keeps an open chat's dates current in its entry as it is written in, without a settings write
   * of its own: the index is one file holding every chat, and a turn saves many times. The next
   * write of the index for any reason carries them, and the file's changed time has the next
   * `refreshHistory` read them from the file anyway.
   */
  private noteMessageTimes(path: string, snapshot: ChatSnapshot): void {
    const entry = AbeleConfig.getInstance().ai.chatHistory?.find((e) => e.path === path)
    if (!entry) return
    Object.assign(entry, snapshotTimes(snapshot))
  }

  /** Records a summary written for a chat that is not open, into its index entry. */
  setSummary(path: string, summary: string): void {
    const config = AbeleConfig.getInstance()
    const entry = config.ai.chatHistory?.find((e) => e.path === path)
    if (!entry || entry.summary === summary) return
    entry.summary = summary
    this.saveHistory()
  }

  /**
   * Public for the other direction: a comment returned to its note is a margin note again,
   * and a margin note has no business in the list of conversations somebody browses.
   */
  removeHistoryEntry(path: string): void {
    const config = AbeleConfig.getInstance()
    if (!config.ai.chatHistory) return
    config.ai.chatHistory = config.ai.chatHistory.filter((e) => e.path !== path)
    // The entry carried the links, so its card has to go with it — a comment sent back to its
    // note, or a chat deleted, must not leave a card behind pointing at nothing.
    GlobalStore.getInstance().chatLinksVersion.value++
    this.saveHistory()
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
