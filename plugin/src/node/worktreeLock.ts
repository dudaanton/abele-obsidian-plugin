import type { PathTarget } from './NodePathModel'

/**
 * Whether an event can open or close a worktree to saves. The node says so in its catalogue: the
 * editing permission itself, the project's settings, or the copy or project going away. A redacted
 * event may be any of these.
 */
export function mayMoveWorktreeLock(
  event: { stream_id: string; type: string; data?: unknown },
  target: Pick<PathTarget, 'kind' | 'id' | 'projectId'>
): boolean {
  if (target.kind !== 'worktree') return false
  if (event.type === 'stream.redacted') return true
  if (event.type !== 'repository.invalidated' && !event.type.startsWith('project.')) return false
  const data = (event.data ?? {}) as { worktree_id?: unknown; project_id?: unknown }
  if (typeof data.worktree_id === 'string') return data.worktree_id === target.id
  return typeof data.project_id !== 'string' || data.project_id === target.projectId
}
