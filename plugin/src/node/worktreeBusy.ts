import { ChannelError } from '@abele/channel-protocol'
import type { PathTarget, NodePathModel } from './NodePathModel'
import { t } from '@/i18n'

/** Busy is an active lease, not a quota. Node details may also identify non-chat holders. */
export function worktreeBusy(error: unknown, model: NodePathModel, target: PathTarget) {
  const busy =
    error instanceof ChannelError
      ? error.code === 'resource_busy'
      : error instanceof Error && /\bresource_busy\b/.test(error.message)
  if (!busy) return undefined
  const sessions = model.sessions.value
    .filter((row) => row.target?.id === target.id && row.target.projectId === target.projectId)
    .map((row) => ({ id: row.session.session_id, title: row.session.title }))
  const details = error instanceof ChannelError ? error.details : undefined
  if (
    typeof details?.session_id === 'string' &&
    typeof details.title === 'string' &&
    !sessions.some((s) => s.id === details.session_id)
  )
    sessions.push({ id: details.session_id, title: details.title })
  const holders = Array.isArray(details?.holders)
    ? details.holders.flatMap((holder: unknown) => {
        if (typeof holder === 'string') return [holder]
        if (!holder || typeof holder !== 'object') return []
        const row = holder as Record<string, unknown>
        if (
          typeof row.session_id === 'string' &&
          typeof row.title === 'string' &&
          !sessions.some((session) => session.id === row.session_id)
        )
          sessions.push({ id: row.session_id, title: row.title })
        if (typeof row.label === 'string') return [row.label]
        if (
          row.reason === 'managed_workspaces' ||
          row.reason === 'workspace_state' ||
          row.reason === 'workspace_not_retirable'
        )
          return [t('node.files.holderWorktree', { name: String(row.name ?? row.path ?? '') })]
        if (
          row.reason === 'workspace_leased' ||
          row.reason === 'session_busy' ||
          row.reason === 'execution_leased'
        )
          return [
            t('node.files.holderSession', { title: String(row.title ?? row.session_id ?? '') }),
          ]
        if (row.reason === 'active_run')
          return [t('node.files.holderRun', { title: String(row.title ?? row.run_id ?? '') })]
        if (row.reason === 'deletion_reserved' || row.reason === 'deletion_reservation_lost')
          return [t('node.files.holderDeletion')]
        if (row.reason === 'git_worktree_locked') return [t('node.files.gitLock')]
        return []
      })
    : details?.holder === 'git_lock'
      ? [t('node.files.gitLock')]
      : []
  return {
    sessions,
    labels: [
      ...new Set([
        ...sessions
          .map((s) => s.title)
          .filter((title) => !holders.some((label) => label.includes(title))),
        ...holders,
      ]),
    ],
  }
}
