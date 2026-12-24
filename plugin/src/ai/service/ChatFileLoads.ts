import type { TFile } from 'obsidian'
import type { ChatService } from '../ChatService'
import type { ChatSession } from '../ChatSession'
import { ChatStorage } from '../ChatStorage'
import { CommentService } from '../CommentService'

interface FileOpenRequest {
  create: () => ChatSession | null
  current?: () => boolean
}

/**
 * The chat files being read into sessions, and those somebody is still opening.
 *
 * One read per file however many ask for it: two sessions on one file are two writers on one log.
 * It decides nothing about tabs; a caller presents the session it is given.
 */
export class ChatFileLoads {
  private loadingFiles = new Map<
    string,
    {
      session: ChatSession | null
      ready: Promise<ChatSession | null>
      requests: Map<symbol, FileOpenRequest>
    }
  >()

  constructor(
    private readonly host: Pick<
      ChatService,
      'getSessionByFile' | 'mutatePresentation' | 'restoreGeneration'
    >
  ) {}

  /** Reserved by a read in progress, so nothing else may be loaded into it. */
  isLoading(session: ChatSession): boolean {
    return [...this.loadingFiles.values()].some((load) => load.session === session)
  }

  /** Shared file I/O has no contextual-tab effects; callers apply its result in the queue. */
  load(
    file: TFile,
    create: () => ChatSession | null,
    current?: () => boolean,
    interactive = true
  ): Promise<ChatSession | null> {
    const request: FileOpenRequest = { create, current }
    const pending = this.loadingFiles.get(file.path)
    if (pending) {
      pending.requests.set(Symbol(), request)
      return pending.ready
    }
    const existing = this.host.getSessionByFile(file.path)
    if (existing)
      return existing
        .reconcileForSelectionReturn(current)
        .then(() =>
          existing.isDestroyed || existing.currentChatFile.value?.path !== file.path
            ? null
            : existing
        )
    let complete!: (session: ChatSession | null) => void
    let fail!: (error: unknown) => void
    const ready = new Promise<ChatSession | null>((resolve, reject) => {
      complete = resolve
      fail = reject
    })
    const entry = {
      session: null as ChatSession | null,
      ready,
      requests: new Map([[Symbol(), request]]),
    }
    this.loadingFiles.set(file.path, entry)
    const generation = this.host.restoreGeneration
    void (async () => {
      try {
        const recent = await ChatStorage.getInstance().openDisplayPages(file, interactive)
        const prepared = recent
          ? undefined
          : await ChatStorage.getInstance().prepareDiscussion(file)
        const identity = prepared?.identity
        let session: ChatSession | null = null
        if (identity)
          session = await CommentService.getInstance().load(identity, file, false, prepared)
        else {
          session =
            this.host.mutatePresentation(() => {
              for (const waiter of entry.requests.values()) {
                if (waiter.current && !waiter.current()) continue
                const holder = waiter.create()
                if (holder) return holder
              }
              return null
            }) ?? null
        }
        entry.session = session
        if (!session) {
          complete(null)
          return
        }
        if (!identity) await session.load(file, prepared, recent, interactive)
        if (generation !== this.host.restoreGeneration) {
          session.destroy()
          complete(null)
        } else complete(session)
      } catch (error) {
        fail(error)
      } finally {
        if (this.loadingFiles.get(file.path) === entry) this.loadingFiles.delete(file.path)
      }
    })()
    return ready
  }

  // A shared writer may already be loaded. Keep each open protected until its
  // presentation settles, including reconciliation and overlapping opens.
  private readonly openingFiles = new Set<{ file: TFile }>()

  async duringOpen(file: TFile, open: () => Promise<void>) {
    const request = { file }
    this.openingFiles.add(request)
    try {
      await open()
    } finally {
      this.openingFiles.delete(request)
    }
  }

  isOpening(path: string | undefined): boolean {
    return [...this.openingFiles].some(({ file }) => file.path === path)
  }

  /** Later opens start a read of their own; those in progress settle by themselves. */
  clear(): void {
    this.loadingFiles.clear()
  }
}
