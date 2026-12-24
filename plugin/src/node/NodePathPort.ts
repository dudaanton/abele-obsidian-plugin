import type { RepositoryRevision } from '@abele/node-protocol'
import type { NodeClient } from '@abele/node-client'
import type {
  BranchState,
  CommitSummary,
  FileChange,
  FolderSummary,
  NodeImagePreview,
  PullRequestSummary,
  TreeEntry,
} from '@/components/nodeWork/types'
import type { PathTreeBatch } from './nodePathChanges'
import type { PathGit } from './nodePathGit'
import type { TargetLocation } from './nodeTargetIdentity'
import type { SessionActivity } from './sessionActivity'

/** UI identities are immutable bindings, not branch names or filesystem paths. */
export interface PathTarget {
  nodeId: string
  registrationId: string
  projectId: string
  kind: 'worktree' | 'workspace'
  id: string
  /** Session binding incarnation, present only on an observed chat target. */
  incarnation?: string
  location?: TargetLocation
}
export const pathTargetKey = (target: PathTarget) =>
  JSON.stringify([target.nodeId, target.kind, target.id])
export interface PathChange extends FileChange {
  changeId?: string
}
export interface PathInspection {
  entries: TreeEntry[]
  changes: PathChange[]
  ahead?: number
  behind?: number
  base?: string
  lastCommit?: string
  revision?: RepositoryRevision
  note?: string
}
export type PathFileStage = 'staged' | 'unstaged' | { kind: 'committed'; base: string }
export interface PathDocument {
  target: PathTarget
  path: string
  text: string
  contentId: string | null
  image?: NodeImagePreview
  revision?: RepositoryRevision
  change?: PathChange
  note?: string
}
export interface PathTreePage {
  entries: TreeEntry[]
  cursor: string | null
  revision?: RepositoryRevision
}
export interface KnownPathRead {
  revision: RepositoryRevision
  changes?: PathChange[]
}
export interface TreeProgress {
  state: 'reading' | 'failed'
  count: number
  error: string
}
export interface PathCatalogue {
  folders: FolderSummary[]
  targets: PathTarget[]
  sessions: {
    session: Awaited<ReturnType<NodeClient['getSession']>>
    target?: PathTarget
    running?: boolean
    /** What it is doing now, read from its journal. */
    activity?: SessionActivity
  }[]
  capabilities: string[]
}
/** Transport-independent product port. Wire validation belongs to the node client. */
export interface NodePathPort {
  searchCode?(
    target: PathTarget,
    scope: import('@/repository/search').Scope,
    query: import('@/repository/search').CodeQuery,
    glob: string,
    signal?: AbortSignal
  ): Promise<import('@/repository/model').CodeResults>
  search?(target: PathTarget, query: string): Promise<TreeEntry[]>
  invalidate?(target?: PathTarget): void
  catalogue(capabilities?: (capabilities: string[]) => void): Promise<PathCatalogue>
  inspect(
    target: PathTarget,
    files?: boolean,
    revision?: RepositoryRevision
  ): Promise<PathInspection>
  tree?(
    target: PathTarget,
    path: string,
    cursor?: string,
    revision?: RepositoryRevision
  ): Promise<PathTreePage>
  file(
    target: PathTarget,
    path: string,
    stage?: PathFileStage,
    revision?: RepositoryRevision,
    known?: KnownPathRead
  ): Promise<PathDocument>
  history(
    target: PathTarget,
    cursor?: string,
    revision?: RepositoryRevision
  ): Promise<{ entries: CommitSummary[]; cursor: string | null; revision?: RepositoryRevision }>
  commit(target: PathTarget, hash: string): Promise<CommitSummary>
  /** The commit's changed paths at once, each `pending`; `commitFile` reads one's contents. */
  commitIndex?(target: PathTarget, hash: string): Promise<CommitSummary>
  commitFile?(target: PathTarget, commit: CommitSummary, file: FileChange): Promise<FileChange>
  /** `changed`: the node's change batches in order, where it streams them. */
  watch(
    target: PathTarget,
    notify: () => void,
    changed?: (batch: PathTreeBatch) => void
  ): Promise<() => void>
  subscribe(notify: () => void): Promise<() => void>
  /** A worktree's branch against its base, or against the one chosen. */
  branch?(target: PathTarget, base?: string): Promise<PathBranch>
  /** Where the node reports the folder's remote; absent, the panel says none is known. */
  pulls?(target: PathTarget): Promise<PathPulls>
  /** Opens a pull request on the remote's git service for the worktree's pushed branch. */
  createPull?(target: PathTarget, pull: NewPull): Promise<{ number: number; url?: string }>
  /** Git writes, where the node offers them. */
  readonly git?: PathGit
}
export interface NewPull {
  title: string
  body: string
  /** The branch it asks to be merged into, as people say it (`main`). */
  base: string
  draft: boolean
}
/** A worktree's branch against its base, as a pull request page says it. */
export interface PathBranch {
  state: BranchState
  /** Files committed on the branch and not in its base. */
  committed: PathChange[]
  /** Every branch, remote branch and tag the branch can be compared with, in full. */
  refs: string[]
}
/** The pull requests of a place, from the git service its remote lives on. */
export interface PathPulls {
  draftSupported?: boolean
  serviceLabel?: string
  /** The remote the folder pushes to, as the node reports it; null when it reports none. */
  remote: string | null
  /** An account of that git service is connected, so its pull requests can be read. */
  connected: boolean
  pulls: (PullRequestSummary & { branch: string })[]
}
export interface SeenChanges {
  get(key: string): string | undefined
  set(key: string, changeId: string): void
}
