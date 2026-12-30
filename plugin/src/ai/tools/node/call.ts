import type { NodeClient } from '@abele/node-client'
import { z } from 'zod'
import type { AgentToolResult } from '../../client'
import type { ToolContext } from '../../toolContext'
import type { ChatSession } from '../../ChatSession'
import {
  type NodeScopeEntry,
  type NodeScopeLedger,
  type NodeScopeTarget,
  type NodeScopeChat,
  nodeScopeEntries,
  registeredToolScopes,
} from '../../nodeScope'
import { NODE_ACCESS_REMOVED, NodeAccessRefusalError, type NodeAccessWant } from './accessRefusal'
import { GIVE_ACCESS, NO_NODE_ACCESS } from './guidance'

// One call of a node tool: whom it talks to, what still lets it go on, and how its answer is
// handed out in pages. The tools themselves live beside this file.

export interface NodeAgentConnection {
  client: NodeClient
  requestConnect?(): void
  onConnected?(callback: () => void): () => void
  waitUntilConnected?(signal?: AbortSignal): Promise<boolean>
  childTitle?(parent: string, workspace: string): string | undefined
  /** Durable registration authority and installation/pin, never a display label. */
  principal(): string
  /** Process-local reauthorization fence; never persisted in approvals or mutation records. */
  readonly authorizationGeneration: number
}
export interface NodeAgentHost {
  ledger: NodeScopeLedger
  nodes(): { id: string; label: string; node_id?: string }[]
  /** Registry aliases are device-local; persisted scope uses the stable daemon ID. */
  nodeId?(id: string): string
  connection(node: string, chat?: NodeScopeChat): NodeAgentConnection
  childReadGuard?(
    chat: ChatSession,
    target: NodeScopeTarget
  ): Promise<(() => Promise<void>) | undefined>
  /** Trusted operation-ID allocator; production uses random IDs. */
  newOperationId?(tool: string): string
}
export type NodeAgentHostFactory = () => NodeAgentHost | Promise<NodeAgentHost>
export const answer = (value: unknown, details?: unknown): AgentToolResult => ({
  content: [
    { type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) },
  ],
  details,
})
export const text = (params: Record<string, unknown>, key: string, fallback = '') => {
  if (params[key] === undefined) return fallback
  return z.string().parse(params[key])
}

type Pending = {
  host: NodeAgentHost
  session: ChatSession
  tool: string
  guard(): void
  readGuard?: () => Promise<void>
  text: string
  next?: () => Promise<AgentToolResult>
  expires: number
}
const retainedReads = new WeakMap<NodeAgentHostFactory, Map<string, Pending>>()

/** The reads that did not fit one answer, kept for the next turn of the same host. */
export class NodeReadPages {
  private readonly pending: Map<string, Pending>
  constructor(private readonly factory: NodeAgentHostFactory) {
    this.pending = retainedReads.get(factory) ?? new Map<string, Pending>()
    retainedReads.set(factory, this.pending)
  }
  page(entry: Pending): AgentToolResult {
    entry.guard()
    let bytes = 0,
      end = 0
    for (const char of entry.text) {
      const size = new TextEncoder().encode(JSON.stringify(char)).length - 2
      if (bytes + size > 24 * 1024) break
      bytes += size
      end += char.length
    }
    const shown = entry.text.slice(0, end)
    entry.text = entry.text.slice(end)
    if (!entry.text && !entry.next) return answer(shown)
    while (this.pending.size >= 16) this.pending.delete(this.pending.keys().next().value!)
    const cursor = crypto.randomUUID()
    this.pending.set(cursor, entry)
    return answer(`${shown}\n\nResult continues. Call ${entry.tool} with cursor: ${cursor}`, {
      cursor,
    })
  }
  dropExpired(): void {
    for (const [key, value] of this.pending)
      if (value.expires <= Date.now()) this.pending.delete(key)
  }
  async resume(cursor: string, session: ChatSession, name: string): Promise<AgentToolResult> {
    const entry = this.pending.get(cursor)
    if (!entry || entry.session !== session || entry.tool !== name)
      throw new Error('Continuation belongs to another chat/tool or expired')
    if ((await this.factory()) !== entry.host)
      throw new Error('Node authority host changed; repeat the read')
    entry.guard()
    await entry.readGuard?.()
    this.pending.delete(cursor)
    return entry.text ? this.page(entry) : entry.next!()
  }
}

/** What one call may still do. Every answer and every request passes its checks again. */
export class NodeToolCall {
  private readonly checks: (() => void)[] = []
  /** Set when the chat reads a folder only through the chat it was delegated from. */
  childReadGuard: (() => Promise<void>) | undefined
  /** What the chat may reach, as it stood when the call began. */
  readonly scopes: NodeScopeEntry[]
  constructor(
    readonly name: string,
    readonly callId: string,
    readonly params: Record<string, unknown>,
    readonly session: ChatSession,
    readonly host: NodeAgentHost,
    readonly ctx: ToolContext,
    private readonly signal: AbortSignal | undefined,
    private readonly pages: NodeReadPages
  ) {
    this.scopes = registeredToolScopes(nodeScopeEntries(session))
  }
  /** Adds a condition every later step of this call has to meet. */
  require(check: () => void): void {
    this.checks.push(check)
  }
  readonly guard = () => {
    this.signal?.throwIfAborted()
    this.checks.forEach((check) => check())
  }
  /** Answers with a result, in pages when it is long. */
  readonly retain = (result: unknown): AgentToolResult => {
    this.guard()
    const value = typeof result === 'string' ? result : JSON.stringify(result, null, 2)
    if (new TextEncoder().encode(value).length > 4 * 1024 * 1024)
      throw new Error('Result too large; narrow the read')
    return this.page(value)
  }
  /** What does not fit now is handed out later under the same checks as the first page. */
  page(text: string, next?: () => Promise<AgentToolResult>): AgentToolResult {
    return this.pages.page({
      host: this.host,
      session: this.session,
      tool: this.name,
      guard: this.guard,
      readGuard: this.childReadGuard,
      text,
      next,
      expires: Date.now() + 600000,
    })
  }
  // Where the call wanted to go, for a refusal the chat can act on.
  readonly admittedConnection = async (
    node: string,
    want: Omit<NodeAccessWant, 'node_id'> = {}
  ) => {
    const { scopes, session, host, signal, guard } = this
    const place = { node_id: node, ...want }
    if (!scopes.length)
      throw new NodeAccessRefusalError(NO_NODE_ACCESS, { kind: 'no-access', ...place })
    if (!scopes.some((entry) => entry.node_id === node))
      throw new NodeAccessRefusalError(
        `Node ${JSON.stringify(node)} is not in this chat's node access. This chat may use ${[
          ...new Set(scopes.map((entry) => JSON.stringify(entry.node_id))),
        ].join(', ')}; node_nodes lists them. ${GIVE_ACCESS}`,
        { kind: 'no-access', ...place }
      )
    const connection = host.connection(node, session),
      principal = connection.principal(),
      generation = connection.authorizationGeneration
    if (!host.ledger.approvedNode(session, node, principal))
      throw new NodeAccessRefusalError(NODE_ACCESS_REMOVED, { kind: 'no-access', ...place })
    this.require(host.ledger.guardNode(session, node, principal))
    const identity = session.nodeScopeIdentity,
      conversation = session.conversationVersion.value,
      branch = session.branchSelectionVersion
    const scope = JSON.stringify(scopes)
    this.require(() => {
      if (
        principal !== connection.principal() ||
        generation !== connection.authorizationGeneration ||
        identity !== session.nodeScopeIdentity ||
        conversation !== session.conversationVersion.value ||
        branch !== session.branchSelectionVersion ||
        scope !== JSON.stringify(registeredToolScopes(nodeScopeEntries(session))) ||
        !host.ledger.approvedNode(session, node, principal)
      )
        throw new Error('Node scope approval changed or was revoked')
    })
    guard()
    const ready = await connection.waitUntilConnected?.(signal)
    guard()
    this.require(() => {
      if (ready === false || !connection.client.connected)
        throw new NodeAccessRefusalError(
          'Node offline after waiting for automatic reconnect. The person can check it from the Node panel.',
          { kind: 'offline', node_id: node }
        )
    })
    guard()
    return connection
  }
  readonly safe = async <T>(work: () => Promise<T>): Promise<T> => {
    const { guard } = this
    guard()
    if (this.childReadGuard) {
      await this.childReadGuard()
      guard()
    }
    let result: T
    try {
      result = await work()
    } catch (error) {
      if (
        error &&
        typeof error === 'object' &&
        (('code' in error && error.code === 'unsafe_path') ||
          ('message' in error && String(error.message).includes('unsafe_path')))
      )
        throw Object.assign(
          new Error(
            'The node excludes this path from file access, often because it is ignored or generated. Use a tracked source path, or change the node folder policy to include this source.'
          ),
          { code: 'unsafe_path' }
        )
      throw error
    }
    if (this.childReadGuard) await this.childReadGuard()
    guard()
    return result
  }
}

/** The one folder or worktree a call works in, once it is known to exist and be allowed. */
export interface NodePlace {
  target: NodeScopeTarget
  connection: NodeAgentConnection
  client: NodeClient
  id: string
  git: boolean
  canonicalRoot?: string
}
