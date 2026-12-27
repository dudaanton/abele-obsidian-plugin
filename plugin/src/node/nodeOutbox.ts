import { ChannelError, responseSchema } from '@abele/channel-protocol'
import { PromptSchema } from '@abele/node-protocol'
import type { ClientState, NodeClient } from '@abele/node-client'
import type { NodeClientState } from './NodeClientStore'

/** These owner controls must be able to pass a slow repository write or an entry whose
 * reply was lost. */
const CONTROLS = new Set([
  'session.interrupt',
  'session.stop',
  'prompt.answer',
  'input.cancel',
  'command.v1.cancel',
  'delegation.cancel',
])

/** Controls after which nothing the owner wrote earlier may run. The node takes a message as
 * leave to continue a stopped session, so one still queued must not arrive after them. */
const STOPS = new Set(['session.interrupt', 'session.stop', 'input.cancel', 'delegation.cancel'])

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
const unsettled = new WeakMap<
  object,
  { at: number; delay: number; busy: boolean; operations: Set<string | undefined> }
>()

function markUnsettled(client: NodeClient, operation?: string): void {
  let state = unsettled.get(client)
  if (!state) {
    state = { at: Date.now(), delay: RETRY_FIRST_MS, busy: false, operations: new Set() }
    unsettled.set(client, state)
  }
  state.operations.add(operation)
}

type Entry = ClientState['outbox'][number]

/** The only way this file touches the store. Between admission and the receipt a transaction that
 * fails, a read too, leaves its entry queued on a live socket, as a lost reply does. */
async function commit<T>(client: NodeClient, change: (state: ClientState) => T): Promise<T> {
  try {
    return await client.store.transaction(change)
  } catch (error) {
    markUnsettled(client)
    throw error
  }
}

/** Sends one queued entry and keeps its receipt. The node deduplicates by operation ID, so the
 * ordinary queue reaching the same entry meanwhile only repeats the receipt. */
async function deliver(client: NodeClient, entry: Entry): Promise<void> {
  const operation = entry.operation_id
  let receipt: Receipt
  try {
    const channel = internals(client).channel
    if (!channel) throw new ChannelError('disconnected')
    receipt = { result: await channel.request(entry.method, entry.params, operation) }
  } catch (error) {
    if (
      !(error instanceof ChannelError) ||
      ['disconnected', 'outcome_unknown', 'storage_unavailable'].includes(error.code)
    ) {
      // The entry and its ID stay queued: a retry repeats this action, never a new one.
      markUnsettled(client, operation)
      throw error
    }
    // Context methods explain a refusal in words; the ordinary queue keeps the same form.
    const explained = /^(command|integration)\.context\.v1\./.test(entry.method)
    receipt = {
      error: explained ? `${error.code}: ${error.message}` : error.code,
      details: error.details,
    }
  }
  await commit(client, (s) => {
    const request = { method: entry.method, params: entry.params }
    s.operationRequests ??= {}
    s.operationRequests[operation] = request
    s.results[operation] ??= { ...receipt, request }
    s.outbox = s.outbox.filter((e) => e.operation_id !== operation)
  })
}

/** The session and delegation IDs that mean the same chat as this entry. */
function chatOf(state: ClientState, entry: Entry): Set<string> {
  const { session_id, delegation_id } = entry.params as Record<string, string | undefined>
  const ids = new Set([session_id, delegation_id].filter((id): id is string => !!id))
  for (const { child } of Object.values((state as NodeClientState).delegation?.tasks ?? {}))
    if (child && (ids.has(child.session_id) || ids.has(child.delegation_id)))
      ids.add(child.session_id).add(child.delegation_id)
  return ids
}

/** What the owner queued for the same chat before this Stop, in order. */
function beforeStop(state: ClientState, at: number): Entry[] {
  const ids = chatOf(state, state.outbox[at])
  return state.outbox.slice(0, at).filter((entry) => {
    if (!/^(session|delegation)\.|^review\.submit$/.test(entry.method)) return false
    const { session_id, delegation_id } = entry.params as Record<string, string | undefined>
    return ids.has(session_id ?? '') || ids.has(delegation_id ?? '')
  })
}

/** Sends one admitted control past the queue. */
export async function flushControl(client: NodeClient, operation: string): Promise<void> {
  if (!internals(client).channel) return client.flush()
  const { entry, earlier, review, again } = await commit(client, (s) => {
    const at = s.outbox.findIndex((e) => e.operation_id === operation)
    const entry = s.outbox[at]
    const earlier = entry && STOPS.has(entry.method) ? beforeStop(s, at) : []
    // The node reads the reviewed files before it takes a review, so Stop can overtake one.
    // A second Stop waits behind it, ahead of anything the owner writes later.
    const review = earlier.findLastIndex((e) => e.method === 'review.submit')
    let again: Entry | undefined
    if (review >= 0) {
      const { session_id } = earlier[review].params as { session_id: string }
      again = { operation_id: crypto.randomUUID(), method: 'session.stop', params: { session_id } }
      s.outbox.splice(at + 1, 0, again)
    }
    return { entry, earlier, review, again }
  })
  // The ordinary queue may have settled it already.
  if (!entry) return
  // The node commits these in the order they arrive on the socket: they leave right before the
  // Stop, and a slow or lost reply to one of them never holds it back.
  for (const [index, e] of earlier.entries())
    void deliver(client, e)
      .then(() => (again && index === review ? deliver(client, again) : undefined))
      .catch((error) => console.debug('[Abele node] message before Stop still unconfirmed', error))
  await deliver(client, entry)
}

/** The SDK tracks in-flight messages and determines which repository writes they can pass. */
export function flushMessage(client: NodeClient, operation: string): Promise<void> {
  return client.flush(operation)
}

/** Controls issued through the SDK's own methods take the same way out. */
export function installNodeOutbox(client: NodeClient): void {
  const target = internals(client)
  if (!target.mutation || !target.enqueue) return
  const flush = client.flush.bind(client)
  client.flush = async (operation) => {
    try {
      await flush(operation)
      const state = unsettled.get(client)
      state?.operations.delete(operation)
      if (!state?.operations.size) unsettled.delete(client)
    } catch (error) {
      markUnsettled(client, operation)
      throw error
    }
  }
  const mutation = target.mutation.bind(client)
  const settle = async (operation: string) => {
    await flushControl(client, operation)
    const receipt: Receipt | undefined = await client.operationResult(operation)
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
    return responseSchema(PromptSchema).parse(
      await target.mutation('prompt.answer', params)
    ) as Awaited<ReturnType<NodeClient['answerPrompt']>>
  }
}

/** Entries left behind by a lost reply are sent again with their IDs while the socket is up. */
export async function retryNodeOutbox(client: NodeClient): Promise<void> {
  const state = unsettled.get(client)
  if (!state || state.busy || !client.connected || Date.now() < state.at) return
  state.busy = true
  try {
    for (const operation of [...state.operations]) {
      if (!client.connected) break
      try {
        await client.flush(operation)
      } catch (error) {
        console.debug('[Abele node] queued action still unconfirmed', error)
      }
    }
    state.at = Date.now() + state.delay
    state.delay = Math.min(state.delay * 2, RETRY_MAX_MS)
  } finally {
    state.busy = false
  }
}
