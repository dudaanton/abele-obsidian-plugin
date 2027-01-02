import { ItemView, Notice, Platform, type App } from 'obsidian'
import { t } from '@/i18n'
import { mountKit, type KitMount } from '@/components/obsidian/mount'
import OpenChatsPane from '@/components/chatTree/OpenChatsPane.vue'
import { AI_SIDEBAR_VIEW_TYPE } from '@/constants/views'
import { revealSidebarView } from './revealSidebarView'

export const OPEN_CHATS_VIEW_TYPE = 'abele-open-chats'

export class OpenChatsView extends ItemView {
  private mounted?: KitMount

  getViewType() {
    return OPEN_CHATS_VIEW_TYPE
  }

  getDisplayText() {
    return t('chatTree.paneTitle')
  }

  getIcon() {
    return 'list-tree'
  }

  async onOpen() {
    if (Platform.isMobile) return
    this.contentEl.addClass('abele-open-chats')
    this.mounted = mountKit(this.contentEl, OpenChatsPane, { app: this.app })
  }

  async onClose() {
    this.mounted?.unmount()
    this.mounted = undefined
  }
}

const opening = new WeakMap<App, Promise<void>>()

export function showOpenChats(app: App): Promise<void> {
  if (Platform.isMobile) return Promise.resolve()
  const pending = opening.get(app)
  if (pending !== undefined) return pending
  const task = openPane(app)
    .catch((error: unknown) => {
      console.debug('[Abele] Could not open chat navigation', error)
      new Notice(t('chatTree.paneLoadFailed'))
    })
    .finally(() => opening.delete(app))
  opening.set(app, task)
  return task
}

async function openPane({ workspace }: App) {
  let leaf = workspace.getLeavesOfType(OPEN_CHATS_VIEW_TYPE)[0]
  if (!leaf) {
    leaf = await workspace.ensureSideLeaf(OPEN_CHATS_VIEW_TYPE, 'left', {
      active: false,
      reveal: false,
    })
  }
  await workspace.revealLeaf(leaf)
  if (leaf.getRoot() === workspace.leftSplit) workspace.leftSplit.expand()
  if (leaf.getRoot() === workspace.rightSplit) workspace.rightSplit.expand()
}

export async function revealOpenChat(app: App) {
  const leaf = app.workspace.getLeavesOfType(AI_SIDEBAR_VIEW_TYPE)[0]
  if (!leaf) {
    await revealSidebarView(app, AI_SIDEBAR_VIEW_TYPE)
    return
  }
  await app.workspace.revealLeaf(leaf)
  if (leaf.getRoot() === app.workspace.leftSplit) app.workspace.leftSplit.expand()
  if (leaf.getRoot() === app.workspace.rightSplit) app.workspace.rightSplit.expand()
}
