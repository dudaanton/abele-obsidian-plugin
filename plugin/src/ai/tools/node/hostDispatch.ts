import { HostRunSchema } from '@abele/node-protocol'
import type { HostClient, HostResult } from '@abele/node-client'
import type { NodeScopeChat, NodeScopeEntry } from '../../nodeScope'
import type { NodeAgentHost } from './call'
import { hostToolSchemas } from './hostContract'

type ReadOperation = 'ls' | 'read' | 'search'

interface HostReadContext {
  grants: readonly NodeScopeEntry[]
  mixed: boolean
  chatId: string
  resolve(node: string): {
    client: Pick<HostClient, 'call'>
    check(): void
    cwd?: string
    shell?: string
    reconnect?(signal?: AbortSignal): Promise<ReturnType<HostReadContext['resolve']>>
  }
}

export function resolveHostReadConnection(
  host: NodeAgentHost,
  chat: NodeScopeChat,
  node: string,
  signal?: AbortSignal,
  active = () => true,
  following = false
): ReturnType<HostReadContext['resolve']> {
  const connection = host.connection(node, chat)
  const principal = connection.principal()
  const generation = connection.authorizationGeneration
  const client = connection.client
  const scopeGuard = following
    ? () => {
        if (
          !host.ledger.approvedEntries(chat, node, principal).some((entry) => entry.kind === 'host')
        )
          throw new Error('Whole-computer access was removed')
      }
    : host.ledger.guardHost(chat, node, principal)
  return {
    client: client.host,
    shell: client.hostDescription?.shell,
    check() {
      if (!active()) throw new Error('Chat closed before the node request')
      signal?.throwIfAborted()
      scopeGuard()
      const current = host.connection(node, chat)
      if (
        current.client !== client ||
        current.principal() !== principal ||
        current.authorizationGeneration !== generation
      ) {
        throw new Error('Node connection changed')
      }
      if (!client.connected) throw new Error('Node is offline')
      if (!client.hostDescription) throw new Error('Update the node')
    },
    async reconnect(waitSignal) {
      for (;;) {
        waitSignal?.throwIfAborted()
        if (!active()) throw new Error('Chat closed before the node request')
        scopeGuard()
        const current = host.connection(node, chat)
        if (current.principal() !== principal) throw new Error('Node connection changed identity')
        if (!current.waitUntilConnected) throw new Error('Node is offline')
        current.requestConnect?.()
        if (await current.waitUntilConnected(waitSignal)) {
          scopeGuard()
          if (host.connection(node, chat).principal() !== principal)
            throw new Error('Node connection changed identity')
          return resolveHostReadConnection(host, chat, node, signal, active, following)
        }
      }
    },
  }
}

export async function dispatchHostRead(
  operation: ReadOperation,
  raw: unknown,
  context: HostReadContext
) {
  const { node, cwd, ...params } = hostToolSchemas[operation].parse(raw)
  const selected = selectHostNode(node, context)
  const connection = context.resolve(selected)
  const request = { ...params, chat_id: context.chatId, cwd: cwd ?? connection.cwd ?? '~' }
  connection.check()
  const result = await connection.client.call(`host.v1.${operation}`, request)
  connection.check()
  return result
}

function selectHostNode(node: string | undefined, context: HostReadContext) {
  const granted = new Set(
    context.grants.filter((entry) => entry.kind === 'host').map((entry) => entry.node_id)
  )
  const selected = node ?? (!context.mixed && granted.size === 1 ? [...granted][0] : undefined)
  if (!selected || !granted.has(selected)) {
    throw new Error('Choose a node by its stable ID from the whole-computer grants')
  }

  return selected
}

type MutationPreview = Exclude<HostResult<'host.v1.write'>, { change_id: string }>
interface HostOperationContext extends HostReadContext {
  mode: 'ask' | 'bypass'
  findOperation?(node: string): string | undefined
  retainOperation(node: string): Promise<string>
}
async function recoverHostOperation(
  connection: ReturnType<HostReadContext['resolve']>,
  chatId: string,
  opId: string
) {
  connection.check()
  const result = await connection.client.call('host.v1.result', { chat_id: chatId, op_id: opId })
  connection.check()
  if (result.state === 'failed') {
    throw new Error(result.message)
  }
  if (result.state !== 'done') throw new Error(`Node operation outcome is ${result.state}`)
  return result.value
}
interface HostMutationContext extends HostOperationContext {
  signal?: AbortSignal
  receiptConnection?(node: string): ReturnType<HostReadContext['resolve']>
  approve(
    node: string,
    preview: Readonly<MutationPreview>,
    diff: { old: string; new: string }
  ): Promise<boolean>
}

export async function dispatchHostMutation(
  operation: 'write' | 'edit',
  raw: unknown,
  context: HostMutationContext
) {
  const { node, cwd, ...params } = hostToolSchemas[operation].parse(raw)
  const selected = selectHostNode(node, context)
  const connection = context.resolve(selected)
  const prior = context.findOperation?.(selected)
  if (prior) return recoverHostOperation(connection, context.chatId, prior)
  const base = { chat_id: context.chatId, cwd: cwd ?? connection.cwd ?? '~', path: params.path }
  if ('text' in params && params.if_version === undefined)
    throw new Error(
      'Read the file first and pass its version as if_version. Use null to create a new file.'
    )
  const mode = context.mode
  let preview: MutationPreview | undefined
  if (mode === 'ask') {
    connection.check()
    const result = await connection.client.call(`host.v1.${operation}`, {
      ...params,
      ...base,
      op_id: crypto.randomUUID(),
      dry_run: true,
    })
    connection.check()
    if ('change_id' in result || (operation === 'edit' && result.version === null)) {
      throw new Error('Node returned an invalid mutation preview')
    }
    preview = Object.freeze(result)
    let before = ''
    if (preview.version !== null) {
      const pages: string[] = []
      let offset: number | undefined = 1
      while (offset !== undefined) {
        const page = await connection.client.call('host.v1.read', {
          chat_id: context.chatId,
          cwd: preview.cwd,
          path: preview.path,
          offset,
        })
        connection.check()
        if (
          page.path !== preview.path ||
          page.version !== preview.version ||
          page.offset !== offset ||
          (page.next !== undefined && page.next <= offset)
        )
          throw new Error('File changed while loading the complete proposal. Read it again.')
        pages.push(page.text)
        offset = page.next
      }
      before = pages.join('')
    }
    const after =
      'text' in params ? params.text : before.replace(params.old_text, () => params.new_text)
    if (!(await context.approve(selected, preview, { old: before, new: after })))
      throw new Error('Node change was declined')
  }

  connection.check()
  const op_id = await context.retainOperation(selected)
  connection.check()
  context.signal?.throwIfAborted()
  if (mode !== context.mode) throw new Error('Node permission mode changed')
  const request = {
    ...base,
    cwd: preview?.cwd ?? base.cwd,
    path: preview?.path ?? base.path,
    op_id,
  }
  const submit = () =>
    'text' in params
      ? connection.client.call('host.v1.write', {
          ...request,
          text: params.text,
          if_version: params.if_version,
        })
      : connection.client.call('host.v1.edit', {
          ...request,
          old_text: params.old_text,
          new_text: params.new_text,
          if_version: preview?.version ?? undefined,
        })
  const receiptConnection = () => context.receiptConnection?.(selected) ?? connection
  const result = await submit().catch(async (error: unknown) => {
    if (!transportLost(error) && !context.signal?.aborted) throw error
    const transport = hostRunTransport(receiptConnection())
    const deadline = Date.now() + 10_000
    for (;;) {
      const receipt = await transport.read((client) =>
        client.call('host.v1.result', { chat_id: context.chatId, op_id })
      )
      if (receipt.state === 'done') return receipt.value
      if (receipt.state === 'failed') throw new Error(receipt.message)
      if (Date.now() >= deadline) throw error
      await wait(100)
    }
  })
  if (!('change_id' in result)) throw new Error('Node did not return a change receipt')
  return result
}

interface HostCommandContext extends HostOperationContext {
  lifetime?: AbortSignal
  claimObservation?(opId: string): boolean
  onObservationFailure?(error: unknown): void
  onLaunch?(run: HostResult<'host.v1.run'>): void
  onLaunchFailure?(): void
  observeConnection?(): ReturnType<HostReadContext['resolve']>
  signal?: AbortSignal
  onOutput?(
    this: void,
    run: HostResult<'host.v1.run'>,
    stop: () => Promise<void>,
    offline?: boolean
  ): void
  approveCommand(
    node: string,
    preview: Readonly<{ command: string; cwd: string; shell: string; justification?: string }>
  ): Promise<boolean>
}

export async function dispatchHostCommand(
  operation: 'run' | 'status' | 'cancel',
  raw: unknown,
  context: HostCommandContext
) {
  if (operation !== 'run') {
    const { node, ...params } = hostToolSchemas[operation].parse(raw)
    const connection = context.resolve(selectHostNode(node, context))
    connection.check()
    const result = await connection.client.call(`host.v1.${operation}`, {
      ...params,
      chat_id: context.chatId,
    })
    connection.check()
    return result
  }

  const { node, cwd, justification, ...params } = hostToolSchemas.run.parse(raw)
  const signal = context.signal
  signal?.throwIfAborted()
  const selected = selectHostNode(node, context)
  let connection = context.resolve(selected)
  const prior = context.findOperation?.(selected)
  const follow = params.background !== true && context.onOutput
  const result = prior ? await recoverRun(prior) : await launch()
  if (prior && context.claimObservation && !context.claimObservation(prior)) return result
  connection = context.observeConnection?.() ?? connection
  context.onLaunch?.(result)
  if (prior && result.state !== 'running' && !context.onOutput) return result
  if (params.background === true) {
    if (context.onOutput || signal?.aborted)
      void observeHostRun(
        connection,
        context.chatId,
        result,
        context.onOutput,
        signal?.aborted ? signal : undefined,
        false,
        context.lifetime
      ).catch((error: unknown) => {
        context.onObservationFailure?.(error)
        console.debug('[Abele] Background host output stopped', error)
      })
    return result
  }
  if (result.state === 'running' && !follow && !signal) return result
  return observeHostRun(
    connection,
    context.chatId,
    result,
    context.onOutput,
    signal,
    false,
    context.lifetime
  )

  async function launch() {
    const directory = cwd ?? connection.cwd ?? '~'
    const mode = context.mode
    connection.check()
    if (mode === 'ask') {
      if (!connection.shell) throw new Error('Node did not report its command shell')
      const preview = Object.freeze({
        command: params.command,
        cwd: directory,
        shell: connection.shell,
        ...(justification ? { justification } : {}),
      })
      if (!(await context.approveCommand(selected, preview)))
        throw new Error('Node command was declined')
    }
    connection.check()
    const op_id = await context.retainOperation(selected)
    connection.check()
    if (mode !== context.mode) throw new Error('Node permission mode changed')
    signal?.throwIfAborted()
    const receipt = await connection.client
      .call('host.v1.run', {
        ...params,
        ...(follow ? { background: true } : {}),
        cwd: directory,
        chat_id: context.chatId,
        op_id,
      })
      .catch((error: unknown) => {
        if (!transportLost(error)) throw error
        return recoverRun(op_id)
      })
    return receipt
  }

  async function recoverRun(id: string) {
    const transport = hostRunTransport(connection, undefined, context.lifetime)
    const run = await readHostLaunch(
      transport,
      context.chatId,
      id,
      10_000,
      context.lifetime,
      signal
    ).catch((error: unknown) => {
      if (error instanceof HostLaunchRejection) context.onLaunchFailure?.()
      throw error
    })
    connection = transport.current()
    return run
  }
}

class HostLaunchRejection extends Error {}

async function readHostLaunch(
  transport: ReturnType<typeof hostRunTransport>,
  chatId: string,
  opId: string,
  graceMs = 10_000,
  lifetime?: AbortSignal,
  stop?: AbortSignal
): Promise<HostResult<'host.v1.run'>> {
  const deadline = Date.now() + graceMs
  const backoff = hostBackoff(lifetime)
  const retry = async () => {
    if (Date.now() >= deadline) throw new Error('Node could not confirm the command launch')
    await backoff(stop)
  }
  for (;;) {
    const receipt = await transport.read(
      (client) => client.call('host.v1.result', { chat_id: chatId, op_id: opId }),
      retry
    )
    if (receipt.state === 'done') return HostRunSchema.parse(receipt.value)
    if (receipt.state === 'failed') throw new HostLaunchRejection(receipt.message)
    if (receipt.state === 'unknown' && Date.now() >= deadline)
      throw new Error('Node could not confirm the command launch')
    await retry()
  }
}

export async function observeSavedHostRun(
  connection: ReturnType<HostReadContext['resolve']>,
  chatId: string,
  operation: { id: string; runId?: string },
  onOutput: HostCommandContext['onOutput'],
  graceMs?: number,
  lifetime?: AbortSignal,
  stop?: AbortSignal
) {
  if (operation.runId)
    return observeHostRun(connection, chatId, operation.runId, onOutput, stop, false, lifetime)
  const transport = hostRunTransport(connection, undefined, lifetime)
  const run = await readHostLaunch(transport, chatId, operation.id, graceMs, lifetime, stop)
  return observeHostRun(transport.current(), chatId, run, onOutput, stop, true, lifetime)
}

const hostErrorCode = (error: unknown) =>
  error && typeof error === 'object' && 'code' in error ? error.code : undefined

const transportLost = (error: unknown) =>
  ['disconnected', 'outcome_unknown', 'timeout'].includes(String(hostErrorCode(error))) ||
  (error instanceof Error && ['Node connection changed', 'Node is offline'].includes(error.message))

const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms))

export function hostBackoff(lifetime?: AbortSignal) {
  let delay = 100
  return (wake?: AbortSignal) => {
    lifetime?.throwIfAborted()
    const ms = delay
    delay = Math.min(delay * 2, 1000)
    return new Promise<void>((resolve, reject) => {
      const interrupt = wake?.aborted ? undefined : wake
      const timer = window.setTimeout(finish, ms)
      function finish() {
        window.clearTimeout(timer)
        lifetime?.removeEventListener('abort', finish)
        interrupt?.removeEventListener('abort', finish)
        if (lifetime?.aborted) reject(new DOMException('Chat closed', 'AbortError'))
        else resolve()
      }
      lifetime?.addEventListener('abort', finish, { once: true })
      interrupt?.addEventListener('abort', finish, { once: true })
    })
  }
}

function hostRunTransport(
  connection: ReturnType<HostReadContext['resolve']>,
  onLoss?: () => void,
  lifetime?: AbortSignal
) {
  let reconnecting: Promise<typeof connection> | undefined
  return {
    current: () => connection,
    async read<T>(
      read: (client: typeof connection.client) => Promise<T>,
      retry = hostBackoff(lifetime)
    ): Promise<T> {
      for (;;) {
        lifetime?.throwIfAborted()
        const current = connection
        try {
          current.check()
          const value = await read(current.client)
          current.check()
          return value
        } catch (error) {
          if (!current.reconnect || !transportLost(error)) throw error
          if (current !== connection) continue
          if (reconnecting === undefined) onLoss?.()
          reconnecting ??= current
            .reconnect(lifetime)
            .then((fresh) => (connection = fresh))
            .finally(() => {
              reconnecting = undefined
            })
          await reconnecting
          await retry()
        }
      }
    },
  }
}

export async function observeHostRun(
  connection: ReturnType<HostReadContext['resolve']>,
  chatId: string,
  seed: HostResult<'host.v1.run'> | string,
  onOutput?: HostCommandContext['onOutput'],
  signal?: AbortSignal,
  verifyFirst = false,
  lifetime?: AbortSignal
) {
  const initial: HostResult<'host.v1.run'> =
    typeof seed === 'string'
      ? {
          run_id: seed,
          cwd: '~',
          state: 'running',
          next: 0,
          exit_code: null,
          signal: null,
          stdout: '',
          stderr: '',
          chunks: [],
          truncated: false,
        }
      : seed
  verifyFirst ||= typeof seed === 'string'
  const chunks = [...initial.chunks]
  let latest = initial
  let truncated = initial.truncated
  let length = chunks.reduce((total, chunk) => total + chunk.text.length, 0)
  let offline = false
  const transport = hostRunTransport(
    connection,
    () => {
      if (offline || latest.state !== 'running') return
      offline = true
      onOutput?.(snapshot(), stop, true)
    },
    lifetime
  )
  const destination = { chat_id: chatId, run_id: initial.run_id }
  const request = (method: 'host.v1.status' | 'host.v1.cancel') =>
    transport
      .read((client) =>
        client.call(method, {
          ...destination,
          ...(method === 'host.v1.status'
            ? {
                cursor: latest.next,
                ...(latest.state === 'running' && !verifyFirst ? { wait_ms: 25_000 } : {}),
              }
            : {}),
        })
      )
      .catch((error: unknown): HostResult<'host.v1.status'> => {
        if (hostErrorCode(error) !== 'not_found') throw error
        return { ...latest, chunks: [], state: 'outcome_unknown' as const }
      })
  let stopping: Promise<void> | undefined
  const stop = () => {
    stopping ??= request('host.v1.cancel')
      .then(() => {})
      .catch((error: unknown) => {
        stopping = undefined
        throw error
      })
    return stopping
  }
  const abort = () => {
    void stop().catch((error: unknown) => console.debug('[Abele] Host cancellation failed', error))
  }
  signal?.addEventListener('abort', abort, { once: true })
  try {
    if (signal?.aborted) await stop()
    if (!verifyFirst && initial.state === 'running') onOutput?.(initial, stop)
    for (;;) {
      const page = await request('host.v1.status')
      if (page.run_id !== initial.run_id) throw new Error('Node returned a different command run')
      truncated ||= page.truncated
      if (page.next < latest.next) throw new Error('Node command cursor moved backward')
      const exhausted = latest.state !== 'running' && page.next === latest.next
      if (page.next > latest.next) {
        for (const chunk of page.chunks) {
          chunks.push(chunk)
          length += chunk.text.length
        }
        while (length > 65_536) {
          const first = chunks[0]
          const trim = Math.min(first.text.length, length - 65_536)
          if (trim === first.text.length) chunks.shift()
          else chunks[0] = { ...first, text: first.text.slice(trim) }
          length -= trim
          truncated = true
        }
      }
      const changed = page.next !== latest.next || page.state !== latest.state
      latest = page
      if (exhausted || (page.state === 'running' && (changed || verifyFirst || offline)))
        onOutput?.(snapshot(), stop)
      offline = false
      verifyFirst = false
      if (exhausted) break
    }
    return snapshot()
  } finally {
    signal?.removeEventListener('abort', abort)
  }

  function snapshot() {
    return {
      ...latest,
      chunks: [...chunks],
      stdout: chunks
        .filter(({ stream }) => stream === 'stdout')
        .map(({ text }) => text)
        .join(''),
      stderr: chunks
        .filter(({ stream }) => stream === 'stderr')
        .map(({ text }) => text)
        .join(''),
      truncated,
    }
  }
}
