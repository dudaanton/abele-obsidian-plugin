import { addFolderDebugMenu } from '@/debugger/folderActions'
import { t } from '@/i18n'
import { Menu, Platform } from 'obsidian'
import { confirmDialog } from '@/components/obsidian/dialogs'
import {
  changeProjectExternalBrowsing,
  externalBrowsingConfirm,
  projectExternalBrowsing,
} from './repositorySettings'
import { GlobalStore } from '@/stores/GlobalStore'
import { NodeService } from './NodeService'
import { NodePathMutations } from './NodePathMutations'
import { openNodeWorktreeDialog } from './NodePathDialogs'
import { openNodePathTab } from './nodePathNavigation'
import { freezeNodePathContext, nodePathOwnerActions } from './NodePathOwnerActions'
import type { NodePathModel, PathTarget } from './NodePathModel'
import { nodePathAction } from './nodePathAction'
import { addNodeTreeActions } from './nodePathFileMenu'
import { newNodePathChat } from './nodePathNewChat'
import {
  deleteNodePathWorktree,
  initNodePathRepository,
  pickNodePathWorktree,
  removeNodePathFolder,
} from './nodePathFolders'

const app = () => GlobalStore.getInstance().app

/** The folder's or worktree's menu, built once the node said whether outside worktrees are open. */
export function withRowMenu(
  model: NodePathModel,
  id: string,
  show: (menu: Menu) => void,
  into?: Menu,
  panel = false
): void {
  const folder = model.folders.value.find((f) => f.id === id || f.copies.some((c) => c.id === id))
  if (!folder) return
  const target = { ...model.target(id === folder.id ? (folder.copies[0]?.id ?? id) : id) }
  const connection = NodeService.getInstance().connection(model.registrationId)
  const menu = into ?? new Menu()
  // A repository's menu shows whether its other worktrees are open, and a folder's whether it
  // takes the repository's Claude permissions, so it asks the node first.
  nodePathAction(async () => {
    const [external, project] =
      connection.state.value === 'connected'
        ? await Promise.all([
            folder.git ? projectExternalBrowsing(connection.client, target.projectId) : undefined,
            connection.client.getProject(folder.id).catch((): undefined => undefined),
          ])
        : [undefined, undefined]
    await addFolderDebugMenu(menu, target)
    menu.addSeparator()
    show(rowMenu(model, folder, target, external, menu, panel, project))
  })
}
function rowMenu(
  model: NodePathModel,
  folder: NodePathModel['folders']['value'][number],
  target: PathTarget,
  external?: boolean,
  into?: Menu,
  /** In the panel's place menu: new chat, history and refresh are already there. */
  panel = false,
  /** What the node says of the folder's settings, where it could be asked. */
  project?: { use_repository_claude_permissions: boolean }
): Menu {
  const connection = NodeService.getInstance().connection(model.registrationId)
  const online = connection.state.value === 'connected',
    git = folder.git
  const menu = into ?? new Menu(),
    owner = nodePathOwnerActions()
  addNodeTreeActions(menu, { target, directory: true })
  const add = (
    title: string,
    icon: string,
    enabled: boolean,
    run: () => Promise<unknown> | void,
    checked?: boolean
  ) =>
    menu.addItem((i) => {
      i.setTitle(title)
        .setIcon(icon)
        .setDisabled(!enabled)
        .onClick(() => nodePathAction(run))
      if (checked) i.setChecked(true)
    })
  // What cannot be undone comes last, apart, in the warning colour.
  const danger: [string, string, boolean, () => Promise<unknown> | void][] = []
  const addDanger = (
    title: string,
    icon: string,
    enabled: boolean,
    run: () => Promise<unknown> | void
  ) => danger.push([title, icon, enabled, run])
  if (!panel) {
    add(t('streamB.newChat.db1838'), 'message-square-plus', online, () =>
      newNodePathChat(model, target)
    )
    add(t('streamB.history.0e7696'), 'history', git, () =>
      openNodePathTab(app().workspace, { kind: 'history', target }, Platform.isMobile)
    )
    add(t('streamB.refreshFolder.f962de'), 'refresh-cw', online, () => model.reloadTarget(target))
  }
  if (git) {
    add(
      t('streamB.newWorktree.4f210a'),
      'git-branch-plus',
      online && model.capabilities.value.includes('node_path_worktrees'),
      () => openNodeWorktreeDialog(model, connection, target)
    )
    add(
      t('streamB.attachAWorktree.e28b2d'),
      'link',
      online && model.capabilities.value.includes('node_path_v2'),
      () => pickNodePathWorktree(model, connection.client, target, external)
    )
    // The project's other worktrees, Orca's among them, opened to read-only browsing or closed
    // again. A node that says whether browsing is on gets one switch with its check; one that
    // cannot say gets both ways, as the repository tab's menu has them.
    const browsing = (enabled: boolean, title: string, checked = false) =>
      add(
        title,
        enabled ? 'folder-git-2' : 'folder-closed',
        online && !!owner,
        async () => {
          const changed = await changeProjectExternalBrowsing(
            connection.client,
            target.projectId,
            enabled,
            () => confirmDialog(externalBrowsingConfirm(enabled))
          )
          if (changed) await model.refresh()
        },
        checked
      )
    if (external === undefined) {
      browsing(true, t('streamB.allowExternalWorkspaceBrowsing.565667'))
      browsing(false, t('streamB.stopBrowsingExternalWorkspaces.03d51a'))
    } else browsing(!external, t('streamB.browseExternalWorkspaces.7e9d46'), external)
    const row = folder.copies.find((c) => c.id === target.id)
    if (row?.kind !== 'project') {
      addDanger(
        t('streamB.removeFromTheList.f532c3'),
        'unlink',
        online && model.capabilities.value.includes('node_path_v2'),
        async () => {
          await new NodePathMutations(connection.client).selection(
            target.projectId,
            target.id,
            false
          )
          await model.refresh()
          if (model.selected.value === target.id && folder.copies[0])
            await model.select(folder.copies[0].id)
        }
      )
      addDanger(
        t('streamB.deleteTheWorktree.ca8a5f'),
        'trash',
        online && model.capabilities.value.includes('node_path_worktrees'),
        () => deleteNodePathWorktree(model, connection.client, folder, target)
      )
    }
  } else
    add(
      t('streamB.makeItAGitRepository.d23582'),
      'folder-git-2',
      online && model.capabilities.value.includes('node_path_v2'),
      () => initNodePathRepository(model, connection.client, folder)
    )
  add(t('streamB.giveAChatAccess.8fcd7f'), 'folder-key', !!owner, () =>
    owner!.grant(freezeNodePathContext({ target }))
  )
  add(t('streamB.copyPath.720ff4'), 'copy', true, () =>
    navigator.clipboard.writeText(
      target.location?.path ?? folder.copies.find((c) => c.id === target.id)?.path ?? folder.path
    )
  )
  const root =
    folder.missing || !git || folder.copies.find((c) => c.id === target.id)?.kind === 'project'
  if (project && root)
    add(
      t('streamB.useTheRepositorySClaudePermissions.fe13bf'),
      'shield-check',
      online,
      async () => {
        await connection.client.setProjectClaudePermissions(
          folder.id,
          !project.use_repository_claude_permissions
        )
        await model.refresh()
      },
      project.use_repository_claude_permissions
    )
  if (root)
    addDanger(t('streamB.removeTheFolderFromTheNode.9e68fe'), 'list-x', online, () =>
      removeNodePathFolder(model, folder)
    )
  if (danger.length) menu.addSeparator()
  for (const [title, icon, enabled, run] of danger)
    menu.addItem((i) =>
      i
        .setTitle(title)
        .setIcon(icon)
        .setWarning(true)
        .setDisabled(!enabled)
        .onClick(() => nodePathAction(run))
    )
  return menu
}
