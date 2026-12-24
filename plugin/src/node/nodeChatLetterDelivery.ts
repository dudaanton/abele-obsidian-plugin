import type { Ref } from 'vue'
import { z } from 'zod'
import { agentText } from '@/i18n/streamBText'
import type { LetterChat } from '@/chats/chatLetters'
import { responseSchema, type JournalEvent } from '@abele/channel-protocol'
import { NodeEventSchema, validateParams } from '@abele/node-protocol'
import { expectedBinding, supportsExpectedTarget, type ChatBinding } from './expectedTarget'
import { readNodeArtifact } from './NodeChatArtifacts'
import { activeNodeLetters } from './nodeChatLetters'
import { type NodeClientState, readStore } from './NodeClientStore'
import { flushMessage } from './nodeOutbox'
import type { NodeConnection } from './NodeService'
import type { reduceTranscript } from './NodeTranscriptReducer'

/** The chat a message is delivered to, as its presenter shows it. */
export interface LetterReceiver {
  readonly reference: { sessionId: string }
  readonly connection: NodeConnection
  readonly isDestroyed: boolean
  readonly queued: Readonly<Ref<readonly unknown[]>>
  readonly projection: Readonly<Ref<ReturnType<typeof reduceTranscript>>>
  readonly messages: Readonly<Ref<ReturnType<typeof reduceTranscript>['messages']>>
  readonly nodeDescription: Readonly<Ref<unknown>>
  readonly binding: Readonly<Ref<ChatBinding | null | undefined>>
  refresh(): Promise<void>
}

/**
 * Puts another chat's message to this one and waits for its answer. Admits once, without touching
 * the composer or replaying an interrupted request.
 */
export async function deliverChatLetter(
  chat: LetterReceiver,
  text: string,
  from: LetterChat,
  signal?: AbortSignal
): Promise<string> {
  const client = chat.connection.client
  const sessionId = chat.reference.sessionId
  let verifiedAt = 0
  const check = () => {
    if (signal?.aborted) throw new Error(agentText('chat.letterNode.stopped'))
    if (chat.isDestroyed) throw new Error(agentText('chat.letterNode.closed'))
    if (!client.connected || chat.connection.state.value !== 'connected')
      throw new Error(agentText('chat.letterNode.offline'))
  }
  const pause = async () => {
    await new Promise((resolve) => window.setTimeout(resolve, 100))
    check()
    if (Date.now() - verifiedAt > 5000) await verifySession()
  }
  const verifySession = async () => {
    try {
      await client.getSession(sessionId)
      verifiedAt = Date.now()
    } catch {
      check()
      throw new Error(agentText('chat.letterNode.unaccepted'))
    }
  }
  check()
  await verifySession()
  await chat.refresh()
  while (
    chat.queued.value.length ||
    chat.projection.value.activeRuns.length ||
    chat.projection.value.queuedInputs.length ||
    chat.projection.value.prompts.some((prompt) => prompt.state === 'pending')
  ) {
    await pause()
    await chat.refresh()
  }
  const operation_id = crypto.randomUUID()
  const letters = z
    .object({ supported_capabilities: z.array(z.string()) })
    .safeParse(chat.nodeDescription.value)
  const nativeLetters =
    letters.success && letters.data.supported_capabilities.includes('session_letters_v1')
  const params = validateParams('session.send', {
    session_id: sessionId,
    text,
    observed_seq: await client.cursor(sessionId),
    ...(nativeLetters ? { sender: { id: from.id, title: from.title } } : {}),
    ...(supportsExpectedTarget(chat.nodeDescription.value) && expectedBinding(chat.binding.value)
      ? { expected_target: expectedBinding(chat.binding.value) }
      : {}),
  })
  activeNodeLetters.add(operation_id)
  // Keep the terminal mapping even if a busy journal advances beyond the device window.
  const endings: JournalEvent[] = []
  const stop = client.onEvent((event) => {
    if (
      event.stream_id === sessionId &&
      ['turn.completed', 'input.reply', 'input.failed', 'input.cancelled'].includes(event.type)
    )
      endings.push(event)
  })
  let completed = false
  try {
    await client.store.transaction((raw) => {
      check()
      const state = raw as NodeClientState
      state.nodeLetters ??= {}
      state.nodeLetters[operation_id] = { sessionId, from, status: 'pending' }
      state.operationRequests ??= {}
      state.operationRequests[operation_id] = { method: 'session.send', params }
      state.outbox.push({ operation_id, method: 'session.send', params })
    })
    console.debug('[Abele chat message]', { from: from.id, to: sessionId, phase: 'submitted' })
    let flushed = false
    let failure: unknown
    void flushMessage(client, operation_id).then(
      () => {
        flushed = true
      },
      (error) => {
        failure = error
        flushed = true
      }
    )
    while (!flushed) await pause()
    if (failure) {
      check()
      throw new Error(agentText('chat.letterNode.unaccepted'))
    }
    const receipt = await client.operationResult(operation_id)
    const result = receipt?.result as { input_id?: string } | undefined
    if (receipt?.error || !result?.input_id)
      throw new Error(agentText('chat.letterNode.unaccepted'))
    const inputId = result.input_id
    await client.store.transaction((raw) => {
      ;(raw as NodeClientState).nodeLetters[operation_id].inputId = inputId
    })
    await chat.refresh()
    for (;;) {
      check()
      if (nativeLetters) {
        const events = await readStore(client.store, (state) => [
          ...(state.events[sessionId] ?? []),
          ...endings,
        ])
        const reply = events.find(
          (event) =>
            event.type === 'input.reply' &&
            (event.data as { input_id?: string }).input_id === inputId
        )
        if (reply) {
          const data = z
            .object({
              turn_id: z.string().nullable(),
              outcome: z.string(),
              final_reply: z
                .object({ message_id: z.string(), event_seqs: z.array(z.number()) })
                .nullable(),
            })
            .parse(reply.data)
          if (data.outcome !== 'success') throw new Error(agentText('chat.letterNode.separate'))
          if (!data.final_reply || !data.turn_id)
            throw new Error(agentText('chat.letterNode.empty'))
          const blocks = await Promise.all(
            data.final_reply.event_seqs.map(async (seq) => {
              const retained = events.find((event) => event.seq === seq)
              if (retained) return retained
              const raw = await client.request('stream.read', {
                stream_id: sessionId,
                after_seq: seq - 1,
                limit: 1,
              })
              const page = Array.isArray(raw)
                ? raw.map((event) => responseSchema(NodeEventSchema).parse(event))
                : []
              const event = page.find((event) => event.stream_id === sessionId && event.seq === seq)
              if (!event) throw new Error(agentText('chat.letterNode.empty'))
              return event
            })
          )
          const answer = (
            await Promise.all(
              blocks.map(async (event) => {
                const block = event.data as {
                  turn_id?: string
                  update?: { kind: string; message_id?: string; text?: string }
                  text?: string
                  artifact_id?: string
                }
                if (
                  event.type === 'session.update' &&
                  block.turn_id === data.turn_id &&
                  block.update?.kind === 'agent_message' &&
                  block.update.message_id === data.final_reply!.message_id
                )
                  return block.update.text ?? ''
                if (event.type === 'content.delta')
                  return block.artifact_id
                    ? readNodeArtifact(client, block.artifact_id, sessionId)
                    : (block.text ?? '')
                throw new Error(agentText('chat.letterNode.empty'))
              })
            )
          ).join('')
          if (!answer.trim()) throw new Error(agentText('chat.letterNode.empty'))
          await client.store.transaction((raw) => {
            Object.assign((raw as NodeClientState).nodeLetters[operation_id], {
              turnId: data.turn_id,
              status: 'completed',
            })
          })
          completed = true
          await chat.refresh()
          console.debug('[Abele chat message]', {
            from: from.id,
            to: sessionId,
            phase: 'answered',
          })
          return answer
        }
        const failed = events.some(
          (event) =>
            ['input.failed', 'input.cancelled'].includes(event.type) &&
            (event.data as { input_id?: string }).input_id === inputId
        )
        if (failed) throw new Error(agentText('chat.letterNode.unaccepted'))
        await pause()
        continue
      }
      const end = await readStore(client.store, (state) =>
        [...endings, ...(state.events[sessionId] ?? [])].find((event) => {
          const data = event.data as { input_ids?: string[] }
          return event.type === 'turn.completed' && data.input_ids?.includes(inputId)
        })
      )
      if (end) {
        const data = end.data as { input_ids: string[]; turn_id: string; outcome: string }
        if (data.outcome !== 'success' || data.input_ids.length !== 1)
          throw new Error(agentText('chat.letterNode.separate'))
        await chat.refresh()
        const answer = chat.messages.value.findLast(
          (message) => message.role === 'assistant' && message.nodeTurnId === data.turn_id
        )?.content
        if (!answer?.trim()) throw new Error(agentText('chat.letterNode.empty'))
        await client.store.transaction((raw) => {
          Object.assign((raw as NodeClientState).nodeLetters[operation_id], {
            turnId: data.turn_id,
            status: 'completed',
          })
        })
        completed = true
        await chat.refresh()
        console.debug('[Abele chat message]', { from: from.id, to: sessionId, phase: 'answered' })
        return answer
      }
      await pause()
    }
  } finally {
    stop()
    await client.store
      .transaction((raw) => {
        const state = raw as NodeClientState
        state.outbox = state.outbox.filter((entry) => entry.operation_id !== operation_id)
        if (!completed && state.nodeLetters?.[operation_id])
          state.nodeLetters[operation_id].status = 'interrupted'
      })
      .finally(() => activeNodeLetters.delete(operation_id))
  }
}
