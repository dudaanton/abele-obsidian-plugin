import * as protocol from '@abele/node-protocol'
import { responseSchema } from '@abele/channel-protocol'
import { z } from 'zod'
import type { AgentToolResult } from '../../client'
import type { NodeScopeTarget } from '../../nodeScope'
import { fileSchema, mutationArguments } from './arguments'
import { answer, type NodePlace, type NodeToolCall, text } from './call'
import { NODE_EDIT_TOOLS, NODE_FILE_OPERATIONS } from './guidance'
import { NodeMutationStore, nodeMutationKey, type NodeMutationRecord } from './mutations'
import { nodePathMethod, supportsCapability } from './nodePath'
import { contentHash, type NodeReader } from './reads'

// Changing files on a node. A change is recorded before it is sent, and one whose outcome is not
// known stays recorded: it is retried as the same operation, never as a new one.

function pendingMutation(
  record: NodeMutationRecord,
  state: 'pending' | 'outcome_unknown'
): AgentToolResult {
  return answer(
    `Node mutation outcome is ${state}. Operation ID: ${record.operation_id}. Retry the exact request with operation_id ${record.operation_id}; never create a replacement operation.`,
    { operation_id: record.operation_id, state }
  )
}

export interface FileMutation {
  store: NodeMutationStore
  key: string
  chat: string
  retry?: NodeMutationRecord
}

/** Finds the operation this call repeats, if any; unanswered when its node cannot say now. */
export async function admitMutation(
  call: NodeToolCall,
  target: NodeScopeTarget
): Promise<FileMutation & { unanswered?: AgentToolResult }> {
  const { name, params, session, host } = call
  if (params.ref || params.base)
    throw new Error('Node writes only operate on current working files')
  const chat = session.nodeScopeIdentity
  if (!chat) throw new Error('A saved executing chat is required for node mutations')
  const candidate = host.connection(target.node_id, session)
  const store = new NodeMutationStore(
    candidate.client.store,
    host.newOperationId ? () => host.newOperationId!(name) : undefined
  )
  const key = nodeMutationKey(chat, name, target, mutationArguments(name, params))
  const retry = await store.find(
    chat,
    key,
    call.callId,
    typeof params.operation_id === 'string' ? params.operation_id : undefined
  )
  const mutation = { store, key, chat, retry }
  if (retry && (!candidate.client.connected || candidate.principal() !== retry.principal))
    return { ...mutation, unanswered: pendingMutation(retry, 'outcome_unknown') }
  return mutation
}

export async function mutateFile(
  call: NodeToolCall,
  { connection, client, id, git }: NodePlace,
  mutation: FileMutation,
  { read }: NodeReader,
  path: string
): Promise<AgentToolResult> {
  const { name, params, session, ctx, guard, safe } = call
  const repo = client.repository
  const permissionGuard = () => {
    const mode = session.permissionMode.value
    const asks = NODE_EDIT_TOOLS.includes(name)
      ? !['allow-edit', 'allow-all'].includes(mode)
      : mode !== 'allow-all'
    if (asks && !(ctx.interactive && ctx.approved))
      throw new Error('Owner file-edit approval is required by this chat permission mode')
  }
  call.require(permissionGuard)
  permissionGuard()
  // Preflight retries too: a local capability refusal has not submitted an RPC.
  if (NODE_FILE_OPERATIONS.includes(name))
    await nodePathMethod(
      client,
      name === 'node_mv' ? 'fileMove' : name === 'node_cp' ? 'fileCopy' : 'fileRemove',
      safe
    )
  const principal = connection.principal()
  const perform = async (record: NodeMutationRecord): Promise<AgentToolResult> => {
    try {
      guard()
      if (record.principal !== principal) return pendingMutation(record, 'outcome_unknown')
      let receipt: unknown
      if (NODE_EDIT_TOOLS.includes(name)) {
        const operation = git
          ? await repo.write(
              record.request.params as protocol.RepositoryParams<'repository.v1.write'>,
              record.operation_id
            )
          : await client.writeFile(record.request.params as protocol.FileWrite, record.operation_id)
        if (operation.operation_id !== record.operation_id)
          throw new Error('Node returned a different operation identity')
        guard()
        receipt = git
          ? await repo.mutationResult(record.operation_id)
          : await client.fileMutationResult(record.operation_id)
        if (receipt === undefined) {
          await mutation!.store.settle(record, 'pending')
          return pendingMutation(record, 'pending')
        }
        const result = git
          ? responseSchema(protocol.RepositoryMutationResultSchema).parse(receipt)
          : responseSchema(protocol.FileMutationResultSchema).parse(receipt)
        const request = record.request.params as {
          path: string
          expected_content_id: string | null
        }
        if (
          result.operation_id !== record.operation_id ||
          result.path !== request.path ||
          result.expected_content_id !== request.expected_content_id ||
          (git
            ? !('worktree_id' in result) || result.worktree_id !== id
            : !('workspace_id' in result) || result.workspace_id !== id)
        )
          throw new Error('Node write receipt does not match the approved operation')
        if (result.state === 'saved' && result.content_id !== contentHash(record.after))
          throw new Error('Saved receipt content does not match the proposed text')
        guard()
        await mutation!.store.settle(record, result.state, result)
        guard()
        console.debug('[Abele node tools] Write receipt', result.operation_id, result.state)
        return answer(result, {
          ...result,
          ...(result.state === 'saved' ? { diff: { old: record.before, new: record.after } } : {}),
        })
      }
      const method =
        name === 'node_mv' ? 'fileMove' : name === 'node_cp' ? 'fileCopy' : 'fileRemove'
      const fn = await nodePathMethod(client, method, safe)
      guard()
      receipt = await fn(record.request.params, record.operation_id)
      guard()
      // NodePathClient validates the shared wire schema; this layer checks effect identity/disposition.
      const result = z.record(z.string(), z.unknown()).parse(receipt)
      const state = z.enum(['applied', 'conflict', 'outcome_unknown']).parse(result.state)
      if (result.operation_id !== record.operation_id)
        throw new Error('Node file-operation receipt does not match the admitted operation')
      await mutation!.store.settle(record, state, result)
      guard()
      return answer(result, {
        ...result,
        ...(state === 'applied' ? { diff: { old: record.before, new: record.after } } : {}),
      })
    } catch (error) {
      console.debug('[Abele node tools] Retained uncertain mutation', record.operation_id, error)
      const known = await Promise.resolve()
        .then(() => client.operationResult(record.operation_id))
        .catch((): undefined => undefined)
      if (known?.error) {
        await mutation.store
          .settle(record, 'rejected', { error: known.error })
          .catch((failure) =>
            console.error(
              '[Abele node tools] Could not retain mutation rejection',
              record.operation_id,
              failure
            )
          )
        return answer(
          { operation_id: record.operation_id, state: 'rejected', error: known.error },
          { operation_id: record.operation_id, state: 'rejected' }
        )
      }
      await mutation.store
        .settle(record, 'outcome_unknown')
        .catch((failure) =>
          console.error(
            '[Abele node tools] Could not retain mutation outcome',
            record.operation_id,
            failure
          )
        )
      return pendingMutation(record, 'outcome_unknown')
    }
  }
  if (mutation.retry) return perform(mutation.retry)
  const reserve = async (
    request: { method: string; params: unknown },
    before: string,
    after: string
  ) => {
    guard()
    return mutation!.store.reserve({
      key: mutation!.key,
      chat_id: mutation!.chat,
      call_id: call.callId,
      principal,
      tool: name as NodeMutationRecord['tool'],
      request,
      before,
      after,
    })
  }
  const sourcePath = fileSchema.parse(
    NODE_FILE_OPERATIONS.includes(name) ? text(params, 'from', path) : path
  )
  const expected = z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .nullable()
    .parse(params.expected_content_id)
  const before =
    name === 'node_write' && expected === null
      ? { text: '', content_id: null }
      : await read(sourcePath)
  if (before.content_id !== expected)
    throw new Error('File content changed; repeat node_read before editing')
  if (NODE_FILE_OPERATIONS.includes(name)) {
    if (!expected) throw new Error('File operations require an exact source content identity')
    const method = name === 'node_mv' ? 'fileMove' : name === 'node_cp' ? 'fileCopy' : 'fileRemove'
    const request = {
      ...(git ? { worktree_id: id } : { workspace_id: id }),
      ...(name === 'node_rm'
        ? { path: sourcePath }
        : { from: sourcePath, to: fileSchema.parse(text(params, 'to')) }),
      expected_content_id: expected,
    }
    // Unsupported actions fail before durable admission, without a shell fallback.
    await nodePathMethod(client, method, safe)
    const suffix = name === 'node_mv' ? 'move' : name === 'node_cp' ? 'copy' : 'remove'
    return perform(
      await reserve(
        { method: `${git ? 'repository.v1' : 'workspace'}.file.${suffix}`, params: request },
        name === 'node_cp' ? '' : before.text,
        name === 'node_rm' ? '' : before.text
      )
    )
  }
  let after = name === 'node_write' ? z.string().parse(params.text) : ''
  if (name !== 'node_write') {
    const old = z.string().min(1).parse(params.old_text),
      replacement = z.string().parse(params.new_text)
    const parts = before.text.split(old),
      count = parts.length - 1
    if (!count || (name === 'node_edit' && count !== 1))
      throw new Error('Edit text must match exactly; node_edit requires one unique occurrence')
    if (before.text.length + count * (replacement.length - old.length) > 2 * 1024 * 1024)
      throw new Error('Edited file exceeds 2 MiB; split the file before editing')
    after = parts.join(replacement)
    if (new TextEncoder().encode(after).byteLength > 2 * 1024 * 1024)
      throw new Error('Edited file exceeds 2 MiB; split the file before editing')
  }
  const useSnippet = name !== 'node_write' && after.length > 32768
  let patch: { old_text: string; new_text: string; all: boolean } | undefined
  if (useSnippet) {
    if (!supportsCapability(await safe(() => client.describe()), 'node_file_snippet_v1'))
      throw new Error(
        'Editing files above 32768 characters requires node_file_snippet_v1; update the node'
      )
    patch = {
      old_text: z
        .string()
        .min(1)
        .max(16384, 'Split the edit into smaller unique snippets')
        .parse(params.old_text),
      new_text: z
        .string()
        .max(16384, 'Split the edit into smaller unique snippets')
        .parse(params.new_text),
      all: name === 'node_replace',
    }
  }
  const request = git
    ? protocol.RepositoryWriteSchema.parse({
        worktree_id: id,
        path: sourcePath,
        expected_content_id: expected,
        text: patch ? '' : after,
        ...(patch ? { patch } : {}),
      })
    : protocol.FileWriteSchema.parse({
        workspace_id: id,
        path: sourcePath,
        expected_content_id: expected,
        text: patch ? '' : after,
        ...(patch ? { patch } : {}),
      })
  return perform(
    await reserve(
      { method: git ? 'repository.v1.write' : 'workspace.write', params: request },
      before.text,
      after
    )
  )
}
