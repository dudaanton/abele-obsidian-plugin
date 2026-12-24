import { ChannelError, responseSchema } from '@abele/channel-protocol'
import { PromptSchema } from '@abele/node-protocol'
import type { NodeClient } from '@abele/node-client'

/** The SDK sends its durable outbox strictly in order, one entry at a time. These owner
 * controls must not wait behind a slow repository write or an entry whose reply was lost. */
const CONTROLS = new Set([
  'session.interrupt',
  'session.stop',
  'prompt.answer',
  'input.cancel',
  'command.v1.cancel',
  'delegation.cancel',
])

type Receipt = { result?: unknown; error?: string; details?: Record<string, unknown> }
interface Internals {
  channel?: { request(method: string, params: unknown, operation: string): Promise<unknown> }
  mutation?(method: string, params: unknown, operation?: string): Promise<unknown>
  enqueue(method: string, params: unknown, operation?: string): Promise<string>
}
const internals = (client: NodeClient) => client as unknown as Internals
const RETRY_FIRST_MS = 2000
const RETRY_MAX_MS = 30000
/** Clients whose last send left an entry queued while the socket may still be up. */
const unsettled = new WeakMap<object, { at: number; delay: number; busy: boolean }>()

function markUnsettled(client: NodeClient): void {
  if (!unsettled.has(client))
    unsettled.set(client, { at: Date.now(), delay: RETRY_FIRST_MS, busy: false })
}

/** Sends one admitted control past the queue. The node deduplicates by operation ID, so the
 * ordinary queue reaching the same entry meanwhile only repeats the receipt. */
export async function flushControl(client: NodeClient, operation: string): Promise<void> {
  const channel = internals(client).channel
  if (!channel) return client.flush()
  const entry = await client.store.transaction((s) =>
    s.outbox.find((e) => e.operation_id === operation)
  )
  // The ordinary queue may have settled it already.
  if (!entry) return
  let receipt: Receipt
  try {
    receipt = { result: await channel.request(entry.method, entry.params, operation) }
  } catch (error) {
    if (
      !(error instanceof ChannelError) ||
      ['disconnected', 'outcome_unknown', 'storage_unavailable'].includes(error.code)
    ) {
      // The entry and its ID stay queued: a retry repeats this action, never a new one.
      markUnsettled(client)
      throw error
    }
    receipt = { error: error.code, details: error.details }
  }
  await client.store.transaction((s) => {
    const request = { method: entry.method, params: entry.params }
    s.operationRequests ??= {}
    s.operationRequests[operation] = request
    s.results[operation] ??= { ...receipt, request }
    s.outbox = s.outbox.filter((e) => e.operation_id !== operation)
  })
}

/** A message keeps its place among everything except the owner's repository writes. */
export async function flushMessage(client: NodeClient, operation: string): Promise<void> {
  const pastRepository =
    !!internals(client).channel &&
    (await client.store.transaction((s) => {
      const at = s.outbox.findIndex((e) => e.operation_id === operation)
      return at > 0 && s.outbox.slice(0, at).every((e) => e.method.startsWith('repository.v1.git.'))
    }))
  return pastRepository ? flushControl(client, operation) : client.flush()
}

/** Controls issued through the SDK's own methods take the same way out. */
export function installNodeOutbox(client: NodeClient): void {
  const target = internals(client)
  if (!target.mutation || !target.enqueue) return
  const flush = client.flush.bind(client)
  client.flush = async () => {
    try {
      await flush()
      unsettled.delete(client)
    } catch (error) {
      markUnsettled(client)
      throw error
    }
  }
  const mutation = target.mutation.bind(client)
  const settle = async (operation: string) => {
    await flushControl(client, operation)
    const receipt = await client.operationResult(operation)
    if (!receipt) throw new ChannelError('outcome_unknown')
    if (receipt.error) throw new ChannelError(receipt.error, receipt.error, receipt.details)
    return receipt.result
  }
  target.mutation = async (method, params, operation) => {
    if (!CONTROLS.has(method) || !target.channel) return mutation(method, params, operation)
    return settle(await target.enqueue(method, params, operation))
  }
  client.answerPrompt = async (prompt, choice, value, answers) => {
    const { session_id, prompt_id, run_id, revision, action_digest } = prompt
    const params = {
      session_id,
      prompt_id,
      run_id,
      revision,
      action_digest,
      choice,
      ...(value !== undefined ? { value } : {}),
      ...(answers !== undefined ? { answers } : {}),
    }
    if (!target.channel) throw new ChannelError('disconnected')
    return responseSchema(PromptSchema).parse(await target.mutation('prompt.answer', params))
  }
}

/** Entries left behind by a lost reply are sent again with their IDs while the socket is up. */
export async function retryNodeOutbox(client: NodeClient): Promise<void> {
  const state = unsettled.get(client)
  if (!state || state.busy || !client.connected || Date.now() < state.at) return
  state.busy = true
  try {
    await client.flush()
  } catch (error) {
    state.at = Date.now() + state.delay
    state.delay = Math.min(state.delay * 2, RETRY_MAX_MS)
    console.debug('[Abele node] queued action still unconfirmed', error)
  } finally {
    state.busy = false
  }
}
