import type { ChatSession } from '../../ChatSession'
import type { AgentTool } from '../../client'
import { registeredToolScopes } from '../../nodeScope'
import { answer } from './call'
import { hostToolDefinitions } from './hostContract'
import { dispatchHostRead, resolveHostReadConnection } from './hostDispatch'

export function createHostReadTools(session: ChatSession): AgentTool[] {
  const grants = session.effectiveNodeScope
  if (session.kind === 'run' || !grants.some((entry) => entry.kind === 'host')) return []
  const mixed = registeredToolScopes(grants).length > 0
  const definitions = hostToolDefinitions(mixed)
  return (['ls', 'read', 'search'] as const).map((operation) => {
    const name = `${mixed ? 'host' : 'node'}_${operation}`
    const definition = definitions.find((tool) => tool.name === name)!
    return {
      ...definition,
      label: definition.description,
      async execute(_id, args, signal) {
        const request = structuredClone(args)
        const version = session.conversationVersion.value
        const branch = session.branchSelectionVersion
        const chatId = await session.ensureHostChatId()
        const { nodeAgentHost } = await import('./owner')
        const host = await nodeAgentHost()
        if (
          version !== session.conversationVersion.value ||
          branch !== session.branchSelectionVersion ||
          chatId !== session.chatIdentity ||
          mixed !== registeredToolScopes(session.effectiveNodeScope).length > 0
        ) {
          throw new Error('Chat scope changed before the node request')
        }
        return answer(
          await dispatchHostRead(operation, request, {
            grants,
            mixed,
            chatId,
            resolve: (node) => resolveHostReadConnection(host, session, node, signal),
          })
        )
      },
    }
  })
}
