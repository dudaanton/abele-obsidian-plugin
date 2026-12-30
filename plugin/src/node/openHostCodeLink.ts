import type { ChatSession } from '@/ai/ChatSession'
import { resolveHostReadConnection } from '@/ai/tools/node/hostDispatch'
import { nodeAgentHost } from '@/ai/tools/node/owner'
import { openDialog } from '@/components/obsidian/dialogs'
import HostFilePreview from '@/components/HostFilePreview.vue'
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
  const file = await connection.client.call('host.v1.read', {
    chat_id: chatId,
    cwd: '~',
    path: destination.path,
    ...(destination.line === undefined ? {} : { offset: destination.line }),
    ...(destination.endLine === undefined || destination.line === undefined
      ? {}
      : { limit: Math.min(2000, destination.endLine - destination.line + 1) }),
  })
  connection.check()
  if (session.destroyed) return
  const save =
    destination.line === undefined
      ? hostFileSave(
          {
            client: connection.client,
            check() {
              if (session.destroyed) throw new Error('Chat closed before saving the file')
              connection.check()
            },
          },
          chatId,
          file
        )
      : undefined
  await openDialog(HostFilePreview, { path: file.path, text: file.text, save })
}
