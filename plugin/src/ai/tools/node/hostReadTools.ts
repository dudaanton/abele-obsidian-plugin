import type { ChatSession } from '../../ChatSession'
import type { AgentTool } from '../../client'
import { registeredToolScopes } from '../../nodeScope'
import { GlobalStore } from '@/stores/GlobalStore'
import { answer } from './call'
import { terminalText } from '../../toolLine'
import { attachHostRunControl, hostRunControl } from './hostRunControls'
import type { HostRun } from '@abele/node-protocol'
import { hostCodeLink } from '@/node/hostCodeLink'
import { attachHostApproval, HOST_APPROVAL_KEY, requestHostApproval } from './hostApproval'
import { hostToolDefinitions } from './hostContract'
import {
  dispatchHostCommand,
  dispatchHostMutation,
  dispatchHostRead,
  observeHostRun,
  resolveHostReadConnection,
} from './hostDispatch'
import {
  confirmHostOperation,
  findHostOperation,
  hostOperationId,
  loadHostRuns,
  saveHostRun,
} from './hostOperationStore'

const restoredRuns = new WeakMap<ChatSession, Set<string>>()

export async function restoreHostRuns(session: ChatSession): Promise<void> {
  const chatId = session.chatIdentity
  const version = session.conversationVersion.value
  if (!chatId || session.destroyed) return
  const storage = GlobalStore.getInstance().app
  const rows = session.messages.value.filter(
    (row) => row.toolCallId && row.hostOperation?.kind === 'run' && !row.hostOperation.terminal
  )
  const checkpoints = loadHostRuns(storage, chatId)
  for (const row of rows) {
    const operation = row.hostOperation!
    checkpoints.push({
      call: row.toolCallId!,
      node: operation.node,
      principal: '',
      startedAt: operation.startedAt ?? row.timestamp,
      run: {
        run_id: operation.id,
        cwd: '~',
        state: 'running',
        next: 0,
        exit_code: null,
        signal: null,
        stdout: '',
        stderr: '',
        chunks: [],
        truncated: false,
      },
    })
  }
  if (!checkpoints.length) return
  if ((await session.ensureHostChatId()) !== chatId) return
  const { nodeAgentHost } = await import('./owner')
  const host = await nodeAgentHost()
  const active = () =>
    !session.destroyed &&
    session.chatIdentity === chatId &&
    session.conversationVersion.value === version
  if (!active()) return
  let running = restoredRuns.get(session)
  if (!running) restoredRuns.set(session, (running = new Set()))
  const observations = running
  for (const entry of checkpoints) {
    const matches = (message: import('../../types').ChatMessage) =>
      message.role === 'tool-call' && message.toolCallId === entry.call
    const row = session.messages.value.find(matches)
    if (!row || hostRunControl(row) || observations.has(entry.run.run_id)) continue
    if (entry.principal && host.connection(entry.node, session).principal() !== entry.principal)
      continue
    const connection = resolveHostReadConnection(host, session, entry.node, undefined, active)
    observations.add(entry.run.run_id)
    void observeHostRun(
      connection,
      chatId,
      entry.run,
      (run, stop) => {
        if (!active()) return
        session.updateChatMessage(matches, (message) =>
          hostRunRow(message, run, entry.startedAt, stop)
        )
        if (run.state !== 'running') {
          session.markDirty()
          if (entry.principal) saveHostRun(storage, chatId, { ...entry, run })
          const operation = findHostOperation(storage, chatId, entry.call, entry.node, 'run')
          if (operation) confirmHostOperation(storage, chatId, entry.call, operation)
        }
      },
      undefined,
      true
    )
      .catch((error: unknown) => console.debug('[Abele] Restored host output stopped', error))
      .finally(() => observations.delete(entry.run.run_id))
  }
}

function hostRunRow(
  message: import('../../types').ChatMessage,
  run: HostRun,
  startedAt: number,
  stop: () => Promise<void>
) {
  const output = terminalText(
    run.chunks
      .map(({ text }) => text)
      .join('')
      .slice(-16_384)
  )
  const row = { ...message, hostCommandOutput: output }
  if (run.state === 'running') attachHostRunControl(row, { startedAt, stop })
  else {
    if (row.hostOperation)
      row.hostOperation = {
        ...row.hostOperation,
        terminal: { state: run.state, exitCode: run.exit_code },
      }
    row.toolResult = JSON.stringify({
      state: run.state,
      exit_code: run.exit_code,
      signal: run.signal,
    })
  }
  return row
}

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
          const context = {
            grants,
            mixed,
            chatId,
            signal,
            resolve: (node: string) => {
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
              session.updateChatMessage(
                (message) => message.role === 'tool-call' && message.toolCallId === id,
                (message) => hostRunRow(message, run, startedAt ?? Date.now(), stop)
              )
              if (run.state !== 'running') session.markDirty()
            },
            findOperation(node: string) {
              if (operation === 'status' || operation === 'cancel') return undefined
              const retained = session.allMessages.value.find(
                (message) => message.role === 'tool-call' && message.toolCallId === id
              )?.hostOperation
              if (retained) {
                if (retained.node !== node || retained.kind !== operation)
                  throw new Error('Node operation identity changed')
                return retained.id
              }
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
              const operationId = await hostOperationId(chatId, id)
              if (
                session.destroyed ||
                session.chatIdentity !== chatId ||
                session.conversationVersion.value !== version ||
                session.branchSelectionVersion !== branch
              )
                throw new Error('Chat scope changed before the node request')
              if (operations.findOperation(node))
                throw new Error('Node operation was already retained')
              let retained = false
              session.updateChatMessage(
                (message) => message.role === 'tool-call' && message.toolCallId === id,
                (message) => {
                  retained = true
                  return {
                    ...message,
                    hostOperation: {
                      id: operationId,
                      node,
                      kind: operation,
                      ...(operation === 'run' && typeof request.command === 'string'
                        ? { title: request.command, startedAt: Date.now() }
                        : {}),
                    },
                  }
                }
              )
              if (!retained) throw new Error('The node tool call is no longer in this chat')
              session.markDirty()
              await session.flush(false)
              if (session.persistFailed)
                throw new Error('Could not save the node operation in this chat')
              return operationId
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
