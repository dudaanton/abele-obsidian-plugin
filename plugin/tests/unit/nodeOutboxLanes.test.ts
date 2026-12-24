import { afterEach, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { FrameCodec, LIMITS } from '@abele/channel-protocol'
import { RecordQueue } from '@abele/channel-client'
import { MemoryClientStore, NodeClient } from '@abele/node-client'
import { NodeConnection } from '@/node/NodeService'
import { NodeChatPresenter } from '@/node/NodeChatPresenter'
import { answerOwnerPrompt } from '@/node/promptAnswers'
import { flushMessage } from '@/node/nodeOutbox'

interface Sent {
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
  const client = new NodeClient(
    { url: 'ws://127.0.0.1:12345/channel', profile: 'local-token-v1', token: 'sample-token' },
    store,
    {
      connect: async () => ({
        authority: { installation_id: 'sample-installation', profile: 'local-token-v1' },
        welcome: { node_id: 'sample-node', instance_id: 'sample-instance', limits: LIMITS },
        transport: {
          receive: () => queue,
          send: async (bytes: Uint8Array) => {
            const frame = FrameCodec.decode(bytes)
            if (frame.kind !== 'request') return
            const sent = frame as unknown as Sent & { request_id: string }
            wire.push(sent)
            const result = answer(sent)
            if (result !== undefined)
              queue.push(
                FrameCodec.encode({ kind: 'response', request_id: sent.request_id, result })
              )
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
  return { client, connection, store, of }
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
    sent.method === 'repository.v1.git.push' ? undefined : {}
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
  void flushMessage(node.client, 'second').catch(() => {})
  await Promise.resolve()
  expect(node.of('session.send')).toHaveLength(0)
  await flushMessage(node.client, 'first')
  expect(node.of('session.send').map((sent) => sent.operation_id)).toEqual(['first'])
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
