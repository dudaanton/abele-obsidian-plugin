import { mergeQueueWithdrawals } from '../queueWithdrawals'
import type { ChatMetadata } from '../types'
import { MetadataRecordReader, applyMetadataRecord } from '../chatMetadataRecord'
import {
  IMMEDIATE_CHAT_LENGTH,
  finishChatWork,
  finishChatWorkCooperatively,
} from './cooperativeWork'
import { isMetadataLine, logLines, parseLegacy } from './chatRecords'

/** Kept self-contained with the log codec: only positive records retire an identity. */
function settledAttention(state: NonNullable<ChatMetadata['attention']> = {}): Set<string> {
  const settled = new Set(state.resolved ?? [])
  for (const error of state.errors ?? []) if (error.seen) settled.add(error.id)
  if (state.run?.status === 'done') settled.add(state.run.id)
  if (state.question && ['answered', 'cancelled'].includes(state.question.status))
    settled.add(state.question.id)
  // Metadata is appended on every checkpoint. Avoid allocating entry tuples and several
  // intermediate arrays for every historical copy of the (potentially large) tool ledger.
  for (const id of Object.keys(state.tools ?? {})) if (state.tools![id] === 'done') settled.add(id)
  return settled
}

/**
 * The metadata alone, for the history list.
 *
 * In a log the current metadata is the *last* meta record, not the first — a renamed chat
 * appends a new one. Finding it needs the file's lines but parses only the records that could
 * be metadata, which in a long conversation is a handful out of thousands.
 */
export function parseChatMetadata(content: string): ChatMetadata | null {
  return finishChatWork(chatMetadataSteps(content))
}

export async function appendedChatMetadata(
  data: string,
  previous: ChatMetadata
): Promise<ChatMetadata> {
  const steps = chatMetadataSteps(data, previous)
  return (
    (data.length <= IMMEDIATE_CHAT_LENGTH
      ? finishChatWork(steps)
      : await finishChatWorkCooperatively(steps)) ?? previous
  )
}

export function parseChatMetadataCooperatively(content: string): Promise<ChatMetadata | null> {
  if (content.length <= IMMEDIATE_CHAT_LENGTH) return Promise.resolve(parseChatMetadata(content))
  return finishChatWorkCooperatively(chatMetadataSteps(content))
}

function* chatMetadataSteps(
  content: string,
  metadata: ChatMetadata | null = null
): Generator<void, ChatMetadata | null> {
  const reader = new MetadataRecordReader()
  for (const line of logLines(content)) {
    yield
    if (!isMetadataLine(line)) continue
    try {
      metadata = mergeMetadataEvidence(applyMetadataRecord(reader.read(line), metadata), metadata)
    } catch {
      continue
    }
  }
  return metadata ?? parseLegacy(content).metadata
}

/** Metadata remains last-wins except for irreversible, disk-recorded attention decisions. */
export function mergeMetadataEvidence(
  current: ChatMetadata,
  previous: ChatMetadata | null
): ChatMetadata {
  const state = current.attention ?? {}
  const prior = previous?.attention ?? {}
  const settled = settledAttention(prior)
  const currentSettled = settledAttention(state)
  const extra: string[] = []
  for (const id of settled) if (!currentSettled.has(id)) extra.push(id)
  const accepted: [string, NonNullable<typeof prior.tools>[string]][] = []
  for (const id of Object.keys(prior.tools ?? {})) {
    const phase = prior.tools![id]
    if (phase !== 'done' && !state.tools?.[id] && !currentSettled.has(id))
      accepted.push([id, phase])
  }
  const allSettled = settled
  for (const id of currentSettled) allSettled.add(id)
  const staleError = state.errors?.some((error) => !error.seen && allSettled.has(error.id))
  const staleQuestion =
    state.question &&
    allSettled.has(state.question.id) &&
    ['waiting', 'interrupted'].includes(state.question.status)
  const attention =
    extra.length || accepted.length || staleError || staleQuestion
      ? {
          ...state,
          ...(extra.length
            ? { resolved: [...new Set([...(state.resolved ?? []), ...extra])] }
            : {}),
          ...(accepted.length
            ? { tools: { ...Object.fromEntries(accepted), ...state.tools } }
            : {}),
          ...(state.errors
            ? {
                errors: state.errors.map((error) =>
                  allSettled.has(error.id) ? { ...error, seen: true } : error
                ),
              }
            : {}),
          ...(state.question &&
          allSettled.has(state.question.id) &&
          ['waiting', 'interrupted'].includes(state.question.status)
            ? { question: { ...state.question, status: 'cancelled' as const } }
            : {}),
        }
      : current.attention
  return {
    ...current,
    ...(current.withdrawnQueue || previous?.withdrawnQueue
      ? { withdrawnQueue: mergeQueueWithdrawals(current.withdrawnQueue, previous?.withdrawnQueue) }
      : {}),
    ...(attention ? { attention } : {}),
    ...(current.commentId === undefined && previous?.commentId
      ? { commentId: previous.commentId }
      : {}),
    ...(current.commentLocation === undefined &&
    previous?.commentLocation &&
    (current.commentId ?? previous.commentId) === previous.commentId
      ? { commentLocation: previous.commentLocation }
      : {}),
  }
}
