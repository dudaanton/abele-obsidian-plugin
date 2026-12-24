import { UiError, uiMessage } from '@/i18n/streamBErrors'
import { agentText } from '@/i18n/streamBText'
import { responseSchema, type JournalEvent } from '@abele/channel-protocol'
import { NodeEventSchema } from '@abele/node-protocol'
import { type NodeClientState, readStore } from './NodeClientStore'
import type { NodeConnection } from './NodeService'

export const NORMALIZED_ARTIFACT_EVENTS = new Set([
  'claude.message.final',
  'claude.tool.call',
  'claude.tool.result',
  'claude.thinking',
  'claude.block.delta',
  'pi.message.start',
  'pi.message.delta',
  'pi.message.final',
  'pi.tool.call',
  'pi.tool.update',
  'pi.tool.result',
])
/** Immutable bytes that cannot be projected; transport/storage failures are retryable. */
class UnusableArtifactError extends UiError {}
/** Tool outputs kept on the device across all chats; the oldest leave first. */
const ARTIFACT_CACHE = 256

/** What filling in a transcript needs of the chat it belongs to. */
export interface ChatArtifactsOwner {
  client(): NodeConnection['client']
  nodeId: string
  /** Every event the chat holds now, shown or scrolled away. */
  shown(): JournalEvent[]
  report(error: unknown): void
}

/** An artifact whole, from the node page by page; its bytes never change once written. */
export async function readNodeArtifact(
  client: NodeConnection['client'],
  artifactId: string,
  sessionId: string
): Promise<string> {
  const parts: Uint8Array[] = []
  let offset = 0
  while (true) {
    const result = (await client.request('artifact.read', {
      session_id: sessionId,
      artifact_id: artifactId,
      offset,
      length: 128 * 1024,
    })) as { offset: number; total: number; base64: string }
    if (
      !result ||
      result.offset !== offset ||
      !Number.isSafeInteger(result.total) ||
      result.total < offset ||
      result.total > 1024 * 1024 ||
      typeof result.base64 !== 'string'
    )
      throw new UnusableArtifactError(uiMessage('streamB.invalidNodeArtifact.2e5eda'))
    let bytes: Uint8Array
    try {
      bytes = Uint8Array.from(atob(result.base64), (char) => char.charCodeAt(0))
    } catch {
      throw new UnusableArtifactError(uiMessage('streamB.invalidArtifactEncoding.f399e3'))
    }
    if (
      bytes.length > 128 * 1024 ||
      offset + bytes.length > result.total ||
      (!bytes.length && offset < result.total)
    )
      throw new UnusableArtifactError(uiMessage('streamB.incompleteNodeArtifact.895d5f'))
    parts.push(bytes)
    offset += bytes.length
    if (offset >= result.total) break
  }
  const all = new Uint8Array(offset)
  let start = 0
  for (const part of parts) {
    all.set(part, start)
    start += part.length
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(all)
  } catch {
    throw new UnusableArtifactError(uiMessage('streamB.invalidArtifactEncoding.f399e3'))
  }
}

/** Tool outputs and inherited events of one open chat, read from the node once and kept. */
export class NodeChatArtifacts {
  private readonly inheritedPrefixes = new Map<string, Promise<JournalEvent[]>>()
  private readonly unusableArtifacts = new Set<string>()
  /** Outputs of the open transcript: the device cache is shared and may drop any of them. */
  private outputs: Record<string, Record<string, unknown>> = {}

  constructor(private readonly owner: ChatArtifactsOwner) {}

  /** Keeps the outputs the transcript was just drawn with. */
  keep(outputs: Record<string, Record<string, unknown>>): void {
    this.outputs = outputs
  }
  /** An output read by hand is usable again, whatever the last try said. */
  retry(id: string): void {
    this.unusableArtifacts.delete(id)
  }
  clear(): void {
    this.inheritedPrefixes.clear()
    this.outputs = {}
  }
  async hydrate(
    active: readonly JournalEvent[],
    artifactData: Record<string, Record<string, unknown>>,
    signal?: AbortSignal
  ): Promise<JournalEvent[]> {
    const client = this.owner.client()
    const hydrated: JournalEvent[] = []
    for (const event of active) {
      signal?.throwIfAborted()
      const data = event.data as Record<string, unknown>
      const id = data?.artifact_id
      // A record the node mapped is shown through its updates: nothing to read back.
      if (
        typeof id === 'string' &&
        data.mapped !== true &&
        NORMALIZED_ARTIFACT_EVENTS.has(event.type)
      ) {
        if (!artifactData[id] && this.outputs[id]) artifactData[id] = this.outputs[id]
        if (!artifactData[id]) {
          const cached = await readStore(client.store, (state) => state.artifactData?.[id])
          if (cached) artifactData[id] = { ...cached }
        }
        if (!artifactData[id] && client.connected && !this.unusableArtifacts.has(id)) {
          try {
            artifactData[id] = await this.cache(
              id,
              await readNodeArtifact(client, id, event.stream_id)
            )
          } catch (error) {
            if (error instanceof UnusableArtifactError) this.unusableArtifacts.add(id)
            this.owner.report(error)
          }
        }
        if (artifactData[id]) {
          hydrated.push({
            ...event,
            data: {
              ...artifactData[id],
              run_id: data.run_id,
              ...(data.late ? { late: true } : {}),
            },
          })
          continue
        }
      }
      hydrated.push(event)
    }
    return hydrated
  }

  /** The first `before` events of a session, which a restored one starts with. */
  readPrefix(
    session: string,
    before: number,
    cache = true,
    signal?: AbortSignal
  ): Promise<JournalEvent[]> {
    const key = `${session}:${before}`
    const cached = cache ? this.inheritedPrefixes.get(key) : undefined
    if (cached) return cached
    const pending = (async () => {
      const events: JournalEvent[] = []
      while (events.length < before) {
        signal?.throwIfAborted()
        const raw = await this.owner.client().request('stream.read', {
          stream_id: session,
          after_seq: events.length,
          limit: Math.min(256, before - events.length),
        })
        const page = Array.isArray(raw)
          ? raw.map((event) => responseSchema(NodeEventSchema).parse(event))
          : []
        const after = events.length
        if (
          !page.length ||
          page.length > before - after ||
          page.some(
            (event, index) =>
              event.seq !== after + index + 1 ||
              event.stream_id !== session ||
              event.node_id !== this.owner.nodeId
          )
        )
          throw new Error(agentText('streamB.nodeHistoryCannotRead'))
        events.push(...page)
      }
      return events
    })().catch((error: unknown) => {
      if (cache) this.inheritedPrefixes.delete(key)
      throw error
    })
    if (cache) this.inheritedPrefixes.set(key, pending)
    return pending
  }

  async cache(id: string, text: string): Promise<Record<string, unknown>> {
    let payload: unknown
    try {
      payload = JSON.parse(text)
    } catch {
      throw new UnusableArtifactError(uiMessage('streamB.invalidNormalizedArtifactJson.e7d91a'))
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload))
      throw new UnusableArtifactError(uiMessage('streamB.invalidNormalizedArtifact.035180'))
    const data = payload as Record<string, unknown>
    await this.owner.client().store.transaction((raw) => {
      const cache = ((raw as NodeClientState).artifactData ??= {})
      delete cache[id]
      cache[id] = data
      // The node keeps the originals. What this chat shows stays, or it would be read again.
      const shown = new Set(
        this.owner
          .shown()
          .map((event) => (event.data as Record<string, unknown> | undefined)?.artifact_id)
      )
      let excess = Object.keys(cache).length - ARTIFACT_CACHE
      for (const old of Object.keys(cache)) {
        if (excess <= 0) break
        if (old === id || shown.has(old)) continue
        delete cache[old]
        --excess
      }
    })
    return data
  }
}
