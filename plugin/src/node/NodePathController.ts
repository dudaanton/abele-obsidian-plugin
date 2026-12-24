import { nodeErrorNotice } from './errorNotice'
import { UiError, uiMessage } from '@/i18n/streamBErrors'
import { addFolderDebugMenu } from '@/debugger/folderActions'
import { t } from '@/i18n'
import { Menu } from 'obsidian'
import { NodeSuggestModal } from '@/components/nodeWork/NodeSuggestModal'
import { confirmDialog } from '@/components/obsidian/dialogs'
import { GlobalStore } from '@/stores/GlobalStore'
import { NodeService } from './NodeService'
import { nodePathDialog, openNodeFolderPicker } from './NodePathDialogs'
import type { NodePathModel, PathTarget } from './NodePathModel'
import { showNodePairingDialog } from './NodePairingDialogHost'
import { h } from 'vue'
import { shortRef } from './presentation'
import { copyIcon, copyKind } from '@/components/nodeWork/codes'
import { nodePathMenuPosition as position } from './nodePathMenuPosition'
import { nodeLogAvailable } from './nodeLogCapability'
import { disconnectNodeDevice } from './disconnectNodeDevice'
import { codexProjectNetwork } from './codexNetwork'
import { nodePathAction } from './nodePathAction'
import { withRowMenu } from './nodePathRowMenu'
import { newNodePathChat } from './nodePathNewChat'

export { nodePathAction } from './nodePathAction'
export { showNodePathFileMenu } from './nodePathFileMenu'
export {
  agentChoiceId,
  agentSuggestions,
  approveNodePathExecution,
  chooseSessionWorktree,
  newNodePathChat,
  startNodePathChat,
} from './nodePathNewChat'
export {
  attachNodePathWorktree,
  confirmNodePathFolderIdentity,
  removeNodePathFolder,
} from './nodePathFolders'

const app = () => GlobalStore.getInstance().app
export function showNodePathNodeMenu(model: NodePathModel, event: MouseEvent): void {
  const at = position(event)
  const target = model.current.value && { ...model.current.value }
  nodePathAction(async () => {
    const menu = await nodeItems(model, new Menu(), target ?? undefined)
    menu.showAtPosition(at)
  })
}
async function nodeItems(
  model: NodePathModel,
  menu: Menu,
  target?: PathTarget,
  debug = true
): Promise<Menu> {
  if (debug) await addFolderDebugMenu(menu, target)
  const service = NodeService.getInstance()
  menu.addItem((i) =>
    i
      .setTitle(t('streamB.connectAnotherNode.3738cb'))
      .setIcon('server')
      .onClick(openNodePathPairing)
  )
  for (const node of service.nodes.value)
    menu.addItem((i) =>
      i
        .setTitle(node.label)
        .setIcon('server')
        .setChecked(node.id === model.registrationId)
        .onClick(() =>
          nodePathAction(async () => {
            const leaf = app().workspace.getLeavesOfType('abele-node-sidebar')[0]
            if (leaf)
              await leaf.setViewState({
                type: 'abele-node-sidebar',
                state: { registrationId: node.id },
                active: true,
              })
          })
        )
    )
  const node = service.nodes.value.find((n) => n.id === model.registrationId)
  if (node) {
    if (nodeLogAvailable(service.connection(model.registrationId)))
      menu.addItem((item) =>
        item
          .setTitle(t('node.log.title'))
          .setIcon('scroll-text')
          .onClick(() => {
            void import('./nodeLog').then(({ openNodeLog }) => openNodeLog(model.registrationId))
          })
      )
    menu.addItem((i) =>
      i
        .setTitle(t('streamB.nodeDetails.835881'))
        .setIcon('info')
        .onClick(() => {
          nodePathDialog(t('streamB.nodeDetails.835881'), () =>
            h('div', [
              h('p', node.label),
              h('p', node.url),
              h('p', t('streamB.nodeId.780a6d', { v0: String(node.expectedNodeId) })),
            ])
          )
        })
    )
    menu.addItem((i) =>
      i
        .setTitle(t('streamB.disconnectThisDevice.e1a820'))
        .setIcon('unplug')
        .onClick(() =>
          nodePathAction(async () => {
            await disconnectNodeDevice(
              service.connection(model.registrationId).client,
              async (revokes) =>
                confirmDialog({
                  title: t('streamB.disconnectNode.c336da'),
                  message: t(
                    revokes ? 'node.disconnectRevokeNotice' : 'node.disconnectTokenNotice'
                  ),
                  confirmText: t('streamB.disconnect.acfc5b'),
                }),
              () => service.remove(model.registrationId)
            )
          })
        )
    )
  }
  return menu
}
export function openNodePathPairing(): void {
  showNodePairingDialog()
}
export const openFolderForNode = (model: NodePathModel) =>
  openNodeFolderPicker(model, NodeService.getInstance().connection(model.registrationId))
/**
 * The panel's place search: every folder on the node, each worktree of a repository with its
 * changed files, and under each the node agent's chats that work there. Choosing a place shows
 * it in the panel; choosing a chat opens it.
 */
const placePickers = new WeakMap<NodePathModel, NodeSuggestModal>()

export function pickNodePathPlace(model: NodePathModel, openChat: (id: string) => void): void {
  if (placePickers.has(model)) return
  const started = performance.now()
  void (async () => {
    const connection = NodeService.getInstance().connection(model.registrationId)
    const node = NodeService.getInstance().nodes.value.find((n) => n.id === model.registrationId)
    const chats = (list: NodePathModel['folders']['value'][number]['chats'], where: string) =>
      (list ?? []).map((chat) => ({
        id: `chat:${chat.id}`,
        icon: 'message-square',
        kind: t('streamB.chat.460b3a'),
        title: chat.title,
        note: [where, chat.when].filter(Boolean).join(' · '),
      }))
    const items = () =>
      model.folders.value.flatMap((folder) =>
        folder.git && !folder.missing
          ? folder.copies.flatMap((copy) => [
              {
                id: copy.id,
                // A worktree gone from disk says so by its glyph and in its tooltip, as everywhere.
                icon: copyIcon(copy),
                kind: copyKind(copy),
                title: `${folder.name} / ${copy.branch}`,
                note: copy.path,
                ...(copy.changed
                  ? { count: { value: copy.changed, label: t('streamB.changedFiles.4743a8') } }
                  : {}),
                current: copy.id === model.selected.value,
              },
              ...chats(copy.chats, `${folder.name} / ${copy.branch}`),
            ])
          : [
              {
                id: folder.id,
                icon: 'folder',
                kind: t('streamB.folder.74ccd4'),
                title: folder.name,
                note: folder.path,
                current: folder.id === model.selected.value,
              },
              ...chats(folder.chats, folder.name),
            ]
      )
    const picker = new NodeSuggestModal(
      app(),
      items(),
      node?.label != null
        ? t('streamB.folderBranchOrChatOn.4055f1', { v0: node.label })
        : t('streamBMeta.6e72d9e69a'),
      (item) =>
        item.id.startsWith('chat:')
          ? openChat(item.id.slice(5))
          : nodePathAction(() => model.select(item.id)),
      t('streamB.noFolderOrBranchMatches.5b24c7')
    )
    placePickers.set(model, picker)
    const onClose = picker.onClose.bind(picker)
    picker.onClose = () => {
      onClose()
      if (placePickers.get(model) === picker) placePickers.delete(model)
    }
    try {
      picker.open()
    } catch (error) {
      placePickers.delete(model)
      throw error
    }
    console.debug('[Abele] node path: place picker opened', {
      ms: Math.round(performance.now() - started),
    })
    if (connection.state.value !== 'connected') return
    picker.setLoading(true)
    try {
      await model.refresh()
      if (placePickers.get(model) === picker) picker.setItems(items())
    } catch (error) {
      nodeErrorNotice(error, t('streamB.nodeActionFailed.35c41e'))
    } finally {
      if (placePickers.get(model) === picker) picker.setLoading(false)
      console.debug('[Abele] node path: place picker refreshed', {
        ms: Math.round(performance.now() - started),
      })
    }
  })().catch((error: unknown) => nodeErrorNotice(error, t('streamB.nodeActionFailed.35c41e')))
}

/**
 * Compare with…: every branch, remote branch and tag the worktree can be set against. The
 * branch's codes and its committed changes then count against the one chosen.
 */
export function chooseNodePathBase(model: NodePathModel): void {
  nodePathAction(async () => {
    if (!model.panelBranch.value) await model.loadPanelBranch()
    const branch = model.panelBranch.value
    if (!branch) throw new UiError(uiMessage('streamB.thisPlaceHasNoBranchToCompare.4b54f1'))
    const kind = (ref: string) =>
      ref.startsWith('refs/tags/')
        ? { icon: 'tag', kind: t('streamB.pickerTag') }
        : ref.startsWith('refs/remotes/')
          ? { icon: 'cloud', kind: t('streamB.pickerRemoteBranch') }
          : { icon: 'git-branch', kind: t('streamB.branch.52656e') }
    new NodeSuggestModal(
      app(),
      branch.refs.map((ref) => ({
        id: ref,
        ...kind(ref),
        title: shortRef(ref),
        current: ref === (model.panelBase.value || branch.state.baseRef),
      })),
      t('streamB.compareWithABranchOrTag.a6c277'),
      (item) => {
        model.panelBase.value = item.id
        model.panelMode.value = 'changes'
      },
      t('streamB.noBranchOrTagMatches.f98366')
    ).open()
  })
}
/**
 * The place's menu: what stood as glyphs in the panel's header (new chat, open a folder,
 * refresh), switching place, then what can be done with this folder or worktree, then the node.
 */
export function showNodePathPlaceMenu(
  model: NodePathModel,
  event: MouseEvent,
  openChat: (id: string) => void
): void {
  const at = position(event)
  const target = model.current.value && { ...model.current.value }
  const online =
    NodeService.getInstance().connection(model.registrationId).state.value === 'connected'
  const menu = new Menu()
  let networkLoad: Promise<void> | undefined
  const tail = (m: Menu) => {
    m.addSeparator()
    m.addItem((i) =>
      i
        .setTitle(t('streamB.openAFolder.d0a43e'))
        .setIcon('folder-plus')
        .setDisabled(!online)
        .onClick(() => nodePathAction(() => openFolderForNode(model)))
    )
    m.addItem((i) =>
      i
        .setTitle(t('streamB.refresh.0e9161'))
        .setIcon('refresh-cw')
        .onClick(() =>
          nodePathAction(() =>
            NodeService.getInstance()
              .connection(model.registrationId)
              .connect()
              .then(() => model.refreshCurrent())
          )
        )
    )
    m.addSeparator()
    nodePathAction(async () => {
      await networkLoad
      await nodeItems(model, m, target ?? undefined, !target)
      m.showAtPosition(at)
    })
  }
  const id = model.selected.value
  if (!id || !model.current.value) return tail(menu)
  const git = model.currentFolder.value?.git ?? false
  menu.addItem((i) =>
    i
      .setTitle(t('streamB.newChatHere.f62c3c'))
      .setIcon('message-square-plus')
      .setDisabled(!online || !model.capabilities.value.includes('node_path_execution'))
      .onClick(() => nodePathAction(() => newNodePathChat(model)))
  )
  const network = codexProjectNetwork(
    NodeService.getInstance().connection(model.registrationId).client,
    model.current.value.projectId
  )
  if (network.supported) {
    menu.addItem((i) => {
      i.setTitle(
        online ? t('streamB.codexNetwork') : `${t('streamB.codexNetwork')} — ${t('debug.offline')}`
      )
        .setIcon('globe')
        .setChecked(network.enabled.value)
        .setDisabled(!online || network.busy.value)
        .onClick(() => nodePathAction(() => network.set(!network.enabled.value)))
      if (online)
        networkLoad = network
          .load()
          .then(() => {
            i.setChecked(network.enabled.value)
          })
          .catch((error: unknown) => {
            console.debug('[Abele] Codex network setting unavailable', error)
            i.setDisabled(true)
          })
    })
  }
  menu.addItem((i) =>
    i
      .setTitle(
        git ? t('streamB.switchToAnotherBranch.b4d908') : t('streamB.chooseAnotherFolder.13df5b')
      )
      .setIcon(git ? 'git-branch' : 'folder')
      .onClick(() => pickNodePathPlace(model, openChat))
  )
  if (git && model.port.git && model.current.value.kind === 'worktree')
    menu.addItem((i) =>
      i
        .setTitle(t('streamB.fetchFromTheRemote.0b0ee5'))
        .setIcon('cloud-download')
        .setDisabled(!online || !!model.gitBusy.value)
        .onClick(() => nodePathAction(() => model.fetch()))
    )
  if (git && model.current.value.kind === 'worktree')
    menu.addItem((i) =>
      i
        .setTitle(t('streamB.compareWith.b33c54'))
        .setIcon('git-compare')
        .setDisabled(!model.port.branch)
        .onClick(() => chooseNodePathBase(model))
    )
  withRowMenu(model, id, tail, menu, true)
}
