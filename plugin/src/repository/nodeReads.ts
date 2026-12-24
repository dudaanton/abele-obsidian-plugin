import type { NodeClient, RepositoryClient, RepositoryRevision } from '@abele/node-client'
import { UiError, uiMessage } from '@/i18n/streamBErrors'
import type { CommitSummary } from './model'
import type { RepositorySource } from './source'

// What the parts of a node repository source share: the names of its movable revisions, and the
// bounded reads every part goes through, so none of them can outlive the source's authority.

export const WORKING_TREE = 'Working tree'
export const EMPTY_TREE = 'Empty tree'
export type NodeRepositoryClient = Pick<
  NodeClient,
  'repository' | 'onEvent' | 'subscribe' | 'connected'
> &
  Partial<Pick<NodeClient, 'nodePath' | 'describe'>>
export const isStale = (error: unknown) =>
  !!error && typeof error === 'object' && (error as { code?: unknown }).code === 'stale_revision'
export const staleComparison = () => new UiError(uiMessage('streamBError.9ae33c33a2'))
export type Page<T> = {
  entries: T[]
  cursor: string | null
  incomplete: boolean
  omissions: string[]
}
export type Commit = Awaited<ReturnType<RepositoryClient['commit']>>
export const summary = (c: Commit): CommitSummary => ({
  sha: c.commit,
  author: c.author,
  date: c.authored_at,
  message: c.message,
})

/** Reads of one worktree. Each one refuses an answer that arrived after its source ended. */
export interface NodeReads
  extends Pick<
    RepositorySource,
    'navigation' | 'assertCurrent' | 'tree' | 'blob' | 'defaultBranch'
  > {
  readonly client: NodeRepositoryClient
  readonly target: { worktree_id: string }
  read<T>(work: () => Promise<T>): Promise<T>
  /** Every page of a listing, within bounds; incomplete ones are refused unless allowed. */
  pages<T>(
    load: (cursor?: string) => Promise<Page<T>>,
    max?: number,
    allowIncomplete?: boolean
  ): Promise<{ entries: T[]; incomplete: boolean; omissions: string[] }>
  at(ref: string): Promise<RepositoryRevision>
  /** Keeps a revision and returns the ref that names it from now on. */
  remember(revision: RepositoryRevision): string
  /** The next read of the current files observes them afresh. */
  observeAgain(): void
  content(id: string, limit?: number): Promise<string>
  rememberContent(ref: string, path: string, id: string): void
}
