import { uiFields, uiField, uiErrorMessage, uiMessage, UiError } from '@/i18n/streamBErrors'

import { computed, ref, shallowRef, markRaw } from 'vue'
import { ChannelError } from '@abele/channel-protocol'
import { formatTimestamp } from '@/helpers/displayFormat'
import { NodePathSnapshotSchema, emptySnapshotChange } from './nodePathSnapshot'
import { nodeActionError } from './errorWords'
import { NodePathTree } from './NodePathTree'
import { NodePathHistoryModel } from './NodePathHistoryModel'
import { panelReplacementTarget } from './nodeTargetIdentity'
import type { PathGit } from './nodePathGit'
import type { RepositoryRevision } from '@abele/node-protocol'
import type {
  CopySummary,
  FolderSummary,
  NodePanelMode,
  TreeEntry,
} from '@/components/nodeWork/types'

import {
  pathTargetKey,
  type NewPull,
  type NodePathPort,
  type PathBranch,
  type PathCatalogue,
  type PathChange,
  type PathDocument,
  type PathFileStage,
  type PathInspection,
  type PathPulls,
  type PathTarget,
  type SeenChanges,
} from './NodePathPort'

export * from './NodePathPort'
export { NodePathFileModel } from './NodePathFileModel'

/** A session's state as its row in the panel shows it. */
const chatActivity = (s: PathCatalogue['sessions'][number]) => ({
  id: s.session.session_id,
  title: s.session.title,
  running: s.running,
  ...(s.activity?.waiting ? { waiting: true } : {}),
  ...(s.activity?.failed ? { failed: true } : {}),
  ...(s.activity?.since ? { since: s.activity.since } : {}),
  ...(s.session.settings?.permission_mode === 'bypassPermissions' ? { bypass: true } : {}),
})

export class NodePathModel {
  readonly folders = shallowRef<FolderSummary[]>([])
  readonly selected = ref('')
  readonly selectedChat = ref('')
  /** What the side panel shows of the selected place; kept in the snapshot. */
  readonly panelMode = ref<NodePanelMode>('files')
  readonly receivedAt = ref('')
  readonly error = ref('')
  private connectionError?: string
  readonly busy = ref(false)
  readonly online = ref(true)
  readonly capabilities = shallowRef<string[]>([])
  readonly inspections: NodePathTree['inspections']
  readonly targets = shallowRef<PathTarget[]>([])
  readonly sessions = shallowRef<PathCatalogue['sessions']>([])
  readonly current = computed(() =>
    this.targets.value.find(
      (t) =>
        t.id === this.selected.value ||
        (t.kind === 'workspace' && t.projectId === this.selected.value)
    )
  )
  readonly inspection = computed(() =>
    this.current.value ? this.inspections.value[pathTargetKey(this.current.value)] : undefined
  )
  /** The selected place's history and pull requests, read while their mode is shown. */
  readonly panelHistory = shallowRef<NodePathHistoryModel>()
  readonly panelPulls = shallowRef<PathPulls>()
  /** The branch the selected worktree is compared with, when not its default; full ref. */
  readonly panelBase = ref('')
  private comparisonBases: Record<string, string> = {}
  readonly panelBranch = shallowRef<PathBranch>()
  readonly fileRefresh: NodePathTree['fileRefresh']
  private branchGeneration = 0
  /** The git action under way in the panel, one at a time: `stage`, `commit`, `push`… */
  readonly gitBusy = ref('')
  private readonly progress: NodePathTree['progress']
  private readonly cursors: NodePathTree['cursors']
  readonly treeProgress = computed(() =>
    this.current.value ? this.progress.value[pathTargetKey(this.current.value)] : undefined
  )
  readonly treeCursors = computed(() =>
    this.current.value ? (this.cursors.value[pathTargetKey(this.current.value)] ?? {}) : {}
  )
  readonly entries = computed(() => this.inspection.value?.entries ?? [])
  readonly changes = computed(() => this.inspection.value?.changes ?? [])
  readonly currentFolder = computed(() =>
    this.folders.value.find(
      (f) => f.id === this.current.value?.projectId || (f.missing && f.id === this.selected.value)
    )
  )
  readonly currentCopy = computed(() =>
    this.currentFolder.value?.copies.find((c) => c.id === this.selected.value)
  )
  readonly unavailable = computed(
    () =>
      !!(
        this.currentFolder.value?.missing ||
        this.currentCopy.value?.missing ||
        this.error.value === 'repository_unavailable'
      )
  )
  private retained = new Map<string, { document: PathDocument; bytes: number }>()
  private retainedBytes = 0
  /** The trees, changes and revisions read of each target, and the order they are read in. */
  private readonly tree: NodePathTree
  private disposed = false
  private catalogueGeneration = 0
  private selectionGeneration = 0
  private stopWatch?: () => void
  private stopCatalog?: () => void
  private refreshPromise?: Promise<void>
  private latestRead?: Promise<void>
  private dirty = false

  constructor(
    readonly nodeId: string,
    readonly registrationId: string,
    readonly port: NodePathPort,
    private seen: SeenChanges,
    private now = () => new Date().toISOString()
  ) {
    this.tree = new NodePathTree({
      port,
      online: this.online,
      disposed: () => this.disposed,
      mark: (target, inspection) => this.mark(target, inspection),
      observed: () => {
        this.receivedAt.value = this.now()
        this.decorate()
      },
      reload: (target) => this.reloadTarget(target),
      recover: (target, read, renewWatch, retryRead) =>
        this.recoverRead(target, read, renewWatch, retryRead),
      report: (error) => this.report(error),
    })
    this.inspections = this.tree.inspections
    this.fileRefresh = this.tree.fileRefresh
    this.progress = this.tree.progress
    this.cursors = this.tree.cursors
    markRaw(this)
  }

  restoreSnapshot(raw: unknown): void {
    const parsed = NodePathSnapshotSchema.safeParse(raw)
    if (
      !parsed.success ||
      parsed.data.nodeId !== this.nodeId ||
      parsed.data.registrationId !== this.registrationId
    )
      return
    const value = parsed.data
    this.folders.value = value.folders.map((f) => ({
      ...f,
      copies: f.copies.map((c) => ({
        ...c,
        running: false,
        chats: c.chats?.map((chat) => ({ ...chat, running: false, waiting: false })),
      })),
      chats: f.chats?.map((chat) => ({ ...chat, running: false, waiting: false })),
    }))
    this.targets.value = value.targets
    this.selected.value = value.selected
    this.comparisonBases = value.comparisonBases ?? {}
    this.panelBase.value = this.comparisonBases[value.selected] ?? ''
    if (value.panelMode) this.panelMode.value = value.panelMode
    this.receivedAt.value = value.receivedAt
    const selected = this.current.value
    if (selected && value.inspection)
      this.inspections.value = { [pathTargetKey(selected)]: this.mark(selected, value.inspection) }
  }
  snapshot(): unknown {
    const cleanTree = (entries: TreeEntry[]): TreeEntry[] =>
      entries.map((entry) => ({
        ...entry,
        ...(entry.change ? { change: emptySnapshotChange(entry.change) } : {}),
        ...(entry.children ? { children: cleanTree(entry.children) } : {}),
      }))
    const inspection = this.inspection.value
    return {
      version: 1,
      nodeId: this.nodeId,
      registrationId: this.registrationId,
      receivedAt: this.receivedAt.value,
      selected: this.selected.value,
      panelMode: this.panelMode.value,
      comparisonBases: {
        ...this.comparisonBases,
        ...(this.selected.value ? { [this.selected.value]: this.panelBase.value } : {}),
      },
      folders: this.folders.value,
      targets: this.targets.value,
      ...(inspection
        ? {
            inspection: {
              entries: cleanTree(inspection.entries),
              changes: inspection.changes.map(emptySnapshotChange),
              ahead: inspection.ahead,
              behind: inspection.behind,
              base: inspection.base,
              lastCommit: inspection.lastCommit,
              note: inspection.note,
            },
          }
        : {}),
    }
  }
  target(id: string): PathTarget {
    const target = this.targets.value.find(
      (t) => t.id === id || (t.kind === 'workspace' && t.projectId === id)
    )
    if (!target) throw new UiError(uiMessage('streamBError.cbbb077a00'))
    return { ...target }
  }
  async start(): Promise<void> {
    if (this.disposed) return
    const stop = await this.port.subscribe(() => this.invalidate())
    if (this.disposed) {
      stop()
      return
    }
    this.stopCatalog = stop
    const generation = this.selectionGeneration
    await this.refresh()
    if (generation !== this.selectionGeneration) return
    const selected = this.current.value ?? this.targets.value[0]
    if (selected) await this.select(selected.id)
  }
  private invalidate(): void {
    this.dirty = true
    if (this.refreshPromise || this.disposed) return
    this.refreshPromise = (async () => {
      while (this.dirty && !this.disposed) {
        this.dirty = false
        try {
          await this.refresh()
        } catch (error) {
          this.report(error)
          break
        }
      }
    })().finally(() => {
      this.refreshPromise = undefined
    })
  }
  async refreshCurrent(): Promise<void> {
    const target = this.current.value
    const folders = this.folders.value
    // The selected root is read again without waiting on the catalogue, which may stall;
    // once the catalogue answers, a target that is gone surfaces as stale.
    const listed = this.refresh().then(() => {
      if (target && !this.hasTarget(target)) {
        if (this.currentFolder.value?.missing && this.current.value?.projectId === target.projectId)
          return
        const replacement = panelReplacementTarget(
          target,
          folders,
          this.targets.value,
          this.folders.value
        )
        if (!replacement || this.current.value?.id !== replacement.id)
          throw new ChannelError('stale_resource')
      }
    })
    await Promise.all([
      listed,
      target ? this.reloadTarget(target) : Promise.resolve(),
      this.panelMode.value === 'history' ? this.loadPanelHistory() : Promise.resolve(),
      this.panelMode.value === 'pulls' ? this.loadPanelPulls() : Promise.resolve(),
    ])
  }
  async reconnected(): Promise<void> {
    const target = this.current.value
    // A file tab may watch a copy the panel does not list.
    const known = new Map(
      [...this.targets.value, ...[...this.targetWatches.values()].map((w) => w.target)].map(
        (entry) => [pathTargetKey(entry), entry] as const
      )
    )
    for (const entry of known.values()) this.discardTarget(entry)
    this.port.invalidate?.()
    const generation = this.selectionGeneration
    try {
      await this.refresh()
    } finally {
      // Open files read again and take a new watch; theirs went with the old connection.
      if (!this.disposed) for (const key of known.keys()) this.tree.refreshFiles(key)
    }
    if (this.disposed || generation !== this.selectionGeneration) return
    if (target) {
      if (!this.hasTarget(target)) throw new ChannelError('stale_resource')
      await this.selectTarget(target)
    }
  }
  private hasTarget(target: PathTarget): boolean {
    return this.targets.value.some(
      (entry) =>
        pathTargetKey(entry) === pathTargetKey(target) &&
        entry.projectId === target.projectId &&
        entry.registrationId === target.registrationId
    )
  }
  private discardTarget(target: PathTarget): void {
    const key = pathTargetKey(target)
    this.tree.discard(target)
    this.port.invalidate?.(target)
    for (const [watchKey, watched] of this.targetWatches) {
      if ((JSON.parse(watchKey) as [string])[0] !== key) continue
      this.targetWatches.delete(watchKey)
      void watched.stop.then((stop) => stop()).catch(() => {})
    }
    if (this.selected.value === (target.kind === 'workspace' ? target.projectId : target.id)) {
      ++this.selectionGeneration
      this.stopWatch?.()
      this.stopWatch = undefined
      this.panelHistory.value?.destroy()
      this.panelHistory.value = undefined
      this.panelBranch.value = undefined
      this.panelPulls.value = undefined
    }
  }
  private readonly targetWatches = new Map<
    string,
    { target: PathTarget; users: number; stop: Promise<() => void> }
  >()
  /** File tabs and the selected folder share one lease; a tab outlives sidebar selection. */
  watchFileTarget(target: PathTarget): Promise<() => void> {
    return this.watchTarget(target)
  }
  fileWatchVersion(target: PathTarget): number {
    return this.tree.epoch(target)
  }
  private async watchTarget(target: PathTarget): Promise<() => void> {
    if (this.disposed) return () => {}
    const key = JSON.stringify([pathTargetKey(target), this.tree.epoch(target)])
    let shared = this.targetWatches.get(key)
    if (!shared) {
      shared = { target, users: 0, stop: this.startTargetWatch(target) }
      this.targetWatches.set(key, shared)
    }
    shared.users++
    let stop: () => void
    try {
      stop = await shared.stop
    } catch (error) {
      if (this.targetWatches.get(key) === shared) this.targetWatches.delete(key)
      throw error
    }
    let released = false
    return () => {
      if (released || this.targetWatches.get(key) !== shared) return
      released = true
      if (--shared.users === 0) {
        this.targetWatches.delete(key)
        stop()
      }
    }
  }
  private startTargetWatch(target: PathTarget): Promise<() => void> {
    const epoch = this.tree.epoch(target)
    const current = () => !this.disposed && epoch === this.tree.epoch(target)
    return this.port.watch(
      target,
      () => {
        if (!current()) return
        void this.reloadTarget(target).catch((e) => {
          // The tree already says it failed, with a retry, without moving its rows; a notice
          // over it would push them down on every failed background read.
          if (this.progress.value[pathTargetKey(target)]?.state === 'failed')
            console.debug('[Abele] node path: reading the files again failed', e)
          else this.report(e)
        })
      },
      (batch) => {
        if (current()) this.tree.applyBatch(target, batch)
      }
    )
  }
  private async recoverRead(
    target: PathTarget,
    read: () => Promise<void>,
    renewWatch = true,
    retryRead = read
  ): Promise<void> {
    const epoch = this.tree.epoch(target)
    try {
      return await read()
    } catch (error) {
      if (this.disposed || epoch !== this.tree.epoch(target)) return
      if (
        !(error instanceof ChannelError) ||
        !['stale_resource', 'stale_revision', 'stale_cursor'].includes(error.code)
      )
        throw error
      const selected =
        this.current.value && pathTargetKey(this.current.value) === pathTargetKey(target)
      console.debug('[Abele] node path: refreshing a stale target', target.id, error.code)
      this.discardTarget(target)
      if (error.code === 'stale_resource') {
        const folders = this.folders.value
        await this.refresh()
        if (!this.hasTarget(target)) {
          if (
            this.currentFolder.value?.missing &&
            this.current.value?.projectId === target.projectId
          )
            return
          const replacement =
            selected &&
            panelReplacementTarget(target, folders, this.targets.value, this.folders.value)
          if (replacement && this.current.value?.id === replacement.id) return
          this.report(error)
          throw error
        }
      }
      // Only a read is retried. Session bindings are never substituted.
      try {
        if (
          renewWatch &&
          selected &&
          this.current.value &&
          pathTargetKey(this.current.value) === pathTargetKey(target)
        ) {
          const generation = this.selectionGeneration
          const stop = await this.watchTarget(target)
          if (this.disposed || generation !== this.selectionGeneration) stop()
          else this.stopWatch = stop
        }
        return await retryRead()
      } catch (retryError) {
        this.discardTarget(target)
        this.report(retryError)
        throw retryError
      }
    }
  }
  /** The selected worktree's commits for the panel, the first page read again. */
  async loadPanelHistory(): Promise<void> {
    const target = this.current.value
    if (!target || target.kind !== 'worktree' || !this.online.value) return
    let history = this.panelHistory.value
    if (!history || pathTargetKey(history.target) !== pathTargetKey(target)) {
      history?.destroy()
      history = new NodePathHistoryModel(this.port, target)
      this.panelHistory.value = history
    }
    await history.load()
  }
  /** The selected worktree's branch against its base (or the chosen one), and what it committed. */
  async loadPanelBranch(): Promise<void> {
    const target = this.current.value
    if (!target || target.kind !== 'worktree' || !this.port.branch || !this.online.value) return
    const generation = ++this.branchGeneration
    const branch = await this.port.branch(target, this.panelBase.value || undefined)
    if (!this.disposed && generation === this.branchGeneration) this.panelBranch.value = branch
  }
  /**
   * One git write on the selected worktree, against the revision the panel shows, then the
   * worktree and its branch read again. A second action waits for the first to finish.
   */
  private async gitAct<T>(
    id: string,
    run: (git: PathGit, target: PathTarget, seen: RepositoryRevision) => Promise<T>
  ): Promise<T> {
    const git = this.port.git,
      target = this.current.value,
      seen = this.inspection.value?.revision
    if (!git || !target || target.kind !== 'worktree')
      throw new UiError(uiMessage('streamBError.d15771e911'))
    if (!seen) throw new UiError(uiMessage('streamBError.54a4d809c8'))
    if (this.gitBusy.value) throw new UiError(uiMessage('streamBError.607e975b14'))
    this.gitBusy.value = id
    try {
      const result = await run(git, target, seen)
      uiField(this.error, 'value', uiErrorMessage(''))
      return result
    } catch (error) {
      throw id === 'stage' ? nodeActionError(error, 'Stage') : error
    } finally {
      this.gitBusy.value = ''
      this.tree.invalidateRevision(target)
      await this.reloadTarget(target, false).catch((error) => this.report(error))
      void this.loadPanelBranch().catch((error) => this.report(error))
    }
  }
  stage(paths: string[] | 'all'): Promise<void> {
    return this.gitAct('stage', (git, target, seen) => git.stage(target, seen, paths))
  }
  unstage(paths: string[] | 'all'): Promise<void> {
    return this.gitAct('unstage', (git, target, seen) => git.unstage(target, seen, paths))
  }
  /** Only after the person confirmed it. */
  discard(paths: string[]): Promise<void> {
    return this.gitAct('discard', (git, target, seen) => git.discard(target, seen, paths))
  }
  commit(message: string): Promise<{ commit: string; author: string }> {
    return this.gitAct('commit', (git, target, seen) => git.commit(target, seen, message))
  }
  /** `lease`: the remote branch as the person saw it, to replace it after a rebase. */
  push(lease?: string): Promise<void> {
    return this.gitAct('push', (git, target, seen) => git.push(target, seen, lease))
  }
  fetch(): Promise<void> {
    return this.gitAct('fetch', (git, target) => git.fetch(target))
  }
  /** A branch at the commit the worktree is on, switched to. */
  createBranch(name: string): Promise<void> {
    return this.gitAct('create-branch', (git, target, seen) => {
      const at = seen.kind === 'commit' ? seen.commit : seen.head
      if (!at) throw new UiError(uiMessage('streamBError.97797a06f1'))
      return git.createBranch(target, name, at, seen)
    })
  }
  /** The remote branch as last fetched, to replace it only if it is still that. */
  async upstreamLease(): Promise<{ commit: string; ahead: number; behind: number } | undefined> {
    const target = this.current.value
    const upstream = target && (await this.port.git?.info(target))?.upstream
    return upstream?.commit
      ? { commit: upstream.commit, ahead: upstream.ahead ?? 0, behind: upstream.behind ?? 0 }
      : undefined
  }
  /** Rebases onto the branch's base; the files left in conflict, if it stopped on them. */
  update(): Promise<{ conflicts: string[] }> {
    const base = this.panelBranch.value?.state.baseRef
    return this.gitAct('update', (git, target, seen) => git.update(target, seen, base))
  }
  continueStopped(operation: 'rebase' | 'merge'): Promise<{ conflicts: string[] }> {
    return this.gitAct('continue', (git, target) => git.continue(target, operation))
  }
  abortStopped(operation: 'rebase' | 'merge'): Promise<void> {
    return this.gitAct('abort', (git, target) => git.abort(target, operation))
  }
  async createPull(pull: NewPull): Promise<{ number: number; url?: string }> {
    const target = this.current.value
    if (!target || !this.port.createPull) throw new UiError(uiMessage('streamBError.890a0701f9'))
    const made = await this.port.createPull(target, pull)
    void this.loadPanelBranch().catch((error) => this.report(error))
    return made
  }
  async loadPanelPulls(): Promise<void> {
    const target = this.current.value
    if (!target || target.kind !== 'worktree') return
    if (!this.port.pulls) {
      this.panelPulls.value = { remote: null, connected: false, pulls: [] }
      return
    }
    const key = pathTargetKey(target)
    const pulls = await this.port.pulls(target)
    if (!this.disposed && this.current.value && pathTargetKey(this.current.value) === key)
      this.panelPulls.value = pulls
  }
  async refresh(): Promise<void> {
    const generation = ++this.catalogueGeneration
    const read = this.refreshCatalogue(generation)
    this.latestRead = read
    try {
      await read
    } catch (error) {
      if (generation === this.catalogueGeneration) throw error
    }
    while (!this.disposed && generation !== this.catalogueGeneration) {
      const latest = this.latestRead
      await latest
      if (latest === this.latestRead) return
    }
  }
  private async refreshCatalogue(generation: number): Promise<void> {
    this.busy.value = true
    try {
      const catalogue = await this.port.catalogue((capabilities) => {
        if (!this.disposed && generation === this.catalogueGeneration)
          this.capabilities.value = [...capabilities]
      })
      if (this.disposed || generation !== this.catalogueGeneration) return
      const previous = this.targets.value
      const selected = this.current.value
      const previousFolders = this.folders.value
      this.targets.value = catalogue.targets.map((t) => ({ ...t }))
      const removed = previous.filter((target) => !this.hasTarget(target))
      const missingSelected =
        selected &&
        catalogue.folders.some(
          (folder) =>
            folder.id === selected.projectId &&
            !folder.missing &&
            folder.copies.some((copy) => copy.id === selected.id && copy.missing)
        )
      const removedSelected =
        missingSelected ||
        removed.some(
          (target) =>
            target.id === this.selected.value ||
            (target.kind === 'workspace' && target.projectId === this.selected.value)
        )
      const replacement =
        removedSelected && selected
          ? catalogue.folders.some((f) => f.id === selected.projectId && f.missing)
            ? this.targets.value.find((t) => t.projectId === selected.projectId)
            : panelReplacementTarget(
                selected,
                previousFolders,
                this.targets.value,
                catalogue.folders
              )
          : undefined
      for (const target of removed) this.discardTarget(target)
      if (missingSelected && selected) this.discardTarget(selected)
      // Retire the old selection before opening any independently matched replacement.
      if (removedSelected)
        this.selected.value = catalogue.folders.some(
          (f) => f.id === selected?.projectId && f.missing
        )
          ? selected.projectId
          : ''
      this.sessions.value = catalogue.sessions
      this.capabilities.value = catalogue.capabilities
      this.folders.value = catalogue.folders
      this.decorate()
      if (this.disposed || generation !== this.catalogueGeneration) return
      this.receivedAt.value = this.now()
      uiField(this.error, 'value', uiErrorMessage(''))
      if (replacement) {
        console.debug('[Abele] node path: recovering panel selection', selected?.id, replacement.id)
        await this.selectTargetOnce(replacement)
      } else if (this.currentFolder.value?.missing || this.currentCopy.value?.missing) {
        if (this.current.value) this.discardTarget(this.current.value)
        this.report(
          new ChannelError(
            this.currentFolder.value?.identityChanged
              ? 'folder_identity_changed'
              : 'repository_unavailable'
          )
        )
      } else if (removedSelected) this.report(new ChannelError('stale_resource'))
    } catch (error) {
      if (generation === this.catalogueGeneration) this.report(error)
      throw error
    } finally {
      if (generation === this.catalogueGeneration) this.busy.value = false
    }
  }
  async select(id: string): Promise<void> {
    if (this.folders.value.some((folder) => folder.id === id && folder.missing)) {
      ++this.selectionGeneration
      ++this.branchGeneration
      this.panelBranch.value = undefined
      this.stopWatch?.()
      this.stopWatch = undefined
      this.selected.value = id
      this.report(
        new ChannelError(
          this.currentFolder.value?.identityChanged
            ? 'folder_identity_changed'
            : 'repository_unavailable'
        )
      )
      return
    }
    return this.selectTarget(this.target(id))
  }
  async selectTarget(target: PathTarget, copy?: CopySummary): Promise<void> {
    return this.recoverRead(target, () => this.selectTargetOnce(target, copy), false)
  }
  private async selectTargetOnce(target: PathTarget, copy?: CopySummary): Promise<void> {
    if (target.nodeId !== this.nodeId || target.registrationId !== this.registrationId)
      throw new UiError(uiMessage('streamBError.8a0e599716'))
    if (!this.targets.value.some((entry) => pathTargetKey(entry) === pathTargetKey(target)))
      this.targets.value = [...this.targets.value, { ...target }]
    if (copy)
      this.folders.value = this.folders.value.map((folder) =>
        folder.id === target.projectId
          ? { ...folder, copies: [...folder.copies.filter((entry) => entry.id !== copy.id), copy] }
          : folder
      )
    const generation = ++this.selectionGeneration
    const next = target.kind === 'workspace' ? target.projectId : target.id
    if (next !== this.selected.value) {
      // Another place: its own base and branch, not the last one's.
      if (this.selected.value) this.comparisonBases[this.selected.value] = this.panelBase.value
      this.panelBase.value = this.comparisonBases[next] ?? ''
      this.panelBranch.value = undefined
      ++this.branchGeneration
    }
    this.selected.value = next
    if (this.currentFolder.value?.missing || this.currentCopy.value?.missing) {
      this.discardTarget(target)
      this.report(
        new ChannelError(
          this.currentFolder.value?.identityChanged
            ? 'folder_identity_changed'
            : 'repository_unavailable'
        )
      )
      return
    }
    const previousWatch = this.stopWatch
    this.stopWatch = undefined
    if (!this.online.value) {
      previousWatch?.()
      if (!this.inspections.value[pathTargetKey(target)])
        throw new UiError(uiMessage('streamBError.e1b43e1573'))
      this.openMode(target)
      return
    }
    // The watch comes first and the files are read after it, once: a read before it could miss
    // what changed until the stream started, and reading again would race whatever comes next.
    let stop: (() => void) | undefined, watchError: unknown
    try {
      stop = await this.watchTarget(target)
    } catch (error) {
      watchError = error
    }
    // Acquire the shared lease first: selecting the same target must never drop its
    // last user and close the node's filesystem watcher between renders.
    previousWatch?.()
    if (this.disposed || generation !== this.selectionGeneration) {
      stop?.()
      return
    }
    this.stopWatch = stop
    await (this.tree.pending(target) ?? this.tree.reloadTargetOnce(target))
    if (this.disposed || generation !== this.selectionGeneration) return
    this.openMode(target)
    if (watchError) throw watchError
    uiField(this.error, 'value', uiErrorMessage(''))
  }
  /**
   * A place opens on its files, or on its changes when it has some. History and pull requests
   * are kept when the person moves to another place; a folder without git has files only.
   */
  private openMode(target: PathTarget): void {
    if (target.kind !== 'worktree') this.panelMode.value = 'files'
    else if (this.panelMode.value === 'files' || this.panelMode.value === 'changes')
      this.panelMode.value = this.changes.value.length ? 'changes' : 'files'
  }
  async reloadTarget(target: PathTarget, files = true): Promise<void> {
    if (
      this.folders.value.find((f) => f.id === target.projectId)?.missing ||
      this.copy(target)?.missing
    ) {
      this.report(new ChannelError('repository_unavailable'))
      return
    }
    await this.recoverRead(target, () => this.tree.reloadTargetOnce(target, files))
    if (this.current.value && pathTargetKey(this.current.value) === pathTargetKey(target))
      uiField(this.error, 'value', uiErrorMessage(''))
    const key = pathTargetKey(target)
    this.tree.refreshFiles(key)
  }
  /** Whole-target refreshes plus streamed edits of this file or one of its parent folders. */
  fileVersion(
    target: PathTarget,
    path: string,
    versions: Readonly<Record<string, number>> = this.fileRefresh.value
  ): number {
    const key = pathTargetKey(target)
    let version = versions[key] ?? 0,
      prefix = ''
    for (const part of path.split('/').filter(Boolean)) {
      prefix = prefix ? `${prefix}/${part}` : part
      version += versions[JSON.stringify([key, prefix])] ?? 0
    }
    return version
  }
  loadFolder(path: string): Promise<void> {
    return this.loadDirectory(path, false)
  }
  loadMore(path = ''): Promise<void> {
    return this.loadDirectory(path, true)
  }
  private loadDirectory(path: string, more: boolean): Promise<void> {
    const target = this.current.value
    return target ? this.tree.loadDirectory(target, path, more) : Promise.resolve()
  }
  private mark(target: PathTarget, inspection: PathInspection): PathInspection {
    const changes = inspection.changes.map((c) => ({
      ...c,
      unseen: !!c.changeId && this.seen.get(this.seenKey(target, c.path)) !== c.changeId,
    }))
    const byPath = new Map<string, PathChange>()
    for (const change of changes) if (!byPath.has(change.path)) byPath.set(change.path, change)
    const walk = (entries: TreeEntry[]): TreeEntry[] =>
      entries.map((e) => ({
        ...e,
        change: byPath.get(e.path),
        ...(e.children ? { children: walk(e.children) } : {}),
      }))
    return { ...inspection, changes, entries: walk(inspection.entries) }
  }
  private seenKey(target: PathTarget, path: string) {
    return JSON.stringify([target.nodeId, target.kind, target.id, path])
  }
  hasRetained(target: PathTarget, path: string, stage?: PathFileStage): boolean {
    return this.retained.has(JSON.stringify([pathTargetKey(target), path, stage, undefined]))
  }
  async openFile(
    target: PathTarget,
    path: string,
    stage?: PathFileStage,
    revision?: RepositoryRevision,
    publish: (document: PathDocument) => boolean = () => true,
    fresh = false
  ): Promise<PathDocument> {
    target = Object.freeze({ ...target })
    const cacheKey = JSON.stringify([pathTargetKey(target), path, stage, revision])
    if (!this.online.value) {
      const retained = this.retained.get(cacheKey)
      if (!retained) throw new UiError(uiMessage('streamBError.d6473017d0'))
      return uiFields(
        {
          ...retained.document,
          note: 'Offline · retained version. Reconnect to capture current bytes.',
        },
        { note: uiMessage('streamBError.cf3ad06448') },
        retained.document
      )
    }
    const key = pathTargetKey(target)
    let known = revision || fresh ? undefined : this.tree.knownRead(target)
    let epoch = this.tree.revisionEpoch(target)
    let file: PathDocument
    try {
      file = await this.port.file({ ...target }, path, stage, revision, known)
    } catch (error) {
      if (!known || !(error instanceof ChannelError) || error.code !== 'stale_revision') throw error
      // An error from A must not delete B if a refresh won the race while A was in flight.
      if (epoch === this.tree.revisionEpoch(target)) this.tree.invalidateRevision(target)
      known = this.tree.knownRead(target)
      epoch = this.tree.revisionEpoch(target)
      file = await this.port.file({ ...target }, path, stage, revision, known)
    }
    if (this.disposed) return file
    if (
      pathTargetKey(file.target) !== key ||
      file.target.projectId !== target.projectId ||
      file.target.registrationId !== target.registrationId
    )
      throw new UiError(uiMessage('streamBError.4566a5a6f4'))
    if (!publish(file)) return file
    // An accepted display still owns its retained bytes even if target metadata advanced.
    // Only promotion into the shared working-revision cache is fenced by that epoch.
    if (
      !revision &&
      file.revision?.kind === 'working' &&
      epoch === this.tree.revisionEpoch(target)
    ) {
      const changes =
        known && JSON.stringify(known.revision) === JSON.stringify(file.revision)
          ? known.changes
          : undefined
      this.tree.rememberRevision(target, {
        revision: file.revision,
        ...(changes ? { changes } : {}),
      })
    }
    const bytes =
      (file.image?.bytes.byteLength ?? 0) +
      new TextEncoder().encode(file.text + (file.change?.before ?? '') + (file.change?.after ?? ''))
        .length
    const previous = this.retained.get(cacheKey)
    if (previous) {
      this.retainedBytes -= previous.bytes
      this.retained.delete(cacheKey)
    }
    if (bytes <= 4 * 1024 * 1024) {
      this.retained.set(cacheKey, { document: file, bytes })
      this.retainedBytes += bytes
    }
    while (this.retainedBytes > 4 * 1024 * 1024) {
      const key = this.retained.keys().next().value!
      this.retainedBytes -= this.retained.get(key)!.bytes
      this.retained.delete(key)
    }
    // Frozen commits are not evidence that the current working change has been reviewed.
    if (!revision && file.change?.changeId) {
      this.seen.set(this.seenKey(target, path), file.change.changeId)
      const key = pathTargetKey(target),
        inspection = this.inspections.value[key]
      if (inspection)
        this.inspections.value = { ...this.inspections.value, [key]: this.mark(target, inspection) }
      this.decorate()
    }
    return file
  }
  private decorate(): void {
    this.folders.value = this.folders.value.map((folder) => ({
      ...folder,
      chats: !folder.git
        ? this.sessions.value
            .filter((s) => s.target?.projectId === folder.id && s.target.kind === 'workspace')
            .map((s) => ({
              ...chatActivity(s),
              when: formatTimestamp(s.session.created_at).label,
            }))
        : undefined,
      copies: folder.copies.map((copy) => {
        const target = this.targets.value.find((t) => t.id === copy.id)
        const inspection = target && this.inspections.value[pathTargetKey(target)]
        const chats = this.sessions.value
          .filter((s) => s.target?.id === copy.id && s.target?.kind === target?.kind)
          .map((s) => ({
            ...chatActivity(s),
            when: formatTimestamp(s.session.created_at).label,
          }))
        return {
          ...copy,
          chats,
          running: chats.some((c) => c.running),
          ...(inspection
            ? {
                changed: new Set(inspection.changes.map((c) => c.path)).size,
                unseen: inspection.changes.filter((c) => c.unseen).length,
                ahead: inspection.ahead,
                behind: inspection.behind,
                lastCommit: inspection.lastCommit,
              }
            : {}),
        }
      }),
    }))
  }
  copy(target: PathTarget): CopySummary | undefined {
    return this.folders.value
      .find((f) => f.id === target.projectId)
      ?.copies.find((c) => c.id === target.id)
  }
  /** A healthy peer reply retires only the transient connection banner. */
  connectionRecovered(): void {
    if (this.connectionError !== undefined && this.error.value === this.connectionError)
      uiField(this.error, 'value', uiErrorMessage(''))
    this.connectionError = undefined
  }
  report(error: unknown): void {
    uiField(
      this.error,
      'value',
      error instanceof Error ? uiErrorMessage(error) : uiMessage('streamBError.6097572d7b')
    )
    this.connectionError =
      error instanceof ChannelError && ['outcome_unknown', 'disconnected'].includes(error.code)
        ? this.error.value
        : undefined
  }
  destroy(): void {
    this.disposed = true
    ++this.selectionGeneration
    ++this.catalogueGeneration
    this.stopWatch?.()
    this.stopCatalog?.()
    this.stopWatch = this.stopCatalog = undefined
    for (const watched of this.targetWatches.values())
      void watched.stop.then((stop) => stop()).catch(() => {})
    this.targetWatches.clear()
    this.panelHistory.value?.destroy()
    this.retained.clear()
    this.retainedBytes = 0
  }
}
