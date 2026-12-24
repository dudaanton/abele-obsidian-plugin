import { uiErrorMessage, UiError, uiMessage } from '@/i18n/streamBErrors'
import type { NodeClient } from '@abele/node-client'
import type { CommitSummary, FileChange } from '@/components/nodeWork/types'
import { formatTimestamp } from '@/helpers/displayFormat'
import type { PathChange } from './NodePathPort'

/** The node calls the path panel reads through. */
export type ReadClient = Pick<
  NodeClient,
  | 'repository'
  | 'nodePath'
  | 'describe'
  | 'listProjects'
  | 'listSessions'
  | 'listWorkspaces'
  | 'listFiles'
  | 'readFile'
  | 'readContent'
  | 'onEvent'
  | 'subscribe'
  | 'store'
> &
  Partial<Pick<NodeClient, 'request'>>
/** The node as one reader sees it; the capabilities are those of its latest description. */
export interface PathNode {
  client: ReadClient
  identity: { nodeId: string; registrationId: string }
  capabilities(): string[]
  /** Its description, read once until `refresh` or the connection asks for another. */
  describe(refresh?: boolean): ReturnType<ReadClient['describe']>
}
/** The node left part of an answer out: what it says it left, or `otherwise` when it does not. */
export const incompleteRead = (
  omissions: string[],
  otherwise = uiMessage('streamBError.e12006025a')
): UiError => {
  const said = omissions.join(' · ')
  return new UiError(said ? uiErrorMessage(new Error(said)) : otherwise)
}
export async function pathPages<T>(
  read: (
    cursor?: string
  ) => Promise<{ entries: T[]; cursor: string | null; incomplete: boolean; omissions: string[] }>
): Promise<T[]> {
  const entries: T[] = [],
    visited = new Set<string>()
  let cursor: string | undefined
  for (;;) {
    const page = await read(cursor)
    if (page.incomplete) throw incompleteRead(page.omissions)
    entries.push(...page.entries)
    if (!page.cursor) return entries
    if (visited.has(page.cursor)) throw new UiError(uiMessage('streamBError.fd3e95b2aa'))
    visited.add(page.cursor)
    cursor = page.cursor
  }
}
export const branchName = (name: string | null) => name?.replace(/^refs\/heads\//, '') ?? 'Detached'
export const changeKind = (status: string): FileChange['kind'] =>
  status.startsWith('A')
    ? 'added'
    : status.startsWith('D')
      ? 'deleted'
      : status.startsWith('R')
        ? 'renamed'
        : 'modified'
export function pathStatus(
  entry: Awaited<ReturnType<NodeClient['repository']['status']>>['entries'][number]
): PathChange {
  const conflict =
    entry.index === 'U' ||
    entry.worktree === 'U' ||
    ['AA', 'DD'].includes(entry.index + entry.worktree)
  const staged = ![' ', '?', '!'].includes(entry.index)
  const unstaged = ![' ', '!'].includes(entry.worktree)
  const kind: FileChange['kind'] = conflict
    ? 'conflict'
    : entry.index + entry.worktree === '??' || entry.index === 'A'
      ? 'added'
      : entry.index === 'R' || entry.worktree === 'R'
        ? 'renamed'
        : entry.index === 'D' || entry.worktree === 'D'
          ? 'deleted'
          : 'modified'
  return {
    path: entry.path,
    kind,
    stage: conflict ? 'unstaged' : staged && unstaged ? 'partly' : staged ? 'staged' : 'unstaged',
    from: entry.original_path,
    ...('change_id' in entry
      ? { changeId: entry.change_id, when: `Observed ${formatTimestamp(entry.changed_at).label}` }
      : {}),
    before: '',
    after: '',
    added: 0,
    removed: 0,
  }
}
export function commitSummary(
  commit: Awaited<ReturnType<NodeClient['repository']['commit']>>
): CommitSummary {
  const date = formatTimestamp(commit.authored_at)
  const [day, time] = date.label.split(', ')
  return {
    hash: commit.commit,
    subject: commit.subject,
    author: commit.author,
    day,
    when: time ?? date.label,
  }
}

export const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
export function supportedNodePathCapabilities(description: unknown): string[] {
  const capabilities = record(record(record(description).capabilities).capabilities)
  return Object.entries(capabilities)
    .filter(([, value]) => record(value).status === 'supported')
    .map(([name]) => name)
}
