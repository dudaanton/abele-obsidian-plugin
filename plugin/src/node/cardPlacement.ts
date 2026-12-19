import type { ChatMessage } from '@/ai/types'
import type { ChatBlock } from '@/ai/toolRuns'
import { chatRenderCost } from '@/ai/chatRenderCost'
import { canOwnNodeCard } from '@/ai/chatNavigationIndex'
import { nodeCommandIdentity } from './commandIdentity'
import { nodeMutationKey } from '@/ai/tools/node/mutations'

/** Only groups containing a card owner need classification; unrelated archived calls do not. */
function* cardBlocks(
  history: readonly ChatMessage[],
  candidates?: readonly number[]
): Generator<ChatBlock> {
  const groups = chatRenderCost(history, () => false)
  const emitted = new Set<string>()
  for (let cursor = 0; cursor < (candidates?.length ?? history.length); cursor++) {
    const index = candidates?.[cursor] ?? cursor
    const message = history[index]
    if (!message || !canOwnNodeCard(message)) continue
    const block = groups.runAt(index) ?? { kind: 'message' as const, message }
    const id = block.kind === 'run' ? block.id : message.id
    if (emitted.has(id)) continue
    emitted.add(id)
    yield block
  }
}

/** A retry updates the original card instead of appending it under the latest reply. */
export function nodeCardPlacement(
  blocks: readonly (
    | { kind: 'run'; id: string; calls: ChatMessage[] }
    | { kind: 'message'; message: ChatMessage }
  )[],
  history?: readonly ChatMessage[],
  retained?: {
    parentId: string
    operations: readonly {
      nodeIds: string[]
      operation: string
      placementParams?: Record<string, unknown>
    }[]
  },
  candidates?: readonly number[]
): Record<string, string[]> {
  const seen = new Set<string>()
  const placement: Record<string, string[]> = {}
  // Hidden older calls still own their cards; loading history reveals them in place.
  for (const block of history ? cardBlocks(history, candidates) : blocks) {
    const calls = block.kind === 'run' ? block.calls : [block.message]
    const keys: string[] = []
    for (const call of calls) {
      const params = call.toolParams
      const key =
        call.toolName === 'node_delegate' && typeof params?.task_key === 'string'
          ? `task:${params.task_key}`
          : ['node_command_run', 'node_git_integrate'].includes(call.toolName ?? '') &&
              typeof params?.operation_id === 'string'
            ? `operation:${params.operation_id}`
            : undefined
      if (key && !seen.has(key)) {
        seen.add(key)
        keys.push(key)
      }
      if (call.nodeCommandOperation) {
        const operationKey = `operation:${call.nodeCommandOperation}`
        if (!seen.has(operationKey)) {
          seen.add(operationKey)
          keys.push(operationKey)
        }
      }
      // Pre-upgrade waiting calls have no receipt. The retained exact request can
      // prove their wire operation, including a folder inferred at execution time.
      if (
        retained &&
        !call.nodeCommandOperation &&
        !call.nodeCommandRun &&
        typeof params?.operation_id === 'string' &&
        ['node_command_run', 'node_git_integrate'].includes(call.toolName ?? '')
      ) {
        for (const operation of retained.operations) {
          const request = operation.placementParams
          if (
            !request ||
            typeof params.node !== 'string' ||
            !operation.nodeIds.includes(params.node)
          )
            continue
          const matches = Object.entries(params).every(
            ([key, value]) =>
              ['node', 'operation_id', 'justification'].includes(key) ||
              JSON.stringify(value) === JSON.stringify(request[key])
          )
          if (
            !matches ||
            nodeMutationKey(
              retained.parentId,
              call.toolName ?? '',
              params.operation_id,
              request
            ) !== operation.operation
          )
            continue
          const operationKey = `operation:${operation.operation}`
          if (!seen.has(operationKey)) {
            seen.add(operationKey)
            keys.push(operationKey)
          }
        }
      }
      // The model's operation alias differs from the chat-scoped wire identity.
      // Receipts retain the run identity across reloads and command status updates.
      if (
        ['node_command_run', 'node_git_integrate'].includes(call.toolName ?? '') &&
        (call.nodeCommandRun || call.toolResult)
      ) {
        try {
          const receipt: unknown =
            call.nodeCommandRun ??
            nodeCommandIdentity(call.toolName ?? '', {
              content: [{ type: 'text', text: call.toolResult ?? '' }],
            })
          if (
            receipt &&
            typeof receipt === 'object' &&
            'run_id' in receipt &&
            typeof receipt.run_id === 'string' &&
            'session_id' in receipt &&
            typeof receipt.session_id === 'string'
          ) {
            const runKey = `run:${receipt.session_id}:${receipt.run_id}`
            if (!seen.has(runKey)) {
              seen.add(runKey)
              keys.push(runKey)
            }
          }
        } catch {
          // A refused call can have an ordinary text explanation instead of a receipt.
        }
      }
    }
    if (keys.length) placement[block.kind === 'run' ? block.id : block.message.id] = keys
  }
  return placement
}
