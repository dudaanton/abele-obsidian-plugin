import { UiError, uiMessage } from '@/i18n/streamBErrors'
import { t } from '@/i18n'
import type { NodeClient } from '@abele/node-client'
import { NodeSuggestModal } from '@/components/nodeWork/NodeSuggestModal'
import { GlobalStore } from '@/stores/GlobalStore'
import { nodeAdvertisesMethod } from './advertisedMethods'
import { nodePathAction } from './nodePathAction'
import { pathPages } from './nodePathWire'
import { changeProjectExternalBrowsing } from './repositorySettings'
import { Notice } from 'obsidian'
import { ChannelError } from '@abele/channel-protocol'
import type { WorktreeEntry } from '@abele/node-protocol'
import { confirmDialog } from '@/components/obsidian/dialogs'
import { NodeService } from './NodeService'
import { NodePathMutations } from './NodePathMutations'
import type { NodePathModel, PathTarget } from './NodePathModel'
import { waitForWorktreeJob, worktreeDisplayPath } from './worktreePresentation'
import type { FolderSummary } from '@/components/nodeWork/types'
import { worktreeBusy } from './worktreeBusy'

/**
 * What was to be removed is in use: names what holds it and, when chats do, offers to stop them.
 * The removal itself is not started again. Any other error is thrown on.
 */
async function offerToStopHolders(
  error: unknown,
  model: NodePathModel,
  client: NodeClient,
  target: PathTarget,
  message: (holders: string) => string
): Promise<void> {
  const busy = worktreeBusy(error, model, target)
  if (!busy) throw error
  const holders = busy.labels.join(', ') || t('node.files.unknownHolder')
  if (!busy.sessions.length) {
    new Notice(message(holders))
    return
  }
  if (
    !(await confirmDialog({
      title: t('node.files.worktreeBusyTitle'),
      message: message(holders),
      confirmText: t('node.files.stopSessions'),
    }))
  )
    return
  for (const session of busy.sessions) await client.stopSession(session.id)
  new Notice(t('node.files.sessionsStopped'))
}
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
    await offerToStopHolders(
      error,
      model,
      connection.client,
      {
        id: projectId,
        projectId,
        nodeId: model.nodeId,
        registrationId: model.registrationId,
        kind: 'workspace',
      },
      (holders) => t('node.files.folderRemovalBusy', { holders })
    )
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
/** Chooses one of the project's worktrees outside the list, asks to edit there, and attaches it. */
export async function pickNodePathWorktree(
  model: NodePathModel,
  client: NodeClient,
  target: PathTarget,
  /** Whether browsing the outside worktrees is already allowed, where the node says. */
  external?: boolean
): Promise<void> {
  if (
    !(await confirmDialog({
      title: t('streamB.attachAnExistingWorktree.52c0f9'),
      message: t('node.files.attachMessage'),
      confirmText: t('streamB.allowEditing.8195ed'),
    }))
  )
    return
  if (external !== true) {
    const allowed = await changeProjectExternalBrowsing(
      client,
      target.projectId,
      true,
      async () => true
    )
    if (!allowed) return
  }
  const rows = await pathPages((cursor) =>
    client.repository.worktrees({
      project_id: target.projectId,
      include_selection: true,
      ...(nodeAdvertisesMethod(client, 'repository.v1.file.directory')
        ? { include_identity: true }
        : {}),
      cursor,
    })
  )
  new NodeSuggestModal(
    GlobalStore.getInstance().app,
    rows
      .filter((w) => !w.listed && w.availability === 'available')
      .map((w) => ({
        id: w.worktree_id,
        title: w.branch?.replace(/^refs\/heads\//, '') ?? t('streamB.detached.134385'),
        note: worktreeDisplayPath(w.path_label, w.branch),
        icon: 'git-branch',
        kind: t('streamB.pickerExistingWorktree'),
      })),
    t('streamB.attachAnExistingWorktree.52c0f9'),
    (item) =>
      nodePathAction(async () => {
        const row = rows.find((entry) => entry.worktree_id === item.id)
        if (row) await attachNodePathWorktree(model, target, row)
      })
  ).open()
}
/** Deletes the worktree's working copy after a confirmation; its project's root is shown next. */
export async function deleteNodePathWorktree(
  model: NodePathModel,
  client: NodeClient,
  folder: FolderSummary,
  target: PathTarget
): Promise<void> {
  const rows = await pathPages((cursor) =>
    client.repository.worktrees({
      project_id: target.projectId,
      include_selection: true,
      cursor,
    })
  )
  const selected = rows.find((w) => w.worktree_id === target.id)
  if (!selected || selected.kind === 'root')
    throw new UiError(uiMessage('streamB.thisWorktreeIsNoLongerAvailableFor.44dd46'))
  if (
    !(await confirmDialog({
      title: t('streamB.deleteWorktree.89ba18'),
      message: t('streamB.deleteThisRemovesTheWorkingCopyNot.d7af59', {
        v0: worktreeDisplayPath(selected.path_label, selected.branch),
      }),
      confirmText: t('streamB.deleteWorktree.348a63'),
    }))
  )
    return
  const observation = await client.repository.observe({ worktree_id: target.id })
  if (observation.revision.kind !== 'working')
    throw new UiError(uiMessage('streamB.theNodeDidNotReturnACurrent.beb9d0'))
  try {
    if (selected.kind === 'managed' && selected.workspace_id) {
      const reservation = await new NodePathMutations(client).removeManaged(selected.workspace_id)
      const job = await waitForWorktreeJob(() => client.getJob(reservation.job_id))
      if (job.state === 'failed' || job.state === 'needs_attention')
        throw new ChannelError(job.error ?? 'workspace_remove_failed')
      if (job.state === 'queued' || job.state === 'running') {
        new Notice(t('streamB.worktreeDeletionPending'))
        return
      }
    } else
      await new NodePathMutations(client).delete(
        target,
        selected,
        observation.revision.observation_id
      )
  } catch (error) {
    await offerToStopHolders(error, model, client, target, (holders) =>
      t('node.files.worktreeBusy', { holders })
    )
    return
  }
  if (model.selected.value === target.id) {
    const root = folder.copies.find((copy) => copy.kind === 'project')
    if (root) await model.select(root.id)
    else model.selected.value = ''
  }
  await model.refresh()
}
export async function initNodePathRepository(
  model: NodePathModel,
  client: NodeClient,
  folder: FolderSummary
): Promise<void> {
  if (
    !(await confirmDialog({
      title: t('streamB.initializeGitRepository.9ce562'),
      message: t('streamB.initializeGitInNoFirstCommitIs.2c7d56', {
        v0: String(folder.path),
      }),
      confirmText: t('streamB.initializeGit.4ee149'),
    }))
  )
    return
  await new NodePathMutations(client).init(folder.id, 'main')
  await model.refresh()
  const root = model.targets.value.find(
    (translationItem) => translationItem.projectId === folder.id
  )
  if (root) await model.select(root.id)
}
