import { shallowRef, type ShallowRef } from 'vue'
import { chatActivity, type ChatActivity } from './ChatActivity'

/** One independently observed slot per displayed conversation. */
export class ChatActivityIndex {
  private readonly rows = new Map<
    string,
    {
      users: number
      activity: ShallowRef<ChatActivity>
      published?: number
    }
  >()
  private readonly seen: Set<string>
  private readonly watermarks = new Map<string, number>()

  constructor(
    seen: string[] = [],
    private readonly saveSeen?: (ids: string[]) => void,
    private firstUse = 0,
    marks: [string, number][] = [],
    private readonly saveMarks?: (marks: [string, number][]) => void
  ) {
    this.seen = new Set(seen)
    this.watermarks = new Map(marks)
  }

  start(at: number) {
    this.firstUse ||= at
  }

  retain(id: string) {
    let row = this.rows.get(id)
    if (!row) {
      row = { users: 0, activity: shallowRef(chatActivity({})) }
      this.rows.set(id, row)
    }
    row.users++
    return row.activity
  }

  release(id: string) {
    const row = this.rows.get(id)
    if (row && --row.users === 0) this.rows.delete(id)
  }

  publish(id: string, input: Parameters<typeof chatActivity>[0], liveTransition = true) {
    const row = this.rows.get(id)
    if (!row) return
    const next = chatActivity({
      ...input,
      seen:
        input.completionId &&
        (id.startsWith('run:') ||
          this.seen.has(input.completionId) ||
          (input.completionAt !== undefined &&
            input.completionAt <=
              Math.max(this.firstUse, this.watermarks.get(input.identity ?? id) ?? 0)))
          ? input.completionId
          : undefined,
    })
    const previous = row.activity.value
    const now = Date.now()
    const transition =
      next.kind !== previous.kind ||
      next.queued !== previous.queued ||
      next.subject !== previous.subject ||
      next.completionId !== previous.completionId
    if (row.published !== undefined) {
      next.at =
        Math.max(
          next.at ?? 0,
          previous.at ?? 0,
          liveTransition && transition && next.kind !== 'offline' && previous.kind !== 'offline'
            ? now
            : 0
        ) || undefined
      if (!transition && now - row.published < 250 && next.at !== previous.at) next.at = previous.at
    }
    if (
      row.published === undefined ||
      (Object.keys(next) as (keyof ChatActivity)[]).some((key) => next[key] !== previous[key])
    ) {
      row.published = now
      row.activity.value = next
    }
  }

  acknowledge(id: string, completionId: string, identity = id, at?: number) {
    if (id.startsWith('run:')) return
    if (at && Number.isFinite(at)) {
      if (at <= Math.max(this.firstUse, this.watermarks.get(identity) ?? 0)) return
      this.watermarks.set(identity, at)
      this.saveMarks?.([...this.watermarks])
    } else {
      if (this.seen.has(completionId)) return
      this.seen.add(completionId)
      this.saveSeen?.([...this.seen])
    }
    const activity = this.rows.get(id)?.activity
    if (activity?.value.completionId === completionId && activity.value.unread) {
      const current = activity.value
      activity.value = {
        ...current,
        unread: false,
        kind: current.kind === 'finished' ? 'idle' : current.kind,
      }
    }
  }
}
