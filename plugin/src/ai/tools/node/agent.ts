import { nodeScopeDisplayNames, nodeScopeTitle } from './scopeNames'
import { t } from '@/i18n'
import { agentText } from '@/i18n/streamBText'
import { z } from 'zod'
import type { AgentTool } from '../../client'
import { NodeAccessRefusalError } from './accessRefusal'
import { nodeTargetId, coversNodeScope } from '../../nodeScope'
import {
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
import { completeTarget, targetOf } from './arguments'
import {
  chooseOnlyTarget,
  listFolders,
  listNodes,
  listWorktrees,
  validateNodeTarget,
} from './catalogue'
import { recoverManagerAction, runManagerAction } from './managerActions'
import {
  gitTool,
  listFilesTool,
  nodeReader,
  readFileTool,
  requestedPath,
  searchTool,
} from './reads'
import { admitMutation, mutateFile } from './fileMutations'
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
      const mutation = NODE_MUTATION_TOOLS.includes(name)
        ? await admitMutation(call, target)
        : undefined
      if (mutation?.unanswered) return mutation.unanswered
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
          .some(
            (entry) =>
              entry.kind === 'node' ||
              ('project_id' in entry && entry.project_id === target.project_id)
          )
      )
        throw new NodeAccessRefusalError(
          `Folder ${nodeScopeTitle(await nodeScopeDisplayNames(target, host, agentText))} is not in this chat's node access. ${CHOOSE_TARGET} ${GIVE_ACCESS}`,
          { kind: 'no-access', node_id: target.node_id, ...wanted }
        )
      const canonicalRoot = await safe(() => resolveNodeTarget(client, target, scopes, guard))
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
      if (!canonicalRoot) await safe(() => validateNodeTarget(client, target, guard))
      const place: NodePlace = { target, connection, client, id, git, canonicalRoot }
      if (NODE_MANAGER_TOOLS.includes(name)) return runManagerAction(call, place)
      const path = await requestedPath(call, place)
      const reader = nodeReader(call, place)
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
        session.editOverrides({ ...session.overrides.value, nodeTarget: target })
        session.noteNodeWorktreeSwitch(entry.branch ?? entry.path_label)
        await session.saveForRelease()
        // Selection changed deliberately; permission did not.
        return answer({ state: 'switched', target })
      }
      if (name === 'node_read') return readFileTool(call, reader, path)
      if (name === 'node_ls') return listFilesTool(call, place, reader, path)
      if (name === 'node_search') return searchTool(call, place, reader, path)
      if (name.startsWith('node_git_')) return gitTool(call, place, reader, path)
      if (mutation) return mutateFile(call, place, mutation, reader, path)
      throw new Error('Unsupported node tool')
    },
  }))
}
