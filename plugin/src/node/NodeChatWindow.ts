import { UiError, uiMessage } from '@/i18n/streamBErrors'
import { shallowRef } from 'vue'
import { responseSchema, type JournalEvent } from '@abele/channel-protocol'
import { NodeEventSchema } from '@abele/node-protocol'
import type { NodeConnection } from './NodeService'
import type { reduceTranscript } from './NodeTranscriptReducer'
import { SESSION_WINDOW, catchUp, openWindow, windowAt } from './sessionWindow'

/** What the window needs of the chat it is opened on. */
export interface ChatWindowOwner {
  client(): NodeConnection['client']
  nodeId: string
  sessionId: string
  report(error: unknown): void
}

/**
 * The events of a session one open chat shows. The device keeps a moving window of the journal;
 * this one keeps recent complete turns while that window advances, and what was paged back to.
 */
export class NodeChatWindow {
  /** Recent complete turns stay visible while the durable device window advances. */
  readonly events = new Map<number, JournalEvent>()
  head = 0
  /** Earlier events read from the node page by page as the person scrolls back; never stored. */
  readonly older = shallowRef<JournalEvent[]>([])
  /** The session as the node describes it: its record, when its first events are not held here. */
  readonly record = shallowRef<NonNullable<ReturnType<typeof reduceTranscript>['session']>>()
  private subscribedOnce = false

  constructor(private readonly owner: ChatWindowOwner) {}

  /**
   * A burst can overtake a device window between draws. Read the missing interval
   * before joining it, so a partial tool call cannot swallow an intervening turn.
   */
  async fillGap(latest: number, first: number): Promise<void> {
    const client = this.owner.client()
    if (!client.connected)
      throw new UiError(uiMessage('streamB.couldNotReadEarlierMessages.5f0162'))
    let after = latest
    while (after < first - 1) {
      const limit = Math.min(256, first - after - 1)
      const raw = await client.request('stream.read', {
        stream_id: this.owner.sessionId,
        after_seq: after,
        limit,
      })
      const page = Array.isArray(raw)
        ? raw.map((e) => responseSchema(NodeEventSchema).parse(e))
        : []
      if (
        !page.length ||
        page.length > limit ||
        page.some(
          (e, i) =>
            e.seq !== after + i + 1 ||
            e.stream_id !== this.owner.sessionId ||
            e.node_id !== this.owner.nodeId
        )
      )
        throw new UiError(uiMessage('streamB.couldNotReadEarlierMessages.5f0162'))
      for (const event of page) this.events.set(event.seq, event)
      after = page.at(-1).seq
    }
  }

  /** Adds what the device holds now to what is shown; `latest` is the head before that. */
  join(history: readonly JournalEvent[], latest: number): JournalEvent[] {
    for (const event of history) {
      this.events.set(event.seq, event)
      this.head = Math.max(this.head, event.seq)
    }
    let visible = [...this.events.values()].sort((a, b) => a.seq - b.seq)
    // A view left open for days must not become a second, unbounded journal. Evict
    // complete old turns as live work advances; explicit paging does not move the tail.
    // Keep an unfinished turn intact, including its tool calls and streamed deltas.
    if (this.head > latest && visible.length > SESSION_WINDOW * 3) {
      const cutoff = visible.length - SESSION_WINDOW * 3
      const boundary = visible.slice(0, cutoff).findLast((e) => e.type === 'turn.completed')
      if (boundary) {
        for (const event of visible) {
          if (event.seq <= boundary.seq) this.events.delete(event.seq)
        }
        this.older.value = this.older.value.filter((e) => e.seq > boundary.seq)
        visible = visible.filter((e) => e.seq > boundary.seq)
      }
    }
    return visible
  }

  /**
   * Subscribes at the session's end: a long journal is not replayed to this device (see
   * `sessionWindow.ts`); its record is read on its own, as its first events may not be here.
   */
  async subscribe(): Promise<void> {
    const client = this.owner.client()
    const id = this.owner.sessionId
    const opening = !this.subscribedOnce
    const adoptWindow = (window: Awaited<ReturnType<typeof openWindow>>) => {
      // A new view may first show a stale device cache. The initial jump still opens at
      // the tail; it must not turn that old cache into a request for the entire journal.
      // Later reconnects preserve what the person has already been reading in this view.
      if (!opening || !window?.jumped) return
      this.events.clear()
      this.head = 0
      this.older.value = []
    }
    let window = await openWindow(client, id)
    adoptWindow(window)
    // The window comes in pages, kept at once; the subscription then starts near the head.
    if (window) await catchUp(client, id, window.head).catch((e: unknown) => this.owner.report(e))
    const answer = (await client.subscribe(id)) as { head_seq?: unknown } | undefined
    // A node without stream.head says where the journal ends in the subscription's answer: a
    // device far behind starts again at the window, before much of the journal has come.
    if (!window && Number.isSafeInteger(answer?.head_seq)) {
      window = await windowAt(client, id, answer.head_seq as number)
      adoptWindow(window)
      if (window.jumped) {
        await catchUp(client, id, window.head).catch((e: unknown) => this.owner.report(e))
        await client.subscribe(id)
      }
    }
    this.subscribedOnce = true
    if (window && window.from > 1 && !this.record.value)
      try {
        this.record.value = await client.getSession(id)
      } catch (error) {
        console.debug('[Abele node] session record unavailable', error)
      }
  }
}
