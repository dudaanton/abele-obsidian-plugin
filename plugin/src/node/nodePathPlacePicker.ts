import { nodeErrorNotice } from './errorNotice'
import { UiError, uiMessage } from '@/i18n/streamBErrors'
import { t } from '@/i18n'
import { NodeSuggestModal } from '@/components/nodeWork/NodeSuggestModal'
import { GlobalStore } from '@/stores/GlobalStore'
import { NodeService } from './NodeService'
import type { NodePathModel } from './NodePathModel'
import { shortRef } from './presentation'
import { copyIcon, copyKind } from '@/components/nodeWork/codes'
import { nodePathAction } from './nodePathAction'

const app = () => GlobalStore.getInstance().app

const placePickers = new WeakMap<NodePathModel, NodeSuggestModal>()

/**
 * The panel's place search: every folder on the node, each worktree of a repository with its
 * changed files, and under each the node agent's chats that work there. Choosing a place shows
 * it in the panel; choosing a chat opens it.
 */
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
