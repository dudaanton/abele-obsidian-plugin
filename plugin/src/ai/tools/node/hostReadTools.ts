import type { ChatSession } from '../../ChatSession'
import type { AgentTool } from '../../client'
import { registeredToolScopes } from '../../nodeScope'
import { GlobalStore } from '@/stores/GlobalStore'
import { answer } from './call'
import { terminalText } from '../../toolLine'
import { attachHostRunControl } from './hostRunControls'
import { hostCodeLink } from '@/node/hostCodeLink'
import { attachHostApproval, HOST_APPROVAL_KEY, requestHostApproval } from './hostApproval'
import { hostToolDefinitions } from './hostContract'
import {
  dispatchHostCommand,
  dispatchHostMutation,
  dispatchHostRead,
  resolveHostReadConnection,
} from './hostDispatch'
import {
  confirmHostOperation,
  findHostOperation,
  reserveHostOperation,
  saveHostRun,
} from './hostOperationStore'

export function createHostTools(session: ChatSession): AgentTool[] {
  const grants = session.effectiveNodeScope
  if (session.kind === 'run' || !grants.some((entry) => entry.kind === 'host')) return []
  const mixed = registeredToolScopes(grants).length > 0
  const definitions = hostToolDefinitions(mixed)
  return (['ls', 'read', 'search', 'write', 'edit', 'run', 'status', 'cancel'] as const).map(
    (operation) => {
      const suffix =
        operation === 'run' || operation === 'status' || operation === 'cancel'
          ? `command_${operation}`
          : operation
      const name = `${mixed ? 'host' : 'node'}_${suffix}`
      const definition = definitions.find((tool) => tool.name === name)!
      return {
        ...definition,
        label: definition.description,
        permissionKey: HOST_APPROVAL_KEY,
        async execute(id, args, signal) {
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
          let runAuthority: { node: string; principal: string } | undefined
          const context = {
            grants,
            mixed,
            chatId,
            signal,
            resolve: (node: string) => {
              if (operation === 'run')
                runAuthority = { node, principal: host.connection(node, session).principal() }
              const connection = resolveHostReadConnection(
                host,
                session,
                node,
                operation === 'run' ? undefined : signal,
                () => !session.destroyed
              )
              return {
                ...connection,
                check() {
                  if (session.destroyed) throw new Error('Chat closed before the node request')
                  connection.check()
                },
              }
            },
          }
          const fileAnswer = <Value>(result: Value) => {
            const node =
              typeof request.node === 'string'
                ? request.node
                : grants.find((entry) => entry.kind === 'host')?.node_id
            if (
              node &&
              result &&
              typeof result === 'object' &&
              'path' in result &&
              typeof result.path === 'string'
            ) {
              const link = hostCodeLink({ node, path: result.path })
              const hostFileChange =
                (operation === 'write' || operation === 'edit') &&
                'change_id' in result &&
                typeof result.change_id === 'string'
                  ? { node, path: result.path, changeId: result.change_id }
                  : undefined
              session.updateChatMessage(
                (message) => message.role === 'tool-call' && message.toolCallId === id,
                (message) => ({
                  ...message,
                  toolPaths: [link],
                  ...(hostFileChange ? { hostFileChange } : {}),
                })
              )
              return answer({ ...result, link })
            }
            return answer(result)
          }
          if (operation === 'ls' || operation === 'read' || operation === 'search') {
            const result = await dispatchHostRead(operation, request, context)
            return operation === 'read' ? fileAnswer(result) : answer(result)
          }
          const review = async (text: string, proposedText?: string) => {
            if (!signal || session.automaticTurn) throw new Error('approval_required')
            const matches = (message: import('../../types').ChatMessage) =>
              message.role === 'tool-call' && message.toolCallId === id
            try {
              return await requestHostApproval(
                text,
                signal,
                (approval) => {
                  let published = false
                  session.updateChatMessage(matches, (message) => {
                    const row = { ...message }
                    attachHostApproval(row, approval)
                    published = true
                    return row
                  })
                  return published
                },
                proposedText
              )
            } finally {
              session.updateChatMessage(matches, (message) => ({ ...message }))
            }
          }
          let startedAt: number | undefined
          const operations = {
            ...context,
            get mode(): 'ask' | 'bypass' {
              return session.permissionMode.value === 'allow-all' ? 'bypass' : 'ask'
            },
            approve: (
              node: string,
              preview: { path: string; cwd: string; diff: string },
              proposedText?: string
            ) =>
              review([node, preview.cwd, preview.path, '', preview.diff].join('\n'), proposedText),
            approveCommand: (
              node: string,
              preview: { cwd: string; shell: string; command: string; justification?: string }
            ) =>
              review(
                [node, preview.cwd, preview.shell, preview.justification, '', preview.command]
                  .filter((line) => line !== undefined)
                  .join('\n')
              ),
            onOutput(run: import('@abele/node-protocol').HostRun, stop: () => Promise<void>) {
              startedAt ??= Date.now()
              if (runAuthority) {
                try {
                  saveHostRun(GlobalStore.getInstance().app, chatId, {
                    ...runAuthority,
                    call: id,
                    startedAt,
                    run,
                  })
                } catch (error) {
                  console.debug('[Abele] Could not retain host command progress', error)
                }
              }
              const output = terminalText(
                run.chunks
                  .map(({ text }) => text)
                  .join('')
                  .slice(-16_384)
              )
              session.updateChatMessage(
                (message) => message.role === 'tool-call' && message.toolCallId === id,
                (message) => {
                  const row = { ...message, hostCommandOutput: output }
                  if (run.state === 'running') {
                    attachHostRunControl(row, { startedAt: startedAt ?? Date.now(), stop })
                  }
                  return row
                }
              )
            },
            findOperation(node: string) {
              if (operation === 'status' || operation === 'cancel') return undefined
              return findHostOperation(GlobalStore.getInstance().app, chatId, id, node, operation)
            },
            confirmOperation(operationId: string) {
              try {
                confirmHostOperation(GlobalStore.getInstance().app, chatId, id, operationId)
              } catch (error) {
                console.debug('[Abele] Could not retire a confirmed host operation', error)
              }
            },
            async retainOperation(node: string) {
              if (operation === 'status' || operation === 'cancel')
                throw new Error('Unexpected operation')
              const stored = reserveHostOperation(
                GlobalStore.getInstance().app,
                chatId,
                id,
                node,
                operation
              )
              if (stored.repeated) throw new Error('Node operation was already retained')
              return stored.id
            },
          }
          return operation === 'write' || operation === 'edit'
            ? fileAnswer(await dispatchHostMutation(operation, request, operations))
            : answer(await dispatchHostCommand(operation, request, operations))
        },
      }
    }
  )
}
