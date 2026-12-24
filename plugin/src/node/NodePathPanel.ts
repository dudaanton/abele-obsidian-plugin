import { uiErrorMessage, uiField, UiError, uiMessage } from '@/i18n/streamBErrors'
import { ref, shallowRef, type Ref } from 'vue'
import type { RepositoryRevision } from '@abele/node-protocol'
import { nodeActionError } from './errorWords'
import type { PathGit } from './nodePathGit'
import { NodePathHistoryModel } from './NodePathHistoryModel'
import {
  pathTargetKey,
  type NodePathPort,
  type PathBranch,
  type PathInspection,
  type PathPulls,
  type PathTarget,
} from './NodePathPort'

/** What the panel needs of the model whose place it shows. */
export interface PathPanelOwner {
  port: NodePathPort
  online: Readonly<Ref<boolean>>
  current: Readonly<Ref<PathTarget | undefined>>
  inspection: Readonly<Ref<PathInspection | undefined>>
  error: Ref<string>
  disposed(): boolean
  /** Reads the target's changes again after a git write, whatever its known revision. */
  changed(target: PathTarget): Promise<void>
  report(error: unknown): void
}

/**
 * The selected place beside its files: its commits, its branch against a base, its pull requests
 * and the one git write under way. All of it belongs to the place shown and leaves with it; only
 * the base chosen for a place is remembered.
 */
export class NodePathPanel {
  /** The selected place's history and pull requests, read while their mode is shown. */
  readonly history = shallowRef<NodePathHistoryModel>()
  readonly pulls = shallowRef<PathPulls>()
  /** The branch the selected worktree is compared with, when not its default; full ref. */
  readonly base = ref('')
  readonly branch = shallowRef<PathBranch>()
  /** The git action under way in the panel, one at a time: `stage`, `commit`, `push`… */
  readonly gitBusy = ref('')
  private comparisonBases: Record<string, string> = {}
  private branchGeneration = 0

  constructor(private readonly owner: PathPanelOwner) {}

  restoreBases(bases: Record<string, string>, selected: string): void {
    this.comparisonBases = bases
    this.base.value = this.comparisonBases[selected] ?? ''
  }
  /** The base chosen for every place, the selected one's as it stands now. */
  bases(selected: string): Record<string, string> {
    return {
      ...this.comparisonBases,
      ...(selected ? { [selected]: this.base.value } : {}),
    }
  }
  /** Another place: its own base and branch, not the last one's. */
  move(from: string, to: string): void {
    if (from) this.comparisonBases[from] = this.base.value
    this.base.value = this.comparisonBases[to] ?? ''
    this.dropBranch()
  }
  /** Forgets the branch shown and the read of it under way. */
  dropBranch(): void {
    this.branch.value = undefined
    ++this.branchGeneration
  }
  /** The place shown was discarded: what was read of it goes. */
  clear(): void {
    this.history.value?.destroy()
    this.history.value = undefined
    this.branch.value = undefined
    this.pulls.value = undefined
  }
  destroy(): void {
    this.history.value?.destroy()
  }
  /** The selected worktree's commits for the panel, the first page read again. */
  async loadHistory(): Promise<void> {
    const target = this.owner.current.value
    if (!target || target.kind !== 'worktree' || !this.owner.online.value) return
    let history = this.history.value
    if (!history || pathTargetKey(history.target) !== pathTargetKey(target)) {
      history?.destroy()
      history = new NodePathHistoryModel(this.owner.port, target)
      this.history.value = history
    }
    await history.load()
  }
  /** The selected worktree's branch against its base (or the chosen one), and what it committed. */
  async loadBranch(): Promise<void> {
    const target = this.owner.current.value
    if (
      !target ||
      target.kind !== 'worktree' ||
      !this.owner.port.branch ||
      !this.owner.online.value
    )
      return
    const generation = ++this.branchGeneration
    const branch = await this.owner.port.branch(target, this.base.value || undefined)
    if (!this.owner.disposed() && generation === this.branchGeneration) this.branch.value = branch
  }
  /**
   * One git write on the selected worktree, against the revision the panel shows, then the
   * worktree and its branch read again. A second action waits for the first to finish.
   */
  async act<T>(
    id: string,
    run: (git: PathGit, target: PathTarget, seen: RepositoryRevision) => Promise<T>
  ): Promise<T> {
    const git = this.owner.port.git,
      target = this.owner.current.value,
      seen = this.owner.inspection.value?.revision
    if (!git || !target || target.kind !== 'worktree')
      throw new UiError(uiMessage('streamBError.d15771e911'))
    if (!seen) throw new UiError(uiMessage('streamBError.54a4d809c8'))
    if (this.gitBusy.value) throw new UiError(uiMessage('streamBError.607e975b14'))
    this.gitBusy.value = id
    try {
      const result = await run(git, target, seen)
      uiField(this.owner.error, 'value', uiErrorMessage(''))
      return result
    } catch (error) {
      throw id === 'stage' ? nodeActionError(error, 'Stage') : error
    } finally {
      this.gitBusy.value = ''
      await this.owner.changed(target).catch((error) => this.owner.report(error))
      void this.loadBranch().catch((error) => this.owner.report(error))
    }
  }
  async loadPulls(): Promise<void> {
    const target = this.owner.current.value
    if (!target || target.kind !== 'worktree') return
    if (!this.owner.port.pulls) {
      this.pulls.value = { remote: null, connected: false, pulls: [] }
      return
    }
    const key = pathTargetKey(target)
    const pulls = await this.owner.port.pulls(target)
    if (
      !this.owner.disposed() &&
      this.owner.current.value &&
      pathTargetKey(this.owner.current.value) === key
    )
      this.pulls.value = pulls
  }
}
