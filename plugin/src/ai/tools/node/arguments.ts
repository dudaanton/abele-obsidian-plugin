import * as protocol from '@abele/node-protocol'
import { z } from 'zod'
import {
  type NodeScopeTarget,
  type NodeScopeChat,
  nodeScopeEntries,
  isRegisteredNodeScope,
  nodeTargetId,
  NodeScopeTargetSchema,
} from '../../nodeScope'
import type { ChatSession } from '../../ChatSession'
import { NodeAccessRefusalError } from './accessRefusal'
import { type NodeAgentHost, text } from './call'
import { CHOOSE_TARGET, NODE_FILE_OPERATIONS, NO_NODE_ACCESS } from './guidance'

// What the arguments of a node call mean: the paths and edits they name, and the folder they
// are about when the model named only part of it.

export const pathSchema = protocol.RelativePathSchema.refine(
  (p) => !p.split('/').some((s) => s.toLowerCase() === '.git')
)
export const fileSchema = pathSchema.refine((p) => p.length > 0)
export function mutationArguments(name: string, params: Record<string, unknown>) {
  const path = fileSchema.parse(
    NODE_FILE_OPERATIONS.includes(name)
      ? text(params, 'from', text(params, 'path'))
      : text(params, 'path')
  )
  const expected_content_id = z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .nullable()
    .parse(params.expected_content_id)
  return {
    path,
    expected_content_id,
    ...(name === 'node_write' ? { text: z.string().parse(params.text) } : {}),
    ...(['node_edit', 'node_replace'].includes(name)
      ? {
          old_text: z.string().min(1).parse(params.old_text),
          new_text: z.string().parse(params.new_text),
        }
      : {}),
    ...(['node_mv', 'node_cp'].includes(name) ? { to: fileSchema.parse(text(params, 'to')) } : {}),
  }
}
export const targetOf = (
  session: NodeScopeChat,
  params: Record<string, unknown>
): NodeScopeTarget => {
  if (!params.node && !params.project && !params.workspace) {
    const selected = session.overrides.value.nodeTarget
    if (selected) {
      const parsed = NodeScopeTargetSchema.parse(selected)
      if (!parsed.target) throw new Error('The selected chat node target is missing')
      return { ...parsed, target: parsed.target }
    }
    // A chat given one folder or worktree reads there without naming it.
    const scopes = nodeScopeEntries(session).filter(isRegisteredNodeScope)
    if (!scopes.length)
      throw new NodeAccessRefusalError(NO_NODE_ACCESS, { kind: 'no-access', node_id: '' })
    const [only] = scopes
    if (scopes.length === 1 && only.kind === 'target')
      return { node_id: only.node_id, project_id: only.project_id, target: only.target }
    throw new Error(`This chat may reach more than one folder, so name one. ${CHOOSE_TARGET}`)
  }
  return {
    node_id: text(params, 'node'),
    project_id: text(params, 'project'),
    target:
      z.enum(['workspace', 'worktree']).parse(params.target_kind ?? 'worktree') === 'workspace'
        ? { kind: 'workspace', workspace_id: text(params, 'workspace') }
        : { kind: 'worktree', worktree_id: text(params, 'workspace') },
  }
}

/** Fills in the node, folder and worktree a call left out, when the chat leaves no doubt. */
export function completeTarget(
  session: ChatSession,
  host: NodeAgentHost,
  params: Record<string, unknown>
): void {
  // Resolve display labels only when unambiguous; permission still uses the stable ID.
  const entries = nodeScopeEntries(session).filter(isRegisteredNodeScope)
  const requestedNode = text(params, 'node').trim()
  const nodes = [...new Set(entries.map((entry) => entry.node_id))]
  const selectedTarget = session.overrides.value.nodeTarget
  if (!requestedNode && selectedTarget) params.node = selectedTarget.node_id
  else if (!requestedNode && nodes.length === 1) params.node = nodes[0]
  else if (requestedNode) {
    const matches = host
      .nodes()
      .filter((node) => [node.id, node.node_id, node.label].includes(requestedNode))
    const ids = [
      ...new Set(matches.map((node) => host.nodeId?.(node.id) ?? node.node_id ?? node.id)),
    ]
    params.node = ids.length === 1 ? ids[0] : (host.nodeId?.(requestedNode) ?? requestedNode)
  }
  const candidates = entries.filter((entry) => entry.node_id === params.node)
  const projects = [
    ...new Set(candidates.flatMap((entry) => (entry.kind === 'node' ? [] : [entry.project_id]))),
  ]
  if (!params.project && selectedTarget && selectedTarget.node_id === params.node)
    params.project = selectedTarget.project_id
  else if (!params.project && projects.length === 1) params.project = projects[0]
  if (!params.workspace) {
    const selected = session.overrides.value.nodeTarget
    const targets = candidates.filter(
      (entry) => entry.kind === 'target' && entry.project_id === params.project
    )
    const target =
      selected && selected.node_id === params.node && selected.project_id === params.project
        ? selected.target
        : targets.length === 1 && targets[0].kind === 'target'
          ? targets[0].target
          : undefined
    if (target) {
      params.workspace = nodeTargetId(target)
      params.target_kind = target.kind
    }
  }
}
