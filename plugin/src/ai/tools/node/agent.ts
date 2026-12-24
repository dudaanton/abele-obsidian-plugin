import { nodeScopeDisplayNames, nodeScopeTitle } from './scopeNames'
import { t } from '@/i18n'
import * as protocol from '@abele/node-protocol'
import { responseSchema } from '@abele/channel-protocol'
import { z } from 'zod'
import type { AgentTool, AgentToolResult } from '../../client'
import { NodeMutationStore, nodeMutationKey, type NodeMutationRecord } from './mutations'
import { NodeAccessRefusalError } from './accessRefusal'
import { nodeTargetId, coversNodeScope } from '../../nodeScope'
import {
  NODE_EDIT_TOOLS,
  NODE_FILE_OPERATIONS,
  NODE_MUTATION_TOOLS,
  GIVE_ACCESS,
  CHOOSE_TARGET,
  NO_NODE_ACCESS,
  nodeToolDescription,
  resolveNodeTarget,
} from './guidance'
import {
  answer,
  type NodeAgentHostFactory,
  type NodePlace,
  NodeReadPages,
  NodeToolCall,
  text,
} from './call'
import { nodePathMethod, supportsCapability } from './nodePath'
import { completeTarget, fileSchema, mutationArguments, targetOf } from './arguments'
import {
  chooseOnlyTarget,
  listFolders,
  listNodes,
  listWorktrees,
  validateNodeTarget,
} from './catalogue'
import { recoverManagerAction, runManagerAction } from './managerActions'
import {
  contentHash,
  gitTool,
  listFilesTool,
  nodeReader,
  readFileTool,
  requestedPath,
  searchTool,
} from './reads'
export type { NodeAgentConnection, NodeAgentHost, NodeAgentHostFactory } from './call'
export { NODE_EDIT_TOOLS, NODE_FILE_OPERATIONS, NODE_MUTATION_TOOLS } from './guidance'
export const NODE_MANAGER_TOOLS = ['node_git_commit', 'node_worktree_remove']
export const NODE_AGENT_TOOL_NAMES = [
  'node_nodes',
  'node_folders',
  'list_node_worktrees',
  'node_ls',
  'node_read',
  ...NODE_MUTATION_TOOLS,
  'node_search',
  'node_git_status',
  'node_git_diff',
  'node_git_branches',
  'node_git_log',
  'node_git_blame',
  'node_worktree_switch',
  ...NODE_MANAGER_TOOLS,
]
function pendingMutation(
  record: NodeMutationRecord,
  state: 'pending' | 'outcome_unknown'
): AgentToolResult {
  return answer(
    `Node mutation outcome is ${state}. Operation ID: ${record.operation_id}. Retry the exact request with operation_id ${record.operation_id}; never create a replacement operation.`,
    { operation_id: record.operation_id, state }
  )
}
/** Core tool logic. The Obsidian adapter supplies local approvals and authenticated clients. */
export function createNodeAgentTools(factory: NodeAgentHostFactory): AgentTool[] {
  const pages = new NodeReadPages(factory)
  return NODE_AGENT_TOOL_NAMES.map((name) => ({
    name,
    label:
      name === 'node_git_commit'
        ? t('streamB.commit.82a9c4')
        : name === 'node_worktree_remove'
          ? t('streamB.deleteTheWorktree.ca8a5f')
          : name.replaceAll('_', ' '),
    category: 'Node files',
    description: nodeToolDescription(name),
    parameters: {
      type: 'object',
      properties: {
        ...Object.fromEntries(
          [
            'node',
            'project',
            'workspace',
            'path',
            'from',
            'to',
            'text',
            'old_text',
            'new_text',
            'query',
            'glob',
            'mode',
            'ref',
            'base',
            'cursor',
            'operation_id',
            'expected_head',
            'expected_observation_id',
            'message',
          ].map((key) => [key, { type: 'string' }])
        ),
        expected_content_id: { type: ['string', 'null'] },
        target_kind: { type: 'string', enum: ['workspace', 'worktree'] },
        case_sensitive: { type: 'boolean' },
        include_ignored: { type: 'boolean' },
        start: { type: 'integer', minimum: 1 },
        count: { type: 'integer', minimum: 1, maximum: 1500 },
        offset: {
          type: 'integer',
          minimum: 1,
          description: 'First line to read (1-based); alias for start_line.',
        },
        limit: {
          type: 'integer',
          minimum: 1,
          description: 'Maximum lines to read from offset/start_line.',
        },
        start_line: { type: 'integer', minimum: 1 },
        end_line: { type: 'integer', minimum: 1 },
      },
      additionalProperties: false,
      ...(name === 'node_write' ? { required: ['path', 'expected_content_id', 'text'] } : {}),
    },
    execute: async (_id, raw, signal, ctx) => {
      const session = ctx?.session
      if (!session) throw new Error('An executing Obsidian chat is required')
      const params = structuredClone(raw)
      if (name === 'node_write') z.string().parse(params.text)
      signal?.throwIfAborted()
      pages.dropExpired()
      const cursor = text(params, 'cursor')
      if (cursor) {
        if (NODE_MUTATION_TOOLS.includes(name) || name === 'node_worktree_switch')
          throw new Error('Mutations cannot use a read cursor')
        return pages.resume(cursor, session, name)
      }
      const host = await factory()
      completeTarget(session, host, params)
      const call = new NodeToolCall(name, _id, params, session, host, ctx, signal, pages)
      const { scopes, admittedConnection, guard, safe } = call
      if (name === 'node_nodes') return listNodes(call)
      if (name === 'node_folders') return listFolders(call)
      if (name === 'list_node_worktrees') return listWorktrees(call)
      await chooseOnlyTarget(call)
      if (!params.workspace) {
        if (!scopes.length)
          throw new NodeAccessRefusalError(NO_NODE_ACCESS, {
            kind: 'no-access',
            node_id: text(params, 'node'),
          })
        throw new Error(`Choose a worktree or folder. ${CHOOSE_TARGET}`)
      }
      const target = targetOf(session, params)
      target.node_id = host.nodeId?.(target.node_id) ?? target.node_id
      let mutation:
        | { store: NodeMutationStore; key: string; chat: string; retry?: NodeMutationRecord }
        | undefined
      if (NODE_MUTATION_TOOLS.includes(name)) {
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
          _id,
          typeof params.operation_id === 'string' ? params.operation_id : undefined
        )
        mutation = { store, key, chat, retry }
        if (retry && (!candidate.client.connected || candidate.principal() !== retry.principal))
          return pendingMutation(retry, 'outcome_unknown')
      }
      const wanted = {
        project_id: target.project_id,
        target: target.target,
        ...(NODE_MUTATION_TOOLS.includes(name) ? { access: 'edit' as const } : {}),
      }
      const connection = await admittedConnection(target.node_id, wanted),
        client = connection.client
      if (NODE_MANAGER_TOOLS.includes(name)) {
        const recovered = await recoverManagerAction(call, connection, target)
        if (recovered) return recovered
      }
      const writes =
        NODE_MUTATION_TOOLS.includes(name) ||
        NODE_MANAGER_TOOLS.includes(name) ||
        name === 'node_worktree_switch'
      const ordinarilyCovered = host.ledger
        .approvedEntries(session, target.node_id, connection.principal())
        .some((entry) => coversNodeScope(entry, target, 'read'))
      if (!writes && !ordinarilyCovered)
        call.childReadGuard = await host.childReadGuard?.(session, target)
      // The node is asked about a folder only once this chat may reach it.
      if (
        !call.childReadGuard &&
        !host.ledger
          .approvedEntries(session, target.node_id, connection.principal())
          .some((entry) => entry.kind === 'node' || entry.project_id === target.project_id)
      )
        throw new NodeAccessRefusalError(
          `Folder ${nodeScopeTitle(await nodeScopeDisplayNames(target, host))} is not in this chat's node access. ${CHOOSE_TARGET} ${GIVE_ACCESS}`,
          { kind: 'no-access', node_id: target.node_id, ...wanted }
        )
      await safe(() => resolveNodeTarget(client, target, scopes, guard))
      if (['node_read', ...NODE_MUTATION_TOOLS].includes(name)) ctx?.onNodeFileTarget?.(target)
      const id = nodeTargetId(target.target),
        git = target.target.kind === 'worktree'
      const access = NODE_MUTATION_TOOLS.includes(name) ? 'edit' : 'read'
      if (!call.childReadGuard)
        call.require(
          host.ledger.guard(
            session,
            target,
            connection.principal(),
            NODE_MANAGER_TOOLS.includes(name) ? 'run' : access
          )
        )
      // This chat's current selection is captured, never read from a human tab.
      const selection = JSON.stringify(session.overrides.value.nodeTarget)
      call.require(() => {
        if (JSON.stringify(session.overrides.value.nodeTarget) !== selection)
          throw new Error('Chat node target changed during the operation')
      })
      await safe(() => validateNodeTarget(client, target, guard))
      const place: NodePlace = { target, connection, client, id, git }
      if (NODE_MANAGER_TOOLS.includes(name)) return runManagerAction(call, place)
      const repo = client.repository
      const path = await requestedPath(call, place)
      const reader = nodeReader(call, place)
      const { read } = reader
      if (name === 'node_worktree_switch') {
        if (!git) throw new Error('Only Git worktrees can be switched')
        const prior = session.overrides.value.nodeTarget
        if (prior && (prior.node_id !== target.node_id || prior.project_id !== target.project_id))
          throw new Error('Switch only inside the currently selected registered folder')
        const entry = (
          await reader.paged((cursor) =>
            client.repository.worktrees({ project_id: target.project_id, cursor })
          )
        ).entries.find((entry) => entry.worktree_id === id)
        if (!entry || entry.availability !== 'available') throw new Error('Worktree is unavailable')
        guard()
        session.overrides.value = { ...session.overrides.value, nodeTarget: target }
        session.noteNodeWorktreeSwitch(entry.branch ?? entry.path_label)
        await session.saveForRelease()
        // Selection changed deliberately; permission did not.
        return answer({ state: 'switched', target })
      }
      if (name === 'node_read') return readFileTool(call, reader, path)
      if (name === 'node_ls') return listFilesTool(call, place, reader, path)
      if (name === 'node_search') return searchTool(call, place, reader, path)
      if (name.startsWith('node_git_')) return gitTool(call, place, reader, path)
      if (NODE_MUTATION_TOOLS.includes(name)) {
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
        if (!mutation) throw new Error('Node mutation context is missing')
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
                : await client.writeFile(
                    record.request.params as protocol.FileWrite,
                    record.operation_id
                  )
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
                ...(result.state === 'saved'
                  ? { diff: { old: record.before, new: record.after } }
                  : {}),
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
            console.debug(
              '[Abele node tools] Retained uncertain mutation',
              record.operation_id,
              error
            )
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
            call_id: _id,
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
          const method =
            name === 'node_mv' ? 'fileMove' : name === 'node_cp' ? 'fileCopy' : 'fileRemove'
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
            throw new Error(
              'Edit text must match exactly; node_edit requires one unique occurrence'
            )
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
      throw new Error('Unsupported node tool')
    },
  }))
}
