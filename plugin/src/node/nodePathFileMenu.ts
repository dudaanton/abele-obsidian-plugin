import { addFolderDebugMenu } from '@/debugger/folderActions'
import { t } from '@/i18n'
import { Menu, Platform } from 'obsidian'
import { GlobalStore } from '@/stores/GlobalStore'
import { NodeService } from './NodeService'
import { openNodePathTab } from './nodePathNavigation'
import {
  freezeNodePathContext,
  nodePathOwnerActions,
  type NodePathContext,
} from './NodePathOwnerActions'
import { nodePathMenuPosition as position } from './nodePathMenuPosition'
import { nodeTreeAction, type TreeAction } from './nodeTreeActions'
import { nodeAdvertisesMethod } from './advertisedMethods'
import { nodePathAction } from './nodePathAction'

const app = () => GlobalStore.getInstance().app

export function showNodePathFileMenu(event: MouseEvent, raw: NodePathContext): void {
  event.preventDefault()
  const context = freezeNodePathContext(raw),
    menu = new Menu(),
    owner = nodePathOwnerActions()
  if (context.path && !context.directory) {
    menu.addItem((i) =>
      i
        .setTitle(t('streamB.open.ed077f'))
        .setIcon('file-text')
        .onClick(() =>
          nodePathAction(() =>
            openNodePathTab(
              app().workspace,
              { kind: 'file', target: context.target, path: context.path },
              Platform.isMobile
            )
          )
        )
    )
    menu.addItem((i) =>
      i
        .setTitle(t('streamB.edit.464c4f'))
        .setIcon('pencil')
        .setDisabled(context.revision?.kind === 'commit')
        .onClick(() =>
          nodePathAction(() =>
            openNodePathTab(
              app().workspace,
              { kind: 'file', target: context.target, path: context.path!, edit: true },
              Platform.isMobile
            )
          )
        )
    )
  }
  addNodeTreeActions(menu, context)
  menu.addItem((i) =>
    i
      .setTitle(t('streamB.askHere.7b4ec4'))
      .setIcon('message-square')
      .setDisabled(!owner)
      .onClick(() => nodePathAction(() => owner!.ask(context)))
  )
  menu.addItem((i) =>
    i
      .setTitle(t('streamB.addToChat.b33b61'))
      .setIcon('messages-square')
      .setDisabled(!owner)
      .onClick(() => nodePathAction(() => owner!.add(context)))
  )
  menu.addItem((i) =>
    i
      .setTitle(context.path ? t('streamB.copyPath.720ff4') : t('streamB.copyCommit.ecaa70'))
      .setIcon('copy')
      .onClick(() =>
        nodePathAction(() => navigator.clipboard.writeText(context.path ?? context.commit ?? ''))
      )
  )
  const at = position(event)
  nodePathAction(async () => {
    await addFolderDebugMenu(menu, context.target, context.path)
    menu.showAtPosition(at)
  })
}
/** What can be done with a file or folder of the tree itself, as far as the node offers it. */
export function addNodeTreeActions(menu: Menu, context: NodePathContext): void {
  if (context.revision?.kind === 'commit') return
  const client = NodeService.getInstance().connection(context.target.registrationId).client
  const prefix = context.target.kind === 'worktree' ? 'repository.v1' : 'workspace'
  const actions: [TreeAction, string, string][] = [
    ['newFile', 'file-plus', `${prefix}.write`],
    ['newFolder', 'folder-plus', `${prefix}.file.mkdir`],
    ...(context.path &&
    (!context.directory || nodeAdvertisesMethod(client, `${prefix}.file.directory`))
      ? ([
          ['rename', 'pencil', `${prefix}.file.move`],
          ['move', 'folder-input', `${prefix}.file.move`],
          ['delete', 'trash', `${prefix}.file.remove`],
        ] as [TreeAction, string, string][])
      : []),
  ]
  for (const [action, icon, method] of actions) {
    if (!nodeAdvertisesMethod(client, method)) continue
    menu.addItem((item) => {
      item
        .setTitle(t(`node.files.${action}`))
        .setIcon(icon)
        .onClick(() => nodePathAction(() => nodeTreeAction(action, context)))
      if (action === 'delete') item.setWarning(true)
    })
  }
}
