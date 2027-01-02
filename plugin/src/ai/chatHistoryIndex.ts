import dayjs from 'dayjs'
import { TFile } from 'obsidian'
import { toRaw } from 'vue'
import { DATE_FORMAT } from '@/constants/dates'
import { AbeleConfig } from '@/services/AbeleConfig'
import { GlobalStore } from '@/stores/GlobalStore'
import {
  conversationMessageTime,
  MESSAGE_TIMES_VERSION,
  messageTimesCooperatively,
  parseChatMetadataCooperatively,
  type ChatSnapshot,
} from './ChatLog'
import { chatPreview } from './chatPreview'
import { deferChat } from './chatReadPolicy'
import { isDiscussion } from './commentIdentity'
import { RunStorage } from './RunStorage'
import type { AiChatHistoryEntry, ChatMessage, ChatMetadata, TouchedNote } from './types'

/** The same dates `messageTimes` reads from a file, from a conversation in memory. */
export function snapshotTimes(snapshot: ChatSnapshot) {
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

/** What the index needs to know about the chat files it describes. */
interface ChatHistoryFiles {
  read(file: TFile): Promise<string>
  /** Counts a file's change notifications, so a read can tell it was overtaken by one. */
  changes(file: TFile): number | undefined
  isCommentPath(path: string): boolean
}

/**
 * The list of chats this device keeps: one entry per chat file, rebuilt out of the files.
 *
 * Owns the entries in the settings (`chatHistory`) and the queue of partial phone reads. It only
 * ever reads chat files; `ChatStorage` writes them and tells the index what it wrote.
 */
export class ChatHistoryIndex {
  constructor(private readonly files: ChatHistoryFiles) {}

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
   * (`chatIndexFile.ts`), and nothing merges it across devices. A chat answered on another
   * device arrives here as a file this one has either never seen — the first half — or has an
   * entry for that was written before the answer and names no notes. Without the second half
   * such a chat would show as linked only on the device it was answered on.
   *
   * `mtime` is what keeps it cheap: a chat folder is every conversation ever had, and each
   * file is the whole of one. Only a file that has moved on since it was last read is read.
   */
  async refreshHistory(skip?: ReadonlySet<string>): Promise<AiChatHistoryEntry[]> {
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
      if (skip?.has(file.path)) continue
      if (deferChat(file)) {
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
        const changes = this.files.changes(file)
        const content = await this.files.read(file)
        const metadata = await parseChatMetadataCooperatively(content)
        if (metadata?.type !== 'abele-chat' || metadata.kind === 'comment') continue
        const times = await messageTimesCooperatively(content)
        if (
          file.stat.mtime !== mtime ||
          file.stat.size !== size ||
          changes !== this.files.changes(file)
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
    const revision = `${mtime}:${size}:${path}`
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
    const changes = this.files.changes(file)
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
    if (
      !existing &&
      !opened &&
      (!base || !path.startsWith(base + '/') || this.files.isCommentPath(path))
    )
      return
    const prior = JSON.stringify(existing)
    const preview = opened
      ? { metadata: opened, recent: opened }
      : await (source ?? this.previewSource(file))
    if (
      file.path !== path ||
      file.stat.mtime !== mtime ||
      file.stat.size !== size ||
      this.files.changes(file) !== changes ||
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
    if (deferChat(file)) {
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
    const changes = this.files.changes(file)
    let metadata
    let times
    const mtime = file.stat.mtime,
      size = file.stat.size
    try {
      const content = await this.files.read(file)
      metadata = await parseChatMetadataCooperatively(content)
      times = await messageTimesCooperatively(content)
    } catch {
      return false
    }
    if (
      file.stat.mtime !== mtime ||
      file.stat.size !== size ||
      changes !== this.files.changes(file)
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
   * The index is a single JSON file holding every chat's history entry, so
   * writing it on a save that changed no title would cost more than the chat write itself.
   */
  updateHistoryEntry(path: string, title: string, summary?: string): void {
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
  noteMessageTimes(path: string, snapshot: ChatSnapshot): void {
    const entry = AbeleConfig.getInstance().ai.chatHistory?.find((e) => e.path === path)
    if (!entry) return
    Object.assign(entry, snapshotTimes(snapshot))
  }

  /** The same dates, moved on by the messages just appended rather than read from all of them. */
  noteAppendedTimes(path: string, messages: ChatMessage[]): void {
    const entry = this.getHistory().find((item) => item.path === path)
    if (!entry) return
    for (const message of messages) {
      const at = conversationMessageTime(message)
      if (!at) continue
      if (!entry.firstMessageAt || at < entry.firstMessageAt) entry.firstMessageAt = at
      if (!entry.lastMessageAt || at > entry.lastMessageAt) entry.lastMessageAt = at
    }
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
}
