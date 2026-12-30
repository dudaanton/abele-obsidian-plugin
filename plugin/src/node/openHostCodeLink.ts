import type { ChatSession } from '@/ai/ChatSession'
import { resolveHostReadConnection } from '@/ai/tools/node/hostDispatch'
import { nodeAgentHost } from '@/ai/tools/node/owner'
import { Platform } from 'obsidian'
import { GlobalStore } from '@/stores/GlobalStore'
import { workspaceTab } from '@/helpers/workspaceTab'
import { closeNodePathDrawers, NODE_FILE_VIEW } from './nodePathNavigation'
import { hostFileTabs, readHostFileTab } from './hostFileTab'
import { resolveHostCodeLink } from './hostCodeLink'
import { hostFileSave } from './hostFileEdit'

export async function openHostCodeLink(resource: string, session: ChatSession): Promise<void> {
  const destination = resolveHostCodeLink(resource)
  if (!destination) return
  const version = session.conversationVersion.value
  const chatId = await session.ensureHostChatId()
  const host = await nodeAgentHost()
  if (version !== session.conversationVersion.value || session.destroyed) return
  const connection = resolveHostReadConnection(host, session, destination.node)
  connection.check()
  const check = () => {
    if (session.destroyed) throw new Error('Chat closed before accessing the file')
    connection.check()
  }
  const read = async (offset?: number) => {
    check()
    const file = await connection.client.call('host.v1.read', {
      chat_id: chatId,
      cwd: '~',
      path: destination.path,
      ...(offset === undefined ? {} : { offset }),
    })
    check()
    return file
  }
  const file = await readHostFileTab(read, destination.line).catch((error: unknown): null => {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'not_text')
      return null
    throw error
  })
  const workspace = GlobalStore.getInstance().app.workspace
  const leaf = workspaceTab(workspace)
  hostFileTabs.set(leaf, {
    ...destination,
    path: file?.path ?? destination.path,
    initial: file,
    read,
    save: file ? hostFileSave({ client: connection.client, check }, chatId, file) : undefined,
  })
  try {
    await leaf.setViewState({ type: NODE_FILE_VIEW, active: true, state: { hostFile: true } })
    await workspace.revealLeaf(leaf)
    closeNodePathDrawers(workspace, Platform.isMobile)
  } catch (error) {
    hostFileTabs.delete(leaf)
    throw error
  }
}
