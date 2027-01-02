import { Platform, TFile } from 'obsidian'
import { toRaw } from 'vue'
import { UiError, uiMessage } from '@/i18n/streamBErrors'
import { AbeleConfig } from '@/services/AbeleConfig'
import { GlobalStore } from '@/stores/GlobalStore'
import { deferRecovery, readChat, readChatSnapshot, rewriteChat } from './chatCopy'
import {
  parseChatCooperatively,
  serializeChat,
  serializeMetadata,
  type ChatAttentionSnapshot,
  type ParsedChat,
} from './ChatLog'
import { deferChat, pageOpenChat, requireSmallChat } from './chatReadPolicy'
import {
  canonicalDiscussionPath,
  discussionIdentity,
  DiscussionIdentityConflict,
  isDiscussion,
} from './commentIdentity'
import { confirmWholeChat } from './phoneChatPages'
import { DEFAULT_AI_SETTINGS, type ChatMetadata } from './types'

/**
 * The folder comments live in.
 *
 * One answer for every reader: a blank setting meaning the built-in folder to one of them and
 * nothing at all to another is how the rename skip stopped holding.
 */
export function commentsFolder(): string {
  return AbeleConfig.getInstance().ai.commentFolder || DEFAULT_AI_SETTINGS.commentFolder
}

export type AttentionProjection = (content: string) => Promise<ChatAttentionSnapshot>

export interface PreparedDiscussion {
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

/** What the discussions need from the storage that owns the chat files. */
interface DiscussionFiles {
  /** Follows the vault in use, so a change to a chat file invalidates what is known of it. */
  watch(): void
  read(file: TFile): Promise<string>
  hasCopy(file: TFile): Promise<boolean>
  /** Metadata for the inventory only, from whatever already holds it. Never proof of identity. */
  metadata(file: TFile): Promise<ChatMetadata | null | undefined>
  /** `prepareDiscussion` as everyone else calls it, so a lookup takes the same door. */
  prepare(file: TFile): Promise<PreparedDiscussion>
  noteRename(file: TFile, oldPath: string): void
  forgetAppend(file: TFile): void
  largeRecovery(file: TFile): Promise<boolean>
}

/**
 * Which file is which discussion: the index of declared identities, the per-file reservation
 * every chat write takes, and the preparation that settles an identity on disk before anyone
 * may read or write a file as that discussion.
 */
export class ChatDiscussions {
  readonly discussionPaths = new Map<string, DiscussionObservation>()
  private readonly discussionIds = new Map<string, Set<string>>()
  private readonly discussionWrites = new WeakMap<TFile, Promise<unknown>>()
  private readonly discussionRenames = new WeakMap<TFile, { logicalPath: string }>()
  private readonly discussionObservedPaths = new WeakMap<TFile, string>()
  private readonly discussionDirty = new Set<string>()
  private discussionIndexComplete = false
  private discussionScanning?: Promise<void>
  private discussionRevision = 0

  constructor(private readonly files: DiscussionFiles) {}

  /** Where a moved file came from, kept until a preparation has settled its identity there. */
  noteRename(file: TFile, oldPath: string): void {
    if (!this.discussionRenames.has(file))
      this.discussionRenames.set(file, { logicalPath: canonicalDiscussionPath(oldPath) })
    this.invalidateDiscussion(oldPath)
    this.invalidateDiscussion(file.path)
  }

  /** The write holding this file's reservation, if one is under way. */
  pendingWrite(file: TFile): Promise<unknown> | undefined {
    return this.discussionWrites.get(file)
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
  private async refreshDiscussionIndex(
    inventory = false,
    skip?: ReadonlySet<string>
  ): Promise<void> {
    this.files.watch()
    if (this.discussionScanning) {
      await this.discussionScanning
      return this.refreshDiscussionIndex(inventory, skip)
    }
    if (this.discussionIndexComplete && !inventory && !this.discussionDirty.size) return
    const deferred = new Set<string>()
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
        if (skip?.has(path)) {
          deferred.add(path)
          continue
        }
        const file = vault.getAbstractFileByPath(path)
        if (!(file instanceof TFile) || file.extension !== 'abchat') {
          this.forgetDiscussionObservation(path)
          continue
        }
        const mtime = file.stat.mtime
        const size = file.stat.size
        let data
        try {
          data = await this.files.metadata(file)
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
              normalized = !deferChat(file)
            } else if (!data.commentLocation) {
              const historical = data.commentId ?? file.basename
              if (`${commentsFolder()}/${historical}.abchat` === path) id = historical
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
      // A navigation inventory can use a live session. Ownership discovery still has to
      // verify every deferred revision before it can choose a file.
      for (const path of deferred) this.discussionDirty.add(path)
      if (this.discussionScanning === pending) this.discussionScanning = undefined
    }
  }

  /** A file reservation shared by preparation, discovery, rename and normal saves. */
  async withDiscussionFile<T>(file: TFile, work: () => Promise<T>): Promise<T> {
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

  prepareDiscussionWith(
    file: TFile,
    oldLogicalPath: string | undefined,
    recover: boolean,
    project?: AttentionProjection,
    validateTarget?: (content: string) => void
  ): Promise<PreparedDiscussion> {
    this.files.watch()
    if (oldLogicalPath) this.files.noteRename(file, oldLogicalPath)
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

  async prepareDiscussionLocked(
    file: TFile,
    oldLogicalPath?: string,
    recover = true,
    project?: AttentionProjection,
    validateTarget?: (content: string) => void
  ): Promise<PreparedDiscussion> {
    this.files.watch()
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
      const content = await this.files.read(file)
      const parsed = await projectSnapshot(content)
      if (
        !recover &&
        (parsed.torn || parsed.damaged || !parsed.metadata) &&
        (await this.files.hasCopy(file))
      )
        throw new UiError(uiMessage('streamBError.3fe6722d6b'))
      initial = { content, parsed }
    }
    // Discussion publication relies on a fresh candidate read after recovery, including
    // trusted renames while inventory/publication is suspended. Reuse only ordinary chats.
    if (initial?.parsed.metadata && isDiscussion(initial.parsed.metadata)) initial = undefined
    for (let attempt = 0; attempt < 8; attempt++) {
      const path = canonicalDiscussionPath(file.path)
      const previous = initial?.content ?? (await this.files.read(file))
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
        const confirmed = await this.files.read(file)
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
          if (`${commentsFolder()}/${historical}.abchat` === path) declaredId = historical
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
      const markerPath = (id: string) => `${commentsFolder()}/${id}.abchat`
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
      if ((await this.files.read(file)) !== committed) continue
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
      if (file.path !== path || (await this.files.read(file)) !== committed) continue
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
      this.files.forgetAppend(file)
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
    this.files.forgetAppend(file)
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
        await this.files.prepare(entry.file)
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
        const conventional = app.vault.getAbstractFileByPath(`${commentsFolder()}/${id}.abchat`)
        if (conventional instanceof TFile && (await deferRecovery(app, conventional)))
          path = conventional.path
      }
    }
    if (!path) return null
    const file = app.vault.getAbstractFileByPath(path)
    if (!(file instanceof TFile)) return null
    if (passive && (await deferRecovery(app, file))) return null
    try {
      if (onPrepared && (pageOpenChat(file) || (await this.files.largeRecovery(file))))
        await confirmWholeChat()
      const prepared = await this.files.prepare(file)
      if (prepared.identity !== id) return null
      onPrepared?.(prepared)
      return file
    } catch {
      return null
    }
  }

  /** Discussion files may be filed alongside their parent chats. */
  async discussionFiles(skip?: ReadonlySet<string>): Promise<TFile[]> {
    await this.refreshDiscussionIndex(true, skip)
    return [...this.discussionPaths.values()]
      .filter((entry) => entry.discussion)
      .map((entry) => entry.file)
  }
}
