import type { NodeClient } from '@abele/node-client'
import { agentText } from '@/i18n/streamBText'
import type { AgentToolResult } from '../../client'
import { type NodeScopeTarget, coversNodeScope, nodeTargetId } from '../../nodeScope'
import { NODE_ACCESS_REMOVED, NodeAccessRefusalError } from './accessRefusal'
import { answer, type NodeToolCall, text } from './call'
import { GIVE_ACCESS, NO_NODE_ACCESS } from './guidance'
import { nodeScopeDisplayNames, nodeScopeTitle } from './scopeNames'

// The places a chat may read: its nodes, their folders and worktrees. Each listing shows only
// what the chat's scope covers.

/** Catalogue identity validation is independent of selection and of scope permission. */
export async function validateNodeTarget(
  client: NodeClient,
  target: NodeScopeTarget,
  guard: () => void = () => {}
): Promise<void> {
  guard()
  const project = await client.getProject(target.project_id)
  guard()
  if (target.target.kind === 'workspace') {
    const workspace = await client.getWorkspace(target.target.workspace_id)
    guard()
    if (
      project.repository_path ||
      workspace.project_id !== target.project_id ||
      workspace.kind !== 'root' ||
      workspace.state !== 'ready'
    )
      throw new Error('The selected plain folder is missing or changed identity')
  } else {
    let cursor: string | undefined
    const known: string[] = []
    for (let page = 0; page < 64; page++) {
      guard()
      const result = await client.repository.worktrees({
        project_id: target.project_id,
        cursor,
        limit: 256,
      })
      guard()
      known.push(
        ...result.entries.map(
          (entry) => entry.branch?.replace(/^refs\/heads\//, '') || entry.worktree_id
        )
      )
      const found = result.entries.find(
        (entry) => entry.worktree_id === nodeTargetId(target.target)
      )
      if (found) {
        if (found.project_id !== target.project_id || found.availability !== 'available')
          throw new Error('The selected worktree is missing or unavailable')
        return
      }
      if (!result.cursor) break
      if (result.cursor === cursor) throw new Error('Invalid node catalogue cursor')
      cursor = result.cursor
    }
    throw new NodeAccessRefusalError('The selected worktree is not in this registered project', {
      kind: 'no-worktree',
      node_id: target.node_id,
      project_id: target.project_id,
      wanted: nodeTargetId(target.target),
      known,
    })
  }
}

export async function listNodes(call: NodeToolCall): Promise<AgentToolResult> {
  const { host, session, scopes, admittedConnection, safe, retain } = call
  if (!scopes.length) return answer(NO_NODE_ACCESS)
  const result: unknown[] = []
  let removed = false
  for (const node of host.nodes()) {
    const nodeId = host.nodeId?.(node.id) ?? node.id
    if (!scopes.some((entry) => entry.node_id === nodeId)) continue
    const connection = host.connection(node.id),
      principal = connection.principal(),
      generation = connection.authorizationGeneration
    if (!host.ledger.approvedNode(session, nodeId, principal)) {
      removed = true
      continue
    }
    call.require(host.ledger.guardNode(session, nodeId, principal))
    call.require(() => {
      if (connection.principal() !== principal || connection.authorizationGeneration !== generation)
        throw new Error('Node identity changed')
    })
    if (!connection.client.connected) {
      result.push({ node: nodeId, label: node.label, connected: false })
      continue
    }
    await admittedConnection(nodeId)
    await safe(() => connection.client.describe())
    result.push({ node: nodeId, label: node.label, connected: true })
  }
  if (!result.length)
    return answer(
      removed
        ? NODE_ACCESS_REMOVED
        : 'The nodes this chat may use are not connected on this device. The person connects them from the Node panel.'
    )
  return retain(result)
}

export async function listFolders(call: NodeToolCall): Promise<AgentToolResult> {
  const { host, session, params, admittedConnection, guard, safe, retain } = call
  const requested = text(params, 'node')
  const node = host.nodeId?.(requested) ?? requested,
    connection = await admittedConnection(node),
    result: unknown[] = []
  const scopes = host.ledger.approvedEntries(session, node, connection.principal())
  let after: string | undefined
  for (let page = 0; page < 64; page++) {
    const projects = await safe(() => connection.client.listProjects(after))
    for (const project of projects) {
      if (
        !scopes.some(
          (entry) =>
            entry.node_id === node &&
            (entry.kind === 'node' ||
              ('project_id' in entry && entry.project_id === project.project_id))
        )
      )
        continue
      try {
        const workspaces = []
        let workspaceAfter: string | undefined
        for (let page = 0; page < 64; page++) {
          const batch = await safe(() =>
            connection.client.listWorkspaces(project.project_id, workspaceAfter)
          )
          workspaces.push(
            ...batch.filter((workspace) =>
              scopes.some((entry) =>
                coversNodeScope(
                  entry,
                  {
                    node_id: node,
                    project_id: project.project_id,
                    target: { kind: 'workspace', workspace_id: workspace.workspace_id },
                  },
                  'read'
                )
              )
            )
          )
          if (batch.length < 100) break
          workspaceAfter = batch.at(-1)!.workspace_id
        }
        const worktrees = []
        if (project.repository_path) {
          let cursor: string | undefined
          for (let page = 0; page < 64; page++) {
            const batch = await safe(() =>
              connection.client.repository.worktrees({
                project_id: project.project_id,
                cursor,
              })
            )
            worktrees.push(
              ...batch.entries.filter((entry) =>
                scopes.some((scope) =>
                  coversNodeScope(
                    scope,
                    {
                      node_id: node,
                      project_id: project.project_id,
                      target: { kind: 'worktree', worktree_id: entry.worktree_id },
                    },
                    'read'
                  )
                )
              )
            )
            if (!batch.cursor) break
            if (cursor === batch.cursor) throw new Error('Invalid worktree cursor')
            cursor = batch.cursor
          }
        }
        result.push({
          project: project.project_id,
          label: project.root_path,
          git: !!project.repository_path,
          workspaces: workspaces.map((workspace) => ({
            workspace_id: workspace.workspace_id,
            kind: workspace.kind,
            state: workspace.state,
          })),
          worktrees,
        })
      } catch (error) {
        if (call.childReadGuard) await call.childReadGuard()
        guard()
        const code = (error as { code?: string }).code
        if (code !== 'stale_resource' && code !== 'repository_unavailable') throw error
        result.push({
          project: project.project_id,
          label: project.root_path,
          git: !!project.repository_path,
          missing: true,
          workspaces: [],
          worktrees: [],
        })
      }
    }
    if (projects.length < 100) return retain(result)
    const next = projects.at(-1)!.project_id
    if (next === after) throw new Error('Invalid project cursor')
    after = next
  }
  throw new Error('Node catalogue exceeds bounded listing limit')
}

export async function listWorktrees(call: NodeToolCall): Promise<AgentToolResult> {
  const { host, session, params, admittedConnection, safe, retain } = call
  const selected = session.overrides.value.nodeTarget
  const requested = text(params, 'node', selected?.node_id)
  const node = host.nodeId?.(requested) ?? requested,
    project = text(params, 'project', selected?.project_id)
  const connection = await admittedConnection(node, { project_id: project })
  const scopes = host.ledger.approvedEntries(session, node, connection.principal())
  if (
    !scopes.some(
      (entry) =>
        entry.node_id === node &&
        (entry.kind === 'node' || ('project_id' in entry && entry.project_id === project))
    )
  )
    throw new NodeAccessRefusalError(
      `Folder ${nodeScopeTitle(await nodeScopeDisplayNames({ node_id: node, project_id: project }, host, agentText))} is not in this chat's node access. ${GIVE_ACCESS}`,
      { kind: 'no-access', node_id: node, project_id: project }
    )
  const entries = [],
    omissions: string[] = []
  let cursor: string | undefined,
    incomplete = false
  for (let page = 0; page < 64; page++) {
    const result = await safe(() =>
      connection.client.repository.worktrees({ project_id: project, cursor })
    )
    entries.push(
      ...result.entries.filter((entry) =>
        scopes.some((scope) =>
          coversNodeScope(
            scope,
            {
              node_id: node,
              project_id: project,
              target: { kind: 'worktree', worktree_id: entry.worktree_id },
            },
            'read'
          )
        )
      )
    )
    const broad = scopes.some(
      (entry) =>
        entry.node_id === node &&
        (entry.kind === 'node' || (entry.kind === 'project' && entry.project_id === project))
    )
    if (broad) omissions.push(...result.omissions)
    else if (result.omissions.length && !omissions.length)
      omissions.push('Some unavailable or out-of-scope resources were omitted.')
    incomplete ||= result.incomplete
    if (!result.cursor) return retain({ entries, incomplete, omissions })
    if (cursor === result.cursor) throw new Error('Invalid worktree cursor')
    cursor = result.cursor
  }
  throw new Error('Worktree catalogue exceeds bounded listing limit')
}

/** A folder with exactly one place to work in needs no worktree named. */
export async function chooseOnlyTarget(call: NodeToolCall): Promise<void> {
  const { params, scopes, admittedConnection, safe } = call
  if (
    !params.workspace &&
    params.node &&
    params.project &&
    scopes.some(
      (entry) =>
        entry.node_id === params.node &&
        (entry.kind === 'node' || (entry.kind === 'project' && entry.project_id === params.project))
    )
  ) {
    const connection = await admittedConnection(text(params, 'node'))
    const project = await safe(() => connection.client.getProject(text(params, 'project')))
    const available: { id: string; kind: 'workspace' | 'worktree' }[] = []
    let cursor: string | undefined
    let complete = false
    for (let page = 0; page < 64; page++) {
      if (project.repository_path) {
        const result = await safe(() =>
          connection.client.repository.worktrees({ project_id: project.project_id, cursor })
        )
        available.push(
          ...result.entries
            .filter((e) => e.availability === 'available')
            .map((e) => ({ id: e.worktree_id, kind: 'worktree' as const }))
        )
        if (!result.cursor) {
          complete = !result.incomplete
          break
        }
        if (cursor === result.cursor) throw new Error('Invalid worktree cursor')
        cursor = result.cursor
      } else {
        const result = await safe(() =>
          connection.client.listWorkspaces(project.project_id, cursor)
        )
        available.push(
          ...result
            .filter((e) => e.kind === 'root' && e.state === 'ready')
            .map((e) => ({ id: e.workspace_id, kind: 'workspace' as const }))
        )
        if (result.length < 100) {
          complete = true
          break
        }
        const next = result.at(-1)?.workspace_id
        if (!next) throw new Error('Invalid workspace cursor')
        if (cursor === next) throw new Error('Invalid workspace cursor')
        cursor = next
      }
    }
    if (complete && available.length === 1) {
      params.workspace = available[0].id
      params.target_kind = available[0].kind
    }
  }
}
