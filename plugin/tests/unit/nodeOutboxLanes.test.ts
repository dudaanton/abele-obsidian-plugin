import { afterEach, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { FrameCodec, LIMITS } from '@abele/channel-protocol'
import { RecordQueue } from '@abele/channel-client'
import { MemoryClientStore, NodeClient } from '@abele/node-client'
import { NodeConnection } from '@/node/NodeService'
import { NodeChatPresenter } from '@/node/NodeChatPresenter'
import { answerOwnerPrompt } from '@/node/promptAnswers'
import { flushMessage, installNodeOutbox, retryNodeOutbox } from '@/node/nodeOutbox'

interface Sent {
  request_id: string
  method: string
  params: Record<string, unknown>
  operation_id?: string
}
const cleanup: (() => unknown)[] = []
afterEach(async () => {
  for (const stop of cleanup.splice(0).reverse()) await stop()
  vi.useRealTimers()
})

/** A real client and channel; `answer` returning undefined loses that reply. */
async function connected(answer: (sent: Sent) => unknown) {
  const queue = new RecordQueue()
  const store = new MemoryClientStore()
  const wire: Sent[] = []
  const reply = (sent: Sent, result: unknown) =>
    queue.push(FrameCodec.encode({ kind: 'response', request_id: sent.request_id, result }))
  const client = new NodeClient(
    { url: 'ws://127.0.0.1:12345/channel', profile: 'local-token-v1', token: 'sample-token' },
    store,
    {
      connect: async () => ({
        authority: { installation_id: 'sample-installation', profile: 'local-token-v1' },
        welcome: {
          node_id: 'sample-node',
          instance_id: 'sample-instance',
          limits: LIMITS,
          methods: [],
          capabilities: {},
        },
        transport: {
          receive: () => queue,
          send: async (bytes: Uint8Array) => {
            const frame = FrameCodec.decode(bytes)
            if (frame.kind !== 'request') return
            const sent = frame as unknown as Sent
            wire.push(sent)
            const result = answer(sent)
            if (result !== undefined) reply(sent, result)
          },
          close: async () => queue.end(),
        },
      }),
    } as never
  )
  const connection = new NodeConnection(
    client,
    Object.assign(store, {
      read: store.transaction.bind(store),
      close() {},
    }) as never
  )
  vi.spyOn(connection, 'refreshDelegations').mockResolvedValue()
  cleanup.push(() => connection.destroy())
  await connection.connect()
  const of = (method: string) => wire.filter((sent) => sent.method === method)
  return { client, connection, store, of, reply }
}
const push = {
  worktree_id: 'sample-tree',
  remote: 'origin',
  expected_head: 'a'.repeat(40),
}
const prompt = {
  kind: 'permission' as const,
  prompt_id: 'sample-prompt',
  session_id: 'sample-session',
  run_id: 'sample-run',
  revision: 1,
  action_digest: 'a'.repeat(64),
  expires_at: 1999999999999,
  state: 'pending' as const,
  choice: null as null,
  installation_id: null as null,
  delivered: false,
  tool_name: 'Bash',
  input: { command: 'printf sample' },
}
const resolved = { ...prompt, state: 'resolved', choice: 'allow' }

async function busyWithPush(node: Awaited<ReturnType<typeof connected>>) {
  void node.client.repository.git.push(push as never).catch(() => {})
  await vi.waitFor(() => expect(node.of('repository.v1.git.push')).toHaveLength(1))
}

it('reaches the node with Stop and an answer while a push is still running', async () => {
  const node = await connected((sent) => {
    if (sent.method === 'repository.v1.git.push') return undefined
    return sent.method === 'prompt.answer' ? resolved : {}
  })
  await busyWithPush(node)
  const presenter = new NodeChatPresenter(
    {
      kind: 'node-session',
      nodeId: 'sample-node',
      registrationId: 'sample-registration',
      sessionId: 'sample-session',
      title: 'Sample session',
    },
    { client: node.client, state: ref('connected'), error: ref('') } as unknown as NodeConnection
  )
  cleanup.push(() => presenter.destroy())
  await presenter.interrupt('sample-run')
  expect(node.of('session.interrupt')).toMatchObject([
    { params: { session_id: 'sample-session', run_id: 'sample-run' } },
  ])
  await answerOwnerPrompt(node.client, 'sample-node', prompt as never, 'allow')
  expect(node.of('prompt.answer')).toHaveLength(1)
  // The unanswered push is untouched, and each control left exactly one receipt.
  const state = await node.store.transaction((s) => s)
  expect(state.outbox.map((entry) => entry.method)).toEqual(['repository.v1.git.push'])
  for (const method of ['session.interrupt', 'prompt.answer'])
    expect(state.results[node.of(method)[0].operation_id!].error).toBeUndefined()
})

it('answers a questionnaire through the client while a push is still running', async () => {
  const questionnaire = { ...prompt, kind: 'questionnaire', input: { questions: [] as unknown[] } }
  const node = await connected((sent) =>
    sent.method === 'repository.v1.git.push' ? undefined : resolved
  )
  await busyWithPush(node)
  await node.client.answerQuestionnaire(questionnaire as never, null)
  expect(node.of('prompt.answer')).toMatchObject([{ params: { choice: 'deny' } }])
})

it('lets a message pass a push but never an earlier message', async () => {
  const node = await connected((sent) =>
    sent.method === 'repository.v1.git.push' || sent.operation_id === 'first' ? undefined : {}
  )
  await busyWithPush(node)
  const queue = (id: string) =>
    node.store.transaction((s) => {
      s.outbox.push({
        operation_id: id,
        method: 'session.send',
        params: { session_id: 'sample-session', text: id, observed_seq: 0 },
      })
    })
  await queue('first')
  await queue('second')
  const second = flushMessage(node.client, 'second')
  void second.catch(() => {})
  await Promise.resolve()
  expect(node.of('session.send')).toHaveLength(0)
  const first = flushMessage(node.client, 'first')
  void first.catch(() => {})
  await vi.waitFor(() => expect(node.of('session.send')).toHaveLength(1))
  expect(node.of('session.send').map((sent) => sent.operation_id)).toEqual(['first'])
  node.reply(node.of('session.send')[0], {})
  await Promise.all([first, second])
  expect(node.of('session.send').map((sent) => sent.operation_id)).toEqual(['first', 'second'])
})

it('sends an entry whose reply was lost again on a live socket with the same operation ID', async () => {
  vi.useFakeTimers()
  let lost = true
  const node = await connected((sent) => {
    if (sent.method !== 'session.rename') return {}
    return lost ? undefined : { renamed: true }
  })
  node.connection.start()
  const sending = expect(
    (
      node.client as unknown as {
        mutation(method: string, params: unknown): Promise<unknown>
      }
    ).mutation('session.rename', { session_id: 'sample-session', title: 'Sample title' })
  ).rejects.toThrow('outcome_unknown')
  await vi.advanceTimersByTimeAsync(5000)
  await sending
  lost = false
  await vi.advanceTimersByTimeAsync(4000)
  const sent = node.of('session.rename')
  expect(sent).toHaveLength(2)
  expect(sent[1].operation_id).toBe(sent[0].operation_id)
  expect(await node.client.pending()).toEqual([])
  // Nothing is left to retry.
  await vi.advanceTimersByTimeAsync(20000)
  expect(node.of('session.rename')).toHaveLength(2)
})

it('sends a refused Stop once and reports the refusal', async () => {
  const node = await connected(() => ({}))
  const channel = (node.client as unknown as { channel: { request: unknown } }).channel
  const { ChannelError } = await import('@abele/channel-protocol')
  channel.request = vi.fn(async () => {
    throw new ChannelError('stale_revision')
  })
  await expect(node.client.interrupt('sample-session', 'sample-run')).rejects.toThrow(
    'stale_revision'
  )
  expect(channel.request).toHaveBeenCalledOnce()
  expect(await node.client.pending()).toEqual([])
})

type Raw = { mutation(method: string, params: unknown): Promise<unknown> }
const slowWrite = {
  operation_id: 'sample-slow',
  method: 'workspace.remove',
  params: { workspace_id: 'sample-workspace' },
}
const message = (id: string, session = 'sample-session') => ({
  operation_id: id,
  method: 'session.send',
  params: { session_id: session, text: id, observed_seq: 0, script: [{ kind: 'echo' }] },
})

it('sends the earlier messages of a session before its Stop, past a slow write', async () => {
  const order: string[] = []
  const node = await connected((sent) => {
    if (sent.method !== 'node.describe')
      order.push(sent.method === 'session.send' ? sent.operation_id! : sent.method)
    // The message's own reply is lost too: Stop must not wait for it.
    return ['workspace.remove', 'session.send'].includes(sent.method) ? undefined : {}
  })
  await node.store.transaction((s) => {
    s.outbox.push(slowWrite, message('first'), message('other', 'sample-other'), message('second'))
  })
  void node.client.flush().catch(() => {})
  await vi.waitFor(() => expect(order).toEqual(['workspace.remove']))
  await node.client.interrupt('sample-session', 'sample-run')
  expect(order).toEqual(['workspace.remove', 'first', 'second', 'session.interrupt'])
  // Unanswered messages keep their identity for the ordinary queue.
  expect((await node.client.pending()).map((entry) => entry.operation_id)).toEqual([
    'sample-slow',
    'first',
    'other',
    'second',
  ])
})

it.each([
  ['delegation.cancel', { delegation_id: 'sample-task' }],
  ['session.stop', { session_id: 'sample-child' }],
])('sends what the owner wrote to a delegated chat before %s', async (method, params) => {
  const order: string[] = []
  const node = await connected((sent) => {
    if (sent.method !== 'node.describe') order.push(sent.method)
    return sent.method === 'workspace.remove' ? undefined : {}
  })
  await node.store.transaction((s) => {
    ;(s as unknown as { delegation: unknown }).delegation = {
      tasks: {
        sample: { child: { delegation_id: 'sample-task', session_id: 'sample-child' } },
      },
    }
    s.outbox.push(
      slowWrite,
      {
        operation_id: 'sample-followup',
        method: 'delegation.send',
        params: { delegation_id: 'sample-task', text: 'Sample', observed_seq: 0 },
      },
      message('sample-direct', 'sample-child')
    )
  })
  void node.client.flush().catch(() => {})
  await vi.waitFor(() => expect(order).toHaveLength(1))
  await (node.client as unknown as Raw).mutation(method, params)
  expect(order).toEqual(['workspace.remove', 'delegation.send', 'session.send', method])
})

it('stops a session again after a review the node was still admitting', async () => {
  const order: string[] = []
  const node = await connected((sent) => {
    if (sent.method !== 'node.describe') order.push(sent.method)
    return sent.method === 'workspace.remove' ? undefined : {}
  })
  const channel = (node.client as unknown as { channel: { request: unknown } }).channel
  const request = (channel.request as (...args: unknown[]) => Promise<unknown>).bind(channel)
  let admit!: () => void
  const admitted = new Promise<void>((resolve) => (admit = resolve))
  channel.request = async (method: string, ...rest: unknown[]) => {
    const sent = request(method, ...rest)
    if (method === 'review.submit') await admitted
    return sent
  }
  await node.store.transaction((s) => {
    s.outbox.push(slowWrite, {
      operation_id: 'sample-review',
      method: 'review.submit',
      params: { session_id: 'sample-session' },
    })
  })
  void node.client.flush().catch(() => {})
  await vi.waitFor(() => expect(order).toHaveLength(1))
  await node.client.interrupt('sample-session', 'sample-run')
  expect(order).toEqual(['workspace.remove', 'review.submit', 'session.interrupt'])
  // Durable behind the review, so a restart cannot lose it and a newer message follows it.
  expect((await node.client.pending()).map((entry) => entry.method)).toEqual([
    'workspace.remove',
    'review.submit',
    'session.stop',
  ])
  admit()
  await vi.waitFor(() => expect(order.at(-1)).toBe('session.stop'))
  await vi.waitFor(async () => expect(await node.client.pending()).toHaveLength(1))
})

it.each([1, 2])(
  'confirms an answer whose write %i to the store failed on a live socket',
  async (failing) => {
    vi.useFakeTimers()
    const node = await connected((sent) => (sent.method === 'prompt.answer' ? resolved : {}))
    node.connection.start()
    // The first look at the queue is over; what is left behind now waits for the next one.
    await vi.advanceTimersByTimeAsync(0)
    const target = node.client as unknown as {
      enqueue(method: string, params: unknown, operation?: string): Promise<string>
    }
    const enqueue = target.enqueue.bind(node.client)
    const transaction = node.store.transaction.bind(node.store)
    target.enqueue = async (...args) => {
      const operation = await enqueue(...args)
      // Counted from here: reading the queue for the send, then keeping its receipt.
      let writes = 0
      node.store.transaction = (async (change: never) => {
        if (++writes === failing) {
          node.store.transaction = transaction
          throw new Error('Sample write aborted')
        }
        return transaction(change)
      }) as never
      return operation
    }
    await expect(node.client.answerPrompt(prompt as never, 'allow')).rejects.toThrow(
      'Sample write aborted'
    )
    expect((await node.client.pending()).map((entry) => entry.method)).toEqual(['prompt.answer'])
    const [{ operation_id }] = await node.client.pending()
    await vi.advanceTimersByTimeAsync(4000)
    expect(await node.client.pending()).toEqual([])
    const sent = node.of('prompt.answer')
    expect(sent).toHaveLength(failing)
    expect(new Set(sent.map((entry) => entry.operation_id))).toEqual(new Set([operation_id]))
    expect((await node.client.operationResult(operation_id))?.error).toBeUndefined()
  }
)

it('sends a message again whose look for its place in the queue failed on a live socket', async () => {
  vi.useFakeTimers()
  const node = await connected(() => ({}))
  node.connection.start()
  await vi.advanceTimersByTimeAsync(0)
  await node.store.transaction((s) => {
    s.outbox.push(message('sample-message'))
  })
  const transaction = node.store.transaction.bind(node.store)
  node.store.transaction = (async () => {
    node.store.transaction = transaction
    throw new Error('Sample read aborted')
  }) as never
  await expect(flushMessage(node.client, 'sample-message')).rejects.toThrow('Sample read aborted')
  expect(node.of('session.send')).toHaveLength(0)
  expect(await node.client.pending()).toHaveLength(1)
  await vi.advanceTimersByTimeAsync(4000)
  expect(node.of('session.send').map((sent) => sent.operation_id)).toEqual(['sample-message'])
  expect(await node.client.pending()).toEqual([])
})

it('retries an uncertain turn after a different targeted flush succeeds', async () => {
  const flush = vi
    .fn<(operation?: string) => Promise<void>>()
    .mockRejectedValueOnce(new Error('Lost sample receipt'))
    .mockResolvedValue(undefined)
  const client = {
    flush,
    mutation: vi.fn(),
    enqueue: vi.fn(),
    connected: true,
  } as unknown as NodeClient
  installNodeOutbox(client)
  await expect(flushMessage(client, 'sample-turn')).rejects.toThrow('Lost sample receipt')
  await flushMessage(client, 'sample-other-turn')
  await retryNodeOutbox(client)
  expect(flush.mock.calls).toEqual([['sample-turn'], ['sample-other-turn'], ['sample-turn']])
})
