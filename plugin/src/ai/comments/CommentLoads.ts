import { Platform, TFile } from 'obsidian'
import { shallowReactive } from 'vue'
import { dispatchCommentsChanged } from '@/editor/CommentPlugin'
import { GlobalStore } from '@/stores/GlobalStore'
import type { PreparedDiscussion } from '../chatDiscussions'
import { ChatService } from '../ChatService'
import { ChatSession } from '../ChatSession'
import { ChatStorage } from '../ChatStorage'
import type { CommentService } from '../CommentService'

/** Who holds the live comments; a finished read is handed over through `adopt`. */
type LoadsHost = Pick<
  CommentService,
  | 'adopt'
  | 'commentPath'
  | 'expanded'
  | 'forget'
  | 'getSessionByFile'
  | 'load'
  | 'sessionFor'
  | 'sessions'
>

/**
 * Reads comment files into sessions, once per file, and tells the notes that asked.
 *
 * It owns the reads in progress, the ids with nothing behind them, and the count that makes a
 * read started before a removal worthless.
 */
export class CommentLoads {
  constructor(private readonly host: LoadsHost) {}

  /** Loads in flight: a field that repaints twice must not start two of them. */
  private readonly loading = new Map<string, Promise<ChatSession | null>>()

  /**
   * Ids with no file behind them.
   *
   * Without this a marker whose comment has been deleted by hand livelocks the editor: the
   * load finds nothing, the answer repaints the field, the field touches the id again. They
   * are forgotten whenever the folder's contents may have changed under us.
   */
  readonly missing = shallowReactive(new Set<string>())

  /**
   * Bumped when a comment is removed, so a load already reading that file does not adopt it
   * afterwards and quietly resurrect a comment the person deleted.
   */
  private readonly generations = new Map<string, number>()

  /** Loads started since the last repaint, and the notes waiting to hear about them. */
  private readonly batch: Promise<ChatSession | null>[] = []
  private readonly pendingNotes = new Set<string>()
  private settling = false

  async load(
    id: string,
    sourceFile?: TFile,
    passive = false,
    prepared?: PreparedDiscussion
  ): Promise<ChatSession | null> {
    const generation = this.generations.get(id) ?? 0
    const validated =
      sourceFile ??
      (await ChatStorage.getInstance().findDiscussion(id, passive, (value) => {
        prepared = value
      }))
    if (!validated) {
      this.missing.add(id)
      return null
    }
    if ((this.generations.get(id) ?? 0) !== generation) return null
    const path = validated.path
    const known = this.host.getSessionByFile(path)
    if (known) {
      try {
        await known.reconcileForSelectionReturn()
      } catch {
        return null
      }
      const committedId = known.commentId
      if (!committedId || (!sourceFile && committedId !== id)) return null
      for (const [key, owner] of [...this.host.sessions, ...this.host.expanded])
        if (owner === known && key !== committedId) this.host.forget(key)
      if (!this.host.sessions.has(committedId) && !this.host.expanded.has(committedId))
        this.host.adopt(committedId, known)
      return known
    }

    const pending = this.loading.get(path)
    if (pending !== undefined) return pending

    const task = (async (): Promise<ChatSession | null> => {
      const { app } = GlobalStore.getInstance()
      const file = validated
      if (!(file instanceof TFile)) {
        this.missing.add(id)
        return null
      }

      const session = new ChatSession(ChatService.getInstance(), undefined, { kind: 'comment' })
      let resolvedId: string | undefined
      try {
        await session.load(file, prepared)
        resolvedId = session.commentId ?? undefined
      } catch (e) {
        // A file that will not parse is a file no repeat will fix, and the marker asks again
        // every repaint — so it is written off here rather than retried for ever, and the
        // half-built session goes with it.
        console.error(`[Abele] Failed to read comment ${id}:`, e)
        session.destroy()
        this.missing.add(id)
        return null
      }

      if ((this.generations.get(id) ?? 0) !== generation) {
        // Removed while this was reading it. Filing it now would put a deleted comment back.
        session.destroy()
        return null
      }

      if (
        !resolvedId ||
        (!sourceFile && resolvedId !== id) ||
        app.vault.getAbstractFileByPath(file.path) !== file
      ) {
        session.destroy()
        return null
      }
      this.host.adopt(session.commentId ?? id, session)
      return session
    })()

    this.loading.set(path, task)
    try {
      return await task
    } finally {
      for (const [key, pending] of this.loading) if (pending === task) this.loading.delete(key)
    }
  }

  touch(notePath: string, ids: string[]): void {
    const unseen = ids.filter(
      (id) =>
        !this.host.sessionFor(id) &&
        !this.loading.has(this.host.commentPath(id)) &&
        !this.missing.has(id)
    )
    if (!unseen.length) return

    for (const id of unseen)
      this.batch.push(Platform.isPhone ? this.host.load(id, undefined, true) : this.host.load(id))
    this.pendingNotes.add(notePath)
    this.scheduleRepaint()
  }

  /**
   * One repaint per batch of loads, once they have all settled.
   *
   * The field calls `touch` once per marker inside a single synchronous rebuild, so answering
   * each one separately would repaint a note with five comments five times, and every repaint
   * asks again. The microtask is what collects that whole rebuild into one answer; nothing is
   * dispatched at all unless a load actually produced a session, which is what keeps a marker
   * with no file from starting the cycle over.
   */
  private scheduleRepaint(): void {
    if (this.settling) return
    this.settling = true

    void Promise.resolve().then(async () => {
      let produced = false

      // A load may adopt a session whose watcher starts another; draining rather than
      // awaiting once keeps those in the same batch instead of giving them a repaint each.
      while (this.batch.length) {
        const wave = this.batch.splice(0)
        const results = await Promise.allSettled(wave)
        produced ||= results.some((r) => r.status === 'fulfilled' && r.value !== null)
      }

      const notes = [...this.pendingNotes]
      this.pendingNotes.clear()
      this.settling = false

      if (!produced) return
      for (const note of notes) dispatchCommentsChanged(note)
    })
  }

  /** Makes any read of this comment already under way come to nothing. */
  supersede(id: string): void {
    this.generations.set(id, (this.generations.get(id) ?? 0) + 1)
  }

  /** A file moved while it was being read: the read goes on under the new path. */
  followRename(oldPath: string, path: string): Promise<ChatSession | null> | undefined {
    const pending = this.loading.get(oldPath)
    if (pending) {
      this.loading.set(path, pending)
      this.loading.delete(oldPath)
    }
    return pending
  }

  clear(): void {
    this.loading.clear()
    this.missing.clear()
    this.generations.clear()
    this.batch.length = 0
    this.pendingNotes.clear()
    this.settling = false
  }
}
