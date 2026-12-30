import type { ChatSession } from '../../ChatSession'
import type { AgentTool } from '../../client'
import { registeredToolScopes } from '../../nodeScope'
import { t } from '@/i18n'
import { answer } from './call'
import { terminalText } from '../../toolLine'
import {
  attachHostRunObservation,
  hostRunObservation,
  interruptedHostResult,
} from './hostRunControls'
import type { HostRun } from '@abele/node-protocol'
import { hostCodeLink } from '@/node/hostCodeLink'
import { attachHostApproval, HOST_APPROVAL_KEY, requestHostApproval } from './hostApproval'
import { hostToolDefinitions } from './hostContract'
import {
  dispatchHostCommand,
  dispatchHostMutation,
  dispatchHostRead,
  observeSavedHostRun,
  hostBackoff,
  resolveHostReadConnection,
} from './hostDispatch'
import { activeHostRuns, findHostOperation, hostOperationId } from './hostOperationStore'

type RunObservation = Parameters<typeof attachHostRunObservation>[1]
const followers = new WeakMap<ChatSession, Map<string, { observation?: RunObservation }>>()
function hostFollowers(session: ChatSession) {
  let map = followers.get(session)
  if (!map) followers.set(session, (map = new Map()))
  return map
}
const followerKey = (chat: string, operation: string) => JSON.stringify([chat, operation])

export async function connectHostChatNodes(
  session: ChatSession,
  registerCleanup?: (cleanup: () => void) => void
): Promise<void> {
  const { nodeAgentHost } = await import('./owner')
  const host = await nodeAgentHost()
  if (session.destroyed) return
  let approved = false
  for (const node of new Set(
    session.effectiveNodeScope.flatMap((entry) => (entry.kind === 'host' ? [entry.node_id] : []))
  )) {
    try {
      const connection = host.connection(node, session)
      if (
        host.ledger
          .approvedEntries(session, node, connection.principal())
          .some((entry) => entry.kind === 'host')
      ) {
        approved = true
        const unsubscribe = connection.onConnected?.(() => {
          if (session.transcript.navigationIndex.value?.hasHostRuns)
            void restoreHostRuns(session).catch((error: unknown) =>
              console.debug('[Abele] Could not restore host command controls', error)
            )
        })
        if (unsubscribe) {
          if (registerCleanup) registerCleanup(unsubscribe)
          else unsubscribe()
        }
        connection.requestConnect?.()
      }
    } catch (error) {
      console.debug('[Abele] Host node connection unavailable', error)
    }
  }
  if (approved) await restoreHostRuns(session)
}

type RunRetry = { key: string; wait: ReturnType<typeof hostBackoff>; stop?: AbortSignal }
const pendingRetries = new WeakMap<ChatSession, Set<string>>()

function scheduleHostRestore(session: ChatSession, retry: RunRetry) {
  let pending = pendingRetries.get(session)
  if (!pending) pendingRetries.set(session, (pending = new Set()))
  if (pending.has(retry.key) || session.destroyed) return
  const scheduled = pending
  scheduled.add(retry.key)
  void Promise.resolve()
    .then(() => retry.wait(retry.stop))
    .then(() => {
      scheduled.delete(retry.key)
      return restoreHostRuns(session, retry)
    })
    .catch((error: unknown) => {
      scheduled.delete(retry.key)
      if (!session.destroyed) console.debug('[Abele] Could not retry host observation', error)
    })
}

export async function restoreHostRuns(session: ChatSession, retry?: RunRetry): Promise<void> {
  const chatId = session.chatIdentity
  const active = () => !session.destroyed && session.chatIdentity === chatId
  const observations = hostFollowers(session)
  const retained = session.allMessages?.value
  const keys =
    retained && chatId
      ? new Set(activeHostRuns(retained).map((row) => followerKey(chatId, row.hostOperation.id)))
      : undefined
  for (const key of observations.keys()) {
    if (!chatId || (keys && !keys.has(key))) observations.delete(key)
  }
  const rows = activeHostRuns(session.messages.value)
  if (!chatId || !active() || !rows.length) return
  const { nodeAgentHost } = await import('./owner')
  const host = await nodeAgentHost()
  if (!active()) return
  for (const row of rows) {
    if (hostRunObservation(row)?.state) continue
    const { id, node, startedAt = row.timestamp } = row.hostOperation
    const key = followerKey(chatId, id)
    if (retry && retry.key !== key) continue
    if (pendingRetries.get(session)?.has(key)) continue
    const existing = observations.get(key)
    if (existing) {
      if (existing.observation) attachHostRunObservation(row, existing.observation)
      continue
    }
    const follower: { observation?: RunObservation } = {}
    observations.set(key, follower)
    const following = () => active() && observations.get(key) === follower
    const publish = (observation: RunObservation) => {
      follower.observation = observation
      if (!following()) return
      const current = (session.allMessages?.value ?? session.messages.value).find(
        (message) => message.hostOperation?.id === id
      )
      if (current) attachHostRunObservation(current, observation)
    }
    if (!row.hostOperation.runId) publish({ result: t('streamB.runSummary.start.running') })
    let authorized = false
    void Promise.resolve()
      .then(() => {
        const connection = resolveHostReadConnection(
          host,
          session,
          node,
          undefined,
          following,
          true
        )
        authorized = true
        return observeSavedHostRun(
          connection,
          chatId,
          row.hostOperation,
          (run, stop, offline) => publish(hostRunView(run, startedAt, stop, offline)),
          undefined,
          session.hostRunSignal,
          retry?.stop
        )
      })
      .catch((error: unknown) => {
        if (!following()) return
        publish({
          result: error instanceof Error ? error.message : String(error),
        })
        observations.delete(key)
        if (
          authorized &&
          row.hostOperation.runId &&
          host.connection(node, session).client.connected &&
          host.ledger
            .approvedEntries(session, node, host.connection(node, session).principal())
            .some((entry) => entry.kind === 'host')
        )
          scheduleHostRestore(session, retry ?? { key, wait: hostBackoff(session.hostRunSignal) })
      })
      .finally(() => {
        if (observations.get(key) === follower) observations.delete(key)
      })
  }
}

function hostRunView(
  run: HostRun,
  startedAt: number,
  stop: () => Promise<void>,
  offline?: boolean
): RunObservation {
  const output = terminalText(
    run.chunks
      .map(({ text }) => text)
      .join('')
      .slice(-16_384)
  )
  return {
    output,
    startedAt,
    ...(run.state === 'running'
      ? offline
        ? { offline: true }
        : { control: { startedAt, stop } }
      : {
          finishedAt: Date.now(),
          state: run.state,
          exitCode: run.exit_code,
          result: JSON.stringify({
            state: run.state,
            exit_code: run.exit_code,
            signal: run.signal,
          }),
        }),
  }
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
      const definition = definitions.find((tool) => tool.name === name)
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
          let startingNode: { id: string; principal: string } | undefined
          const context = {
            grants,
            mixed,
            chatId,
            signal,
            lifetime: session.hostRunSignal,
            resolve: (node: string) => {
              if (operation === 'run' || operation === 'write' || operation === 'edit')
                startingNode = { id: node, principal: host.connection(node, session).principal() }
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
            receiptConnection: (node: string) => {
              if (host.connection(node, session).principal() !== startingNode?.principal)
                throw new Error('Node connection changed identity')
              return resolveHostReadConnection(
                host,
                session,
                node,
                undefined,
                () => !session.destroyed && session.chatIdentity === chatId,
                true
              )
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
              if (hostFileChange) session.markDirty()
              return answer({ ...result, link })
            }
            return answer(result)
          }
          if (operation === 'ls' || operation === 'read' || operation === 'search') {
            const result = await dispatchHostRead(operation, request, context)
            return operation === 'read' ? fileAnswer(result) : answer(result)
          }
          const review = async (
            text: string,
            proposedText?: string,
            file?: { path: string; cwd: string; old: string; new: string; node: string }
          ) => {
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
                proposedText,
                file
              )
            } finally {
              session.updateChatMessage(matches, (message) => ({ ...message }))
            }
          }
          let startedAt: number | undefined
          let owned: { key: string; entry: { observation?: RunObservation } } | undefined
          const claimObservation = (operation: string) => {
            const map = hostFollowers(session)
            const key = followerKey(chatId, operation)
            if (owned?.key === key && map.get(key) === owned.entry) return true
            if (map.has(key)) return false
            const entry = {}
            map.set(key, entry)
            owned = { key, entry }
            return true
          }
          const releaseObservation = (error: unknown) => {
            if (!owned || hostFollowers(session).get(owned.key) !== owned.entry) return
            hostFollowers(session).delete(owned.key)
            const row = session.allMessages.value.find(
              (message) =>
                message.toolCallId === id &&
                message.hostOperation &&
                followerKey(chatId, message.hostOperation.id) === owned?.key
            )
            if (
              row &&
              !row.hostOperation?.terminal &&
              !session.destroyed &&
              session.chatIdentity === chatId
            ) {
              attachHostRunObservation(row, {
                result: error instanceof Error ? error.message : String(error),
              })
              scheduleHostRestore(session, {
                key: owned.key,
                wait: hostBackoff(session.hostRunSignal),
                stop: signal,
              })
            }
          }
          const operations = {
            ...context,
            get mode(): 'ask' | 'bypass' {
              return session.permissionMode.value === 'allow-all' ? 'bypass' : 'ask'
            },
            approve: (
              node: string,
              preview: { path: string; cwd: string; diff_truncated: boolean },
              diff: { old: string; new: string }
            ) =>
              review('', preview.diff_truncated ? diff.new : undefined, {
                path: preview.path,
                cwd: preview.cwd,
                node,
                ...diff,
              }),
            approveCommand: (
              node: string,
              preview: { cwd: string; shell: string; command: string; justification?: string }
            ) =>
              review(
                [node, preview.cwd, preview.shell, preview.justification, '', preview.command]
                  .filter((line) => line !== undefined)
                  .join('\n')
              ),
            observeConnection() {
              if (
                !startingNode ||
                host.connection(startingNode.id, session).principal() !== startingNode.principal
              )
                throw new Error('Node connection changed identity')
              return resolveHostReadConnection(
                host,
                session,
                startingNode.id,
                undefined,
                () => !session.destroyed && session.chatIdentity === chatId,
                true
              )
            },
            onLaunch(run: HostRun) {
              session.updateChatMessage(
                (message) => message.role === 'tool-call' && message.toolCallId === id,
                (message) =>
                  message.hostOperation && !message.hostOperation.runId
                    ? { ...message, hostOperation: { ...message.hostOperation, runId: run.run_id } }
                    : message
              )
              session.markDirty()
            },
            onLaunchFailure() {
              session.updateChatMessage(
                (message) => message.role === 'tool-call' && message.toolCallId === id,
                (message) =>
                  message.hostOperation
                    ? {
                        ...message,
                        hostOperation: {
                          ...message.hostOperation,
                          terminal: { state: 'failed', exitCode: null },
                        },
                      }
                    : message
              )
              session.markDirty()
            },
            onOutput(run: HostRun, stop: () => Promise<void>, offline?: boolean) {
              startedAt ??= Date.now()
              const row = session.allMessages.value.find(
                (message) => message.role === 'tool-call' && message.toolCallId === id
              )
              if (!row?.hostOperation) return
              const observation = hostRunView(run, startedAt, stop, offline)
              const followers = hostFollowers(session)
              const key = followerKey(chatId, row.hostOperation.id)
              if (!owned || followers.get(key) !== owned.entry) return
              if (run.state === 'running') owned.entry.observation = observation
              else followers.delete(key)
              attachHostRunObservation(row, observation)
              if (
                signal?.aborted &&
                run.state !== 'running' &&
                !session.destroyed &&
                session.chatIdentity === chatId
              ) {
                session.updateChatMessage(
                  (message) => message.hostOperation?.id === row.hostOperation?.id,
                  (message) =>
                    interruptedHostResult(message, run, observation.finishedAt ?? Date.now())
                )
                session.markDirty()
              }
            },
            claimObservation,
            onObservationFailure: releaseObservation,
            findOperation(node: string) {
              if (operation === 'status' || operation === 'cancel') return undefined
              return findHostOperation(session.allMessages.value, id, node, operation)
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
              if (operation === 'run') claimObservation(operationId)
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
          if (operation === 'write' || operation === 'edit')
            return fileAnswer(await dispatchHostMutation(operation, request, operations))
          const result = await dispatchHostCommand(operation, request, operations).catch(
            (error: unknown) => {
              releaseObservation(error)
              throw error
            }
          )
          return answer(result, operation === 'run' ? { hostRun: result } : undefined)
        },
      }
    }
  )
}
