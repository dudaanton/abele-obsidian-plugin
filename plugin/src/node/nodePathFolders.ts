import { UiError, uiMessage } from '@/i18n/streamBErrors'
import { t } from '@/i18n'
import { Notice } from 'obsidian'
import { ChannelError } from '@abele/channel-protocol'
import type { WorktreeEntry } from '@abele/node-protocol'
import { confirmDialog } from '@/components/obsidian/dialogs'
import { NodeService } from './NodeService'
import { NodePathMutations } from './NodePathMutations'
import type { NodePathModel, PathTarget } from './NodePathModel'
import { worktreeDisplayPath } from './worktreePresentation'
import type { FolderSummary } from '@/components/nodeWork/types'
import { worktreeBusy } from './worktreeBusy'

/** Unregisters only the confirmed project. It never removes filesystem contents. */
export async function removeNodePathFolder(
  model: NodePathModel,
  folder: FolderSummary
): Promise<void> {
  const projectId = folder.id
  if (
    !(await confirmDialog({
      title: t('streamB.removeTheFolderFromTheNode.8ba1a8'),
      message: t('streamB.staysOnDiskWithItsFilesAnd.a19f63', { v0: String(folder.path) }),
      confirmText: t('streamB.removeFolder.f2a987'),
    }))
  )
    return
  const connection = NodeService.getInstance().connection(model.registrationId)
  try {
    await connection.client.removeProject(projectId)
  } catch (error) {
    const busy = worktreeBusy(error, model, {
      id: projectId,
      projectId,
      nodeId: model.nodeId,
      registrationId: model.registrationId,
      kind: 'workspace',
    })
    if (!busy) throw error
    const holders = busy.labels.join(', ') || t('node.files.unknownHolder')
    if (!busy.sessions.length) new Notice(t('node.files.folderRemovalBusy', { holders }))
    else if (
      await confirmDialog({
        title: t('node.files.worktreeBusyTitle'),
        message: t('node.files.folderRemovalBusy', { holders }),
        confirmText: t('node.files.stopSessions'),
      })
    ) {
      for (const session of busy.sessions) await connection.client.stopSession(session.id)
      new Notice(t('node.files.sessionsStopped'))
    }
    return
  }
  const wasSelected = model.currentFolder.value?.id === projectId
  if (wasSelected) model.selected.value = ''
  await model.refresh()
  const next = model.targets.value[0]
  if (wasSelected && next) await model.select(next.id)
}
export async function confirmNodePathFolderIdentity(
  model: NodePathModel,
  folder: FolderSummary
): Promise<void> {
  const identity = folder.identityChanged
  if (!identity) return
  const connection = NodeService.getInstance().connection(model.registrationId)
  const project = await new NodePathMutations(connection.client).confirmIdentity(
    identity.path,
    identity.trust
  )
  await model.refresh()
  const target = model.targets.value.find((entry) => entry.projectId === project.project_id)
  if (target) await model.select(target.id)
  else throw new ChannelError('stale_resource')
}
export async function attachNodePathWorktree(
  model: NodePathModel,
  target: PathTarget,
  row: WorktreeEntry
): Promise<void> {
  if (row.project_id !== target.projectId)
    throw new UiError(uiMessage('streamB.theSelectedWorktreeBelongsToAnotherProject.09bd1b'))
  const connection = NodeService.getInstance().connection(model.registrationId)
  if (row.kind === 'external')
    await connection.client.repository.editing({ worktree_id: row.worktree_id, enabled: true })
  await new NodePathMutations(connection.client).selection(target.projectId, row.worktree_id, true)
  const root =
    target.location?.root ??
    model.folders?.value.find((folder) => folder.id === target.projectId)?.path
  const path = row.identity?.canonical_path ?? row.path_label
  const copyLocation = root && path.startsWith('/') ? { root, path, kind: row.kind } : undefined
  const selecting = model.selectTarget(
    {
      nodeId: target.nodeId,
      registrationId: target.registrationId,
      projectId: target.projectId,
      kind: 'worktree',
      id: row.worktree_id,
      ...(copyLocation ? { location: copyLocation } : {}),
    },
    {
      id: row.worktree_id,
      kind: row.kind === 'root' ? 'project' : row.detached ? 'detached' : 'worktree',
      branch: row.branch?.replace(/^refs\/heads\//, '') ?? t('streamB.detached.134385'),
      path: worktreeDisplayPath(row.path_label, row.branch),
      changed: 0,
    }
  )
  void model.refresh().catch((error: unknown) => model.report(error))
  await selecting
}
