import type { HostClient, HostResult } from '@abele/node-client'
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
    shell?: string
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
    shell: client.hostDescription?.shell,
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
  const selected = selectHostNode(node, context)
  const connection = context.resolve(selected)
  const request = { ...params, chat_id: context.chatId, cwd: cwd ?? connection.cwd ?? '~' }
  connection.check()
  const result = await connection.client.call(`host.v1.${operation}`, request)
  connection.check()
  return result
}

function selectHostNode(node: string | undefined, context: HostReadContext) {
  const granted = new Set(
    context.grants.filter((entry) => entry.kind === 'host').map((entry) => entry.node_id)
  )
  const selected = node ?? (!context.mixed && granted.size === 1 ? [...granted][0] : undefined)
  if (!selected || !granted.has(selected)) {
    throw new Error('Choose a node by its stable ID from the whole-computer grants')
  }

  return selected
}

type MutationPreview = Exclude<HostResult<'host.v1.write'>, { change_id: string }>
interface HostOperationContext extends HostReadContext {
  mode: 'ask' | 'bypass'
  findOperation?(node: string): string | undefined
  retainOperation(node: string): Promise<string>
}
async function recoverHostOperation(
  connection: ReturnType<HostReadContext['resolve']>,
  chatId: string,
  opId: string
) {
  connection.check()
  const result = await connection.client.call('host.v1.result', { chat_id: chatId, op_id: opId })
  connection.check()
  if (result.state === 'failed') throw new Error(result.message)
  if (result.state !== 'done') throw new Error(`Node operation outcome is ${result.state}`)
  return result.value
}
interface HostMutationContext extends HostOperationContext {
  approve(node: string, preview: Readonly<MutationPreview>): Promise<boolean>
}

export async function dispatchHostMutation(
  operation: 'write' | 'edit',
  raw: unknown,
  context: HostMutationContext
) {
  const { node, cwd, ...params } = hostToolSchemas[operation].parse(raw)
  const selected = selectHostNode(node, context)
  const connection = context.resolve(selected)
  const prior = context.findOperation?.(selected)
  if (prior) return recoverHostOperation(connection, context.chatId, prior)
  const base = { chat_id: context.chatId, cwd: cwd ?? connection.cwd ?? '~', path: params.path }
  const mode = context.mode
  let preview: MutationPreview | undefined
  if (mode === 'ask') {
    connection.check()
    const result = await connection.client.call(`host.v1.${operation}`, {
      ...params,
      ...base,
      op_id: crypto.randomUUID(),
      dry_run: true,
    })
    connection.check()
    if ('change_id' in result || (operation === 'edit' && result.version === null)) {
      throw new Error('Node returned an invalid mutation preview')
    }
    preview = Object.freeze(result)
    if (!(await context.approve(selected, preview))) throw new Error('Node change was declined')
  }

  connection.check()
  const op_id = await context.retainOperation(selected)
  connection.check()
  if (mode !== context.mode) throw new Error('Node permission mode changed')
  const request = {
    ...base,
    cwd: preview?.cwd ?? base.cwd,
    path: preview?.path ?? base.path,
    op_id,
  }
  const result =
    'text' in params
      ? await connection.client.call('host.v1.write', {
          ...request,
          text: params.text,
          if_version: preview?.version,
        })
      : await connection.client.call('host.v1.edit', {
          ...request,
          old_text: params.old_text,
          new_text: params.new_text,
          if_version: preview?.version ?? undefined,
        })
  connection.check()
  if (!('change_id' in result)) throw new Error('Node did not return a change receipt')
  return result
}

interface HostCommandContext extends HostOperationContext {
  approveCommand(
    node: string,
    preview: Readonly<{ command: string; cwd: string; shell: string; justification?: string }>
  ): Promise<boolean>
}

export async function dispatchHostCommand(
  operation: 'run' | 'status' | 'cancel',
  raw: unknown,
  context: HostCommandContext
) {
  if (operation !== 'run') {
    const { node, ...params } = hostToolSchemas[operation].parse(raw)
    const connection = context.resolve(selectHostNode(node, context))
    connection.check()
    const result = await connection.client.call(`host.v1.${operation}`, {
      ...params,
      chat_id: context.chatId,
    })
    connection.check()
    return result
  }

  const { node, cwd, justification, ...params } = hostToolSchemas.run.parse(raw)
  const selected = selectHostNode(node, context)
  const connection = context.resolve(selected)
  const prior = context.findOperation?.(selected)
  if (prior) return recoverHostOperation(connection, context.chatId, prior)
  const directory = cwd ?? connection.cwd ?? '~'
  const mode = context.mode
  connection.check()
  if (mode === 'ask') {
    if (!connection.shell) throw new Error('Node did not report its command shell')
    const preview = Object.freeze({
      command: params.command,
      cwd: directory,
      shell: connection.shell,
      ...(justification ? { justification } : {}),
    })
    if (!(await context.approveCommand(selected, preview)))
      throw new Error('Node command was declined')
  }
  connection.check()
  const op_id = await context.retainOperation(selected)
  connection.check()
  if (mode !== context.mode) throw new Error('Node permission mode changed')
  const result = await connection.client.call('host.v1.run', {
    ...params,
    cwd: directory,
    chat_id: context.chatId,
    op_id,
  })
  connection.check()
  return result
}
