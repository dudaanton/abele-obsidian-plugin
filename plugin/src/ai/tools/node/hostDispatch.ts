import type { HostClient } from '@abele/node-client'
import type { NodeScopeEntry } from '../../nodeScope'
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
