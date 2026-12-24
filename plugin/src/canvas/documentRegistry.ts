/** Host registry: TFile identity survives rename; cameras and selection remain leaf-local. */
import { TFile, TFolder, type App, type EventRef, type Plugin } from 'obsidian'
import { nanoid } from 'nanoid'
import { CanvasSession, type GraphTransform } from './core/session'
import type { GraphSnapshot } from './core/service'
import { nodeReferencesPath, type CanvasReferenceRename } from './core/references'
import type { CanvasGraph } from './core/model'

export type CanvasRecoveryAction = 'retry' | 'reapply' | 'discard'
export type CanvasWriteTool = 'canvas_edit' | 'canvas_layout' | 'canvas_steps'
export interface CanvasProposalOwner {
  actor: string
  tool: CanvasWriteTool
}
export interface CanvasRecovery {
  proposal: string
  tool: CanvasWriteTool
  actions: CanvasRecoveryAction[]
}
interface FailedProposal {
  id: string
  generation: number
  owner: CanvasProposalOwner
  transform: GraphTransform
}
// The namespace also separates module reloads; the counter never reuses a live-module epoch.
const incarnationNamespace = nanoid()
let nextIncarnation = 0
/** How long a rename waits for the host to rewrite the canvas; it may never do so. */
const REFERENCE_REWRITE_WAIT = 10_000

export interface CanvasDocumentState {
  generation: number
  dirty: boolean
  busy: boolean
  conflict: boolean
  writer: boolean
  native: boolean
  error: string | null
  recovery?: CanvasRecovery
}
const within = (path: string, folder: string): boolean =>
  path === folder || path.startsWith(`${folder}/`)
type Loader = () => Promise<GraphSnapshot>
type Listener = (document: CanvasDocument) => void
export interface CanvasDocumentLease {
  document: CanvasDocument
  release(): void
}
export class CanvasDocument {
  readonly session: CanvasSession
  readonly incarnation = `${incarnationNamespace}-${++nextIncarnation}`
  private failedProposal: FailedProposal | null = null
  private nextProposal = 0
  private humanDraftPath: string | null = null
  private referenceRenames: CanvasReferenceRename[] = []
  private referenceRewriteSafe = true
  /** Renames no longer waited for: the host may still rewrite their links, however late. */
  private expiredRenames: CanvasReferenceRename[] = []
  get referencesPending(): boolean {
    return this.referenceRenames.length > 0
  }
  renameReference(before: string, after: string): void {
    if (
      !this.session.referencesPath(before, false, this.file.path, after) &&
      !this.referencesPending &&
      // The canvas still holds the path from before an earlier move; this one moves it on.
      !this.expiredRenames.some(
        (earlier) => within(earlier.after, before) || within(before, earlier.after)
      )
    )
      return
    this.referenceRewriteSafe &&= !this.session.referencesPath(before, true, this.file.path, after)
    this.referenceRenames.push({ before, after })
    this.session.invalidateReferences()
    // The retained graph is safe to reconcile; an arbitrary captured planner is not.
    this.failedProposal = null
    this.notify()
  }
  /** The host left the links as they are (none needed it, or it was declined): editing goes on. */
  keepReferences(): void {
    if (!this.referencesPending) return
    if (this.referenceRewriteSafe) this.expiredRenames.push(...this.referenceRenames)
    this.referenceRenames = []
    this.referenceRewriteSafe = true
    // The file has just been read, so an earlier failure to read it is over.
    this.error = null
    this.notify()
  }
  get draftPath(): string | null {
    return this.session.dirty ? this.humanDraftPath : null
  }
  readonly owners = new Map<object, Listener>()
  /** Writes local human work now; set by the editor that batches it. */
  writes: { flush(): Promise<boolean> } | null = null
  writer = false
  operations = 0
  error: string | null = null
  constructor(
    readonly file: TFile,
    snapshot: GraphSnapshot,
    readonly load: Loader,
    private readonly native: () => boolean,
    private readonly prune: () => void
  ) {
    this.session = new CanvasSession(snapshot)
  }
  get state(): CanvasDocumentState {
    const recovery = this.recovery
    return {
      generation: this.session.generation,
      dirty: this.session.dirty,
      busy: this.session.busy,
      conflict:
        this.referencesPending ||
        this.session.conflict ||
        (this.native() && (this.writer || this.session.dirty)),
      writer: this.writer,
      native: this.native(),
      error: this.error,
      ...(recovery ? { recovery } : {}),
    }
  }
  get recovery(): CanvasRecovery | null {
    const proposal = this.failedProposal
    if (
      !proposal ||
      proposal.generation !== this.session.generation ||
      !this.session.dirty ||
      this.session.busy
    )
      return null
    return {
      proposal: proposal.id,
      tool: proposal.owner.tool,
      actions: this.native()
        ? ['discard']
        : this.session.conflict
          ? ['reapply', 'discard']
          : ['retry', 'reapply', 'discard'],
    }
  }
  requireRecovery(id: string, owner?: CanvasProposalOwner): FailedProposal {
    if (!this.recovery || this.recovery.proposal !== id)
      throw new Error('No matching failed agent proposal; human work was not changed')
    const proposal = this.failedProposal
    if (owner && proposal.owner.actor !== owner.actor)
      throw new Error('This failed proposal belongs to another owner')
    if (owner && proposal.owner.tool !== owner.tool)
      throw new Error(
        'This failed proposal belongs to another tool; use its original write permission'
      )
    return proposal
  }
  ownsRecovery(proposal: FailedProposal): boolean {
    // Starting or changing a human draft increments generation; publication itself does not.
    return (
      this.failedProposal === proposal &&
      proposal.generation === this.session.generation &&
      this.session.dirty
    )
  }
  recordFailedProposal(owner: CanvasProposalOwner, transform: GraphTransform): void {
    const draft = this.session.draft
    if (!draft || draft.active || this.session.busy) return
    this.failedProposal = {
      id: `${this.incarnation}:proposal-${++this.nextProposal}`,
      generation: this.session.generation,
      owner,
      transform,
    }
  }
  clearRecovery(): void {
    this.failedProposal = null
    if (!this.session.dirty) this.humanDraftPath = null
  }
  reapplyProposal(id: string): void {
    const proposal = this.requireRecovery(id)
    this.session.reapplyDraft(proposal.transform)
    proposal.generation = this.session.generation
    this.notify()
  }
  acquireWriter(): void {
    if (this.session.busy)
      throw new Error('Canvas session is busy; retry writer acquisition after publication settles')
    if (this.native())
      throw new Error(
        'Native Canvas is active; settle its pending work before acquiring the Abele writer'
      )
    this.writer = true
    this.notify()
  }
  releaseWriter(retainPending = false): void {
    if ((!retainPending && this.session.dirty) || this.session.busy)
      throw new Error(
        'Pending canvas draft must be published or explicitly discarded before releasing the writer'
      )
    this.writer = false
    this.notify()
  }
  beginDraft(): void {
    if (this.referencesPending)
      throw new Error('Canvas references changed on rename; wait for the native rewrite')
    if (this.native())
      throw new Error(
        'Native Canvas is active; settle its pending work before acquiring the Abele writer'
      )
    this.session.beginDraft()
    this.humanDraftPath ??= this.file.path
    this.clearRecovery()
    this.writer = true
    this.notify()
  }
  updateDraft(transform: GraphTransform): void {
    this.session.updateDraft(transform)
    this.clearRecovery()
    this.notify()
  }
  finishDraft(): void {
    this.session.finishDraft()
    this.clearRecovery()
    this.notify()
  }
  /** Drops only the active draft's change, keeping earlier unwritten steps. */
  cancelDraft(): void {
    this.session.cancelDraft()
    this.notify()
  }
  undoLocal(): void {
    this.session.undoLocal()
    this.humanDraftPath ??= this.file.path
    this.clearRecovery()
    this.notify()
  }
  redoLocal(): void {
    this.session.redoLocal()
    this.humanDraftPath ??= this.file.path
    this.clearRecovery()
    this.notify()
  }
  discardDraft(): void {
    this.session.discardDraft()
    this.humanDraftPath = null
    this.clearRecovery()
    this.notify()
  }
  reapplyDraft(transform: GraphTransform): void {
    this.session.reapplyDraft(transform)
    this.clearRecovery()
    this.notify()
  }
  observe(snapshot: GraphSnapshot): void {
    if (this.referencesPending) {
      const unchanged = snapshot.revision === this.session.committed.revision
      if (
        this.referenceRewriteSafe &&
        this.session.reconcileReferences(snapshot, this.referenceRenames)
      ) {
        // A path from before an earlier move does not name this one's, so the file agrees with
        // it before the host has written anything.
        if (this.session.movesOn(this.expiredRenames, this.referenceRenames)) {
          if (unchanged) return
          this.expiredRenames.push(...this.referenceRenames)
        }
        this.referenceRenames = []
        this.referenceRewriteSafe = true
        this.error = null
        this.notify()
        return
      }
      // The host has not rewritten source yet. Do not unblock a write of the old paths.
      if (unchanged) return
      if (this.reconcileLate(snapshot)) return
      this.referenceRenames = []
      this.referenceRewriteSafe = true
    } else if (
      snapshot.revision !== this.session.committed.revision &&
      this.reconcileLate(snapshot)
    )
      return
    const owned = this.recovery ? this.failedProposal : null
    this.session.externalChanged(snapshot)
    if (owned) owned.generation = this.session.generation
    else this.clearRecovery()
    this.error = null
    this.notify()
  }
  /** A rewrite that came after its wait ended changes only paths, so newer work is kept on it. */
  private reconcileLate(snapshot: GraphSnapshot): boolean {
    if (!this.expiredRenames.length) return false
    const owned = this.recovery ? this.failedProposal : null
    if (
      this.referencesPending &&
      this.referenceRewriteSafe &&
      this.session.reconcileReferences(snapshot, [...this.expiredRenames, ...this.referenceRenames])
    )
      this.referenceRenames = []
    // The links of a newer rename may still be on their way: that one goes on being waited for.
    else if (!this.session.reconcileReferences(snapshot, this.expiredRenames)) return false
    this.expiredRenames = []
    if (owned) owned.generation = this.session.generation
    else this.clearRecovery()
    this.error = null
    this.notify()
    return true
  }
  notify(): void {
    for (const listener of this.owners.values()) {
      try {
        listener(this)
      } catch (error) {
        console.warn('Canvas observer failed', error)
      }
    }
    this.prune()
  }
}

const registries = new WeakMap<App, CanvasDocumentRegistry>()
export function canvasDocuments(app: App): CanvasDocumentRegistry {
  let registry = registries.get(app)
  if (!registry) {
    registry = new CanvasDocumentRegistry(app)
    registries.set(app, registry)
  }
  return registry
}
export class CanvasDocumentRegistry {
  private readonly documents = new Map<TFile, CanvasDocument>()
  private readonly queues = new Map<TFile | string, Promise<unknown>>()
  private readonly opening = new Map<TFile, number>()
  private vaultRefs: EventRef[] = []
  private workspaceRef: EventRef | null = null
  private closed = false
  renameGeneration = 0
  private readonly renamedPaths = new Map<string, number>()
  /** Only moves that can affect this graph invalidate its closed-file revision. */
  referenceGeneration(graph: CanvasGraph, source: string): number {
    let generation = 0
    for (const [path, epoch] of this.renamedPaths) {
      if (graph.nodes.some((node) => nodeReferencesPath(node, path, source)))
        generation = Math.max(generation, epoch)
    }
    return generation
  }
  constructor(private readonly app: App) {}
  registerLifecycle(plugin: Pick<Plugin, 'register'>): void {
    plugin.register(() => {
      // Unload must detach observers even when pending work prevents ordinary disposal.
      this.closed = true
      for (const timer of this.rewriteTimers.values()) window.clearTimeout(timer)
      this.rewriteTimers.clear()
      this.stopListening()
      if (registries.get(this.app) === this) registries.delete(this.app)
    })
  }
  find(file: TFile): CanvasDocument | undefined {
    return this.documents.get(file)
  }
  retain(file: TFile): () => void {
    const document = this.documents.get(file)
    if (document) document.operations++
    return () => {
      if (document) {
        document.operations--
        this.prune(file)
      }
    }
  }
  async serial<T>(identity: TFile | string, action: () => Promise<T>): Promise<T> {
    this.listen() // Closed-canvas agent transactions also need the rename boundary.
    const previous = this.queues.get(identity) ?? Promise.resolve()
    const current = previous.catch(() => {}).then(action)
    this.queues.set(identity, current)
    try {
      return await current
    } finally {
      if (this.queues.get(identity) === current) this.queues.delete(identity)
      this.stopIfIdle()
    }
  }
  async flush(file: TFile): Promise<void> {
    while (this.queues.has(file)) await this.queues.get(file)?.catch(() => {})
  }
  async open(
    file: TFile,
    owner: object,
    load: Loader,
    listener: Listener = () => {}
  ): Promise<CanvasDocumentLease> {
    this.opening.set(file, (this.opening.get(file) ?? 0) + 1)
    this.listen()
    try {
      return await this.serial(file, async () => {
        let document = this.documents.get(file)
        if (!document) {
          document = new CanvasDocument(
            file,
            await load(),
            load,
            () =>
              (this.app.workspace?.getLeavesOfType('canvas') ?? []).some(
                (leaf) => (leaf.view as { file?: TFile }).file === file
              ),
            () => this.prune(file)
          )
          this.documents.set(file, document)
        }
        const subscribed: Listener = (current) => listener(current)
        document.owners.set(owner, subscribed)
        document.notify()
        let released = false
        return {
          document,
          release: () => {
            if (released) return
            released = true
            if (document.owners.get(owner) === subscribed) document.owners.delete(owner)
            this.prune(file)
          },
        }
      })
    } finally {
      const remaining = this.opening.get(file) - 1
      if (remaining) this.opening.set(file, remaining)
      else this.opening.delete(file)
      this.stopIfIdle()
    }
  }
  async reload(file: TFile, keepReferences?: () => boolean): Promise<void> {
    await this.serial(file, async () => {
      const document = this.documents.get(file)
      if (!document) return
      const waited = document.referencesPending
      try {
        document.observe(await document.load())
        if (keepReferences?.()) document.keepReferences()
      } catch (error) {
        document.error = String(error)
        document.notify()
      }
      // Nothing was written during the wait, and no later change may come to write it.
      if (waited && !document.referencesPending && !document.session.conflict)
        void document.writes?.flush()
    })
  }
  private readonly rewriteTimers = new Map<TFile, number>()
  /** A rewrite that has not come by then is not coming; each further rename starts the wait anew. */
  private awaitRewrite(document: CanvasDocument): void {
    const file = document.file
    window.clearTimeout(this.rewriteTimers.get(file))
    const timer = window.setTimeout(() => {
      void this.reload(file, () => this.rewriteTimers.get(file) === timer).finally(() => {
        if (this.rewriteTimers.get(file) !== timer) return
        this.rewriteTimers.delete(file)
        // The file could not be read: the wait would otherwise never end by itself.
        if (document.referencesPending && this.documents.get(file) === document)
          this.awaitRewrite(document)
      })
    }, REFERENCE_REWRITE_WAIT)
    this.rewriteTimers.set(file, timer)
  }
  private listen(): void {
    if (this.closed || this.vaultRefs.length) return
    const observe = (file: unknown) => {
      if (file instanceof TFile && (this.documents.has(file) || this.opening.has(file)))
        void this.reload(file)
    }
    this.vaultRefs = [
      this.app.vault.on('modify', observe),
      this.app.vault.on('rename', (file, oldPath) => {
        this.renameGeneration++
        this.renamedPaths.set(oldPath, this.renameGeneration)
        if (file instanceof TFile || file instanceof TFolder) {
          for (const document of this.documents.values()) {
            document.renameReference(oldPath, file.path)
            if (document.referencesPending) this.awaitRewrite(document)
            void this.reload(document.file)
          }
        }
        observe(file)
      }),
      this.app.vault.on('delete', observe),
    ]
    this.workspaceRef =
      this.app.workspace?.on?.('layout-change', () => {
        for (const document of this.documents.values()) document.notify()
      }) ?? null
  }
  private prune(file: TFile): void {
    const document = this.documents.get(file)
    if (
      !document ||
      document.owners.size ||
      document.operations ||
      document.session.dirty ||
      document.session.busy
    )
      return
    this.documents.delete(file)
    this.stopIfIdle()
  }
  private stopIfIdle(): void {
    if (this.documents.size || this.opening.size || this.queues.size) return
    this.stopListening()
  }
  private stopListening(): void {
    for (const ref of this.vaultRefs) this.app.vault.offref(ref)
    this.vaultRefs = []
    if (this.workspaceRef) this.app.workspace.offref(this.workspaceRef)
    this.workspaceRef = null
  }
  dispose(): void {
    if (
      [...this.documents.values()].some(
        (document) => document.operations || document.session.dirty || document.session.busy
      )
    )
      throw new Error('Pending canvas drafts must be recovered before registry disposal')
    this.documents.clear()
    this.stopIfIdle()
  }
}
