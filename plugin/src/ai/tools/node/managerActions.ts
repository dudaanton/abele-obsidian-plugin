import * as protocol from '@abele/node-protocol'
import { z } from 'zod'
import { readStore } from '@/node/NodeClientStore'
import type { AgentToolResult } from '../../client'
import { type NodeScopeTarget, nodeTargetId } from '../../nodeScope'
import { answer, type NodeAgentConnection, type NodePlace, type NodeToolCall } from './call'
import { nodeMutationKey } from './mutations'
import { followFolderRun } from '@/node/followFolderRun'
import { terminalText } from '../../toolLine'

// Committing in a worktree and removing one. Each action happens at most once: a repeated call
// gets the receipt of the first, even after its worktree is gone.

const managerOperation = (call: NodeToolCall, target: NodeScopeTarget) => {
  const { name, params, session } = call
  if (!session.nodeScopeIdentity)
    throw new Error('A saved executing chat is required for manager actions')
  const alias = z.string().min(1).max(128).parse(params.operation_id)
  const { operation_id: _alias, ...action } = params
  return nodeMutationKey(session.nodeScopeIdentity, name, { target, alias }, action)
}
// The model retries its alias; the wire identity is private to this chat and action.
const managerReceipt = (params: Record<string, unknown>, value: unknown) =>
  value && typeof value === 'object' && 'operation_id' in value
    ? { ...value, operation_id: params.operation_id }
    : value
const requireCommitTrust = async (
  { safe }: NodeToolCall,
  { client }: NodeAgentConnection,
  target: NodeScopeTarget
) => {
  const project = await safe(() => client.getProject(target.project_id))
  if (project.trust !== 'trusted')
    throw new Error(
      'Project is untrusted. The owner must trust this folder before committing; Git hooks can execute project code.'
    )
}
const requireOwnerApproval = ({ session, ctx }: NodeToolCall) => {
  if (session.permissionMode.value !== 'allow-all' && !(ctx.interactive && ctx.approved))
    throw new Error('Explicit owner approval is required')
}

/** The answer an earlier call with this operation already has, or a retry of exactly it. */
export async function recoverManagerAction(
  call: NodeToolCall,
  connection: NodeAgentConnection,
  target: NodeScopeTarget
): Promise<AgentToolResult | undefined> {
  const { name, params, session, host, safe, retain } = call
  const { client } = connection
  call.require(host.ledger.guard(session, target, connection.principal(), 'run'))
  requireOwnerApproval(call)
  const operation = managerOperation(call, target)
  const method =
    name === 'node_git_commit' ? 'repository.v1.git.commit' : 'repository.v1.worktree.delete'
  const request = {
    worktree_id: nodeTargetId(target.target),
    expected_head: z
      .string()
      .regex(/^[a-f0-9]{40,64}$/)
      .parse(params.expected_head),
    ...(name === 'node_git_commit'
      ? { message: z.string().min(1).max(8192).parse(params.message) }
      : {
          expected_observation_id: z.string().min(1).max(128).parse(params.expected_observation_id),
        }),
  }
  let receipt = await safe(() => client.operationResult?.(operation) ?? Promise.resolve(undefined))
  if (!receipt) {
    const legacy = await safe(
      () =>
        client.operationResult?.(z.string().parse(params.operation_id)) ??
        Promise.resolve(undefined)
    )
    // Pre-namespace receipts have no chat binding. Recover only the exact retained
    // target/action, never submit effects under their installation-wide alias.
    if (
      legacy?.request?.method === method &&
      nodeMutationKey('', name, target, legacy.request.params) ===
        nodeMutationKey('', name, target, request)
    )
      receipt = legacy
  }
  const pending = await safe(() =>
    readStore(client.store, (s) => {
      const legacy = s.outbox.find((entry) => entry.operation_id === params.operation_id)
      if (
        legacy?.method === method &&
        nodeMutationKey('', name, target, legacy.params) ===
          nodeMutationKey('', name, target, request)
      )
        throw new Error(
          'An earlier request with this operation_id is still unresolved. Reconnect and check its result before starting another action.'
        )
      return s.outbox.find((entry) => entry.operation_id === operation)
    })
  )
  const retained = receipt?.request ?? pending
  if (retained) {
    if (
      retained.method !== method ||
      nodeMutationKey('', name, target, retained.params) !==
        nodeMutationKey('', name, target, request)
    )
      throw new Error(
        'idempotency_mismatch: This retry ID was already used with different action arguments. Check the previous result before starting a new action with a new operation_id.'
      )
    if (receipt)
      return retain(
        managerReceipt(
          params,
          receipt.error ? { state: 'failed', error: receipt.error } : receipt.result
        )
      )
    // Retry only the exact retained action. Its target may already be gone;
    // re-resolving it would prevent recovering the original deletion receipt.
    if (name === 'node_git_commit') await requireCommitTrust(call, connection, target)
    return retain(
      managerReceipt(
        params,
        await safe<unknown>(() =>
          name === 'node_git_commit'
            ? client.repository.git.commit(
                protocol.RepositoryGitMethodSchemas['repository.v1.git.commit'].parse(request),
                operation
              )
            : client.nodePath.deleteWorktree(
                protocol.NodePathMethodSchemas['repository.v1.worktree.delete'].parse(request),
                operation
              )
        )
      )
    )
  }
}

export async function runManagerAction(
  call: NodeToolCall,
  { target, connection, client, id, git }: NodePlace
): Promise<AgentToolResult> {
  const { name, params, guard, safe } = call
  const repo = client.repository
  call.require(() => requireOwnerApproval(call))
  requireOwnerApproval(call)
  if (!git) throw new Error('This action requires a Git worktree')
  const operation = managerOperation(call, target)
  const expected_head = z
    .string()
    .regex(/^[a-f0-9]{40,64}$/)
    .parse(params.expected_head)
  if (name === 'node_git_commit') {
    const message = z.string().min(1).max(8192).parse(params.message)
    await requireCommitTrust(call, connection, target)
    const result = await safe(() => {
      const progress = call.ctx.onNodeCommandProgress
      const pending = repo.git.commit({ worktree_id: id, expected_head, message }, operation)
      return client.hostDescription && progress
        ? followFolderRun(pending, client.host, id, operation, guard, (output, stop) =>
            progress(terminalText(output), stop)
          )
        : pending
    })
    console.debug('[Abele node tools] Commit receipt', operation, result.state)
    return answer(managerReceipt(params, result))
  }
  const expected_observation_id = z.string().min(1).max(128).parse(params.expected_observation_id)
  const row = (await repo.worktrees({ project_id: target.project_id, limit: 256 })).entries.find(
    (entry) => entry.worktree_id === id
  )
  guard()
  if (!row || row.kind !== 'managed' || row.dirty !== false || row.locked)
    throw new Error('Only a clean, unlocked managed developer worktree can be removed')
  const result = await safe(() =>
    client.nodePath.deleteWorktree(
      { worktree_id: id, expected_head, expected_observation_id },
      operation
    )
  )
  console.debug('[Abele node tools] Worktree removal receipt', operation, result.state)
  return answer(managerReceipt(params, result))
}
