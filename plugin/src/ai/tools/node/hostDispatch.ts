import type { HostClient } from '@abele/node-client'
import type { NodeScopeChat, NodeScopeEntry } from '../../nodeScope'
import type { NodeAgentHost } from './call'
import { hostToolSchemas } from './hostContract'

type ReadOperation = 'ls' | 'read' | 'search'

interface HostReadContext {
  grants: readonly NodeScopeEntry[]
  mixed: boolean
  chatId: string
  resolve(node: string): {
    client: Pick<HostClient, 'call'>
    check(): void
    cwd?: string
  }
}

export function resolveHostReadConnection(
  host: NodeAgentHost,
  chat: NodeScopeChat,
  node: string,
  signal?: AbortSignal
) {
  const connection = host.connection(node, chat)
  const principal = connection.principal()
  const generation = connection.authorizationGeneration
  const client = connection.client
  const scopeGuard = host.ledger.guardHost(chat, node, principal)
  return {
    client: client.host,
    check() {
      signal?.throwIfAborted()
      scopeGuard()
      const current = host.connection(node, chat)
      if (
        current.client !== client ||
        current.principal() !== principal ||
        current.authorizationGeneration !== generation
      ) {
        throw new Error('Node connection changed')
      }
      if (!client.connected) throw new Error('Node is offline')
      if (!client.hostDescription) throw new Error('Update the node')
    },
  }
}

export async function dispatchHostRead(
  operation: ReadOperation,
  raw: unknown,
  context: HostReadContext
) {
  const { node, cwd, ...params } = hostToolSchemas[operation].parse(raw)
  const granted = new Set(
    context.grants.filter((entry) => entry.kind === 'host').map((entry) => entry.node_id)
  )
  const selected = node ?? (!context.mixed && granted.size === 1 ? [...granted][0] : undefined)
  if (!selected || !granted.has(selected)) {
    throw new Error('Choose a node by its stable ID from the whole-computer grants')
  }

  const connection = context.resolve(selected)
  const request = { ...params, chat_id: context.chatId, cwd: cwd ?? connection.cwd ?? '~' }
  connection.check()
  const result = await connection.client.call(`host.v1.${operation}`, request)
  connection.check()
  return result
}
