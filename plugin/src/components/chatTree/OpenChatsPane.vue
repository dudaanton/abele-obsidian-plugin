<template>
  <div ref="pane" class="abele-open-chats__pane">
    <ChatTreePanel persistent @chose="showSelection" @close="focusChat" />
    <FolderAccessModal
      v-if="accessFolder !== null"
      :name="accessFolder"
      :floor="tree.accessFloorFor(accessFolder)"
      :access="service.folders.access.value[accessFolder] ?? {}"
      :node-scope-owner="service.folders.nodeScopeOwner(accessFolder)"
      @close="accessFolder = null"
      @update="tree.saveAccessFor(accessFolder, $event)"
    />
  </div>
</template>

<script setup lang="ts">
import { provide, ref, shallowRef, watch } from 'vue'
import type { App } from 'obsidian'
import { ChatService } from '@/ai/ChatService'
import { CHAT_TREE_SOURCE, type ChatTreeSource } from '@/chats/chatTree'
import { revealOpenChat } from '@/views/OpenChatsView'
import { AI_SIDEBAR_VIEW_TYPE } from '@/constants/views'
import ChatTreePanel from './ChatTreePanel.vue'
import FolderAccessModal from './FolderAccessModal.vue'
import {
  OPEN_CHATS_VISIBLE,
  retainActivityClock,
  startOpenChatsActivity,
  openChatsActivity,
} from './openChatsPresentation'

const { app } = defineProps<{ app: App }>()
const service = ChatService.getInstance()
const tree = service.tree
service.ensureInitialized()
startOpenChatsActivity(app)
watch(
  () => service.tabOrder.value,
  () => openChatsActivity().schedulePrune()
)
const accessFolder = ref<string | null>(null)
const renaming = ref<{ kind: 'chat' | 'folder'; id: string } | null>(null)
const source: ChatTreeSource = {
  root: tree.paneRoot,
  activeId: tree.activeId,
  selectionVersion: tree.selectionVersion,
  renaming,
  refresh: (archive) => tree.refresh(archive),
  open: (id) => tree.open(id),
  close: (id) => tree.close(id),
  move: (id, folder) => tree.move(id, folder),
  moveFolder: (path, parent) => tree.moveFolder(path, parent),
  newChat: (folder) => tree.newChat(folder),
  newFolder: (parent, name) => tree.newFolder(parent, name),
  renameFolder: (path, name) => tree.renameFolder(path, name, renaming),
  deleteFolder: (path) => tree.deleteFolder(path),
  isFolderHidden: (path) => tree.isFolderHidden(path),
  hideFolder: (path) => tree.hideFolder(path),
  showFolder: (path) => tree.showFolder(path),
  folderAccess: (path) => (accessFolder.value = path),
  rename: (id, name) => tree.rename(id, name, renaming),
  cancelRename: () => (renaming.value = null),
  delete: (id) => tree.delete(id),
}
provide(CHAT_TREE_SOURCE, shallowRef(source))

const pane = ref<HTMLElement>()
const visible = ref(false)
provide(OPEN_CHATS_VISIBLE, visible)
watch(visible, (shown, _, cleanup) => {
  if (shown) cleanup(retainActivityClock())
})
watch(pane, (element, _, cleanup) => {
  if (!element) return
  const observer = new IntersectionObserver(([entry]) => {
    visible.value = entry.isIntersecting
  })
  observer.observe(element)
  cleanup(() => observer.disconnect())
})

async function showSelection() {
  const root = pane.value
  const focused = root?.ownerDocument.activeElement as HTMLElement | null | undefined
  await revealOpenChat(app)
  if (root && focused && root.contains(focused) && focused.getClientRects().length)
    focused.focus({ preventScroll: true })
}

async function focusChat() {
  await revealOpenChat(app)
  const leaf = app.workspace.getLeavesOfType(AI_SIDEBAR_VIEW_TYPE)[0]
  if (leaf) app.workspace.setActiveLeaf(leaf, { focus: true })
}
</script>

<style>
.abele-open-chats,
.abele-open-chats__pane {
  display: flex;
  flex-direction: column;
  min-height: 0;
}
.abele-open-chats__pane {
  flex: 1;
}
</style>
