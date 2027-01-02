import { shallowRef, type ShallowRef } from 'vue'
import { uiTimers } from '@/helpers/viewDocument'
import { chatActivity, type ChatActivity } from './ChatActivity'

export type SeenMark = [identity: string, at: number, path?: string, completion?: string]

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
  private readonly watermarks = new Map<string, SeenMark>()
  private saveTimer?: number
  private legacyDirty = false

  constructor(
    seen: string[] = [],
    private readonly saveSeen?: (ids: string[]) => void,
    private firstUse = 0,
    marks: SeenMark[] = [],
    private readonly saveMarks?: (marks: SeenMark[]) => void,
    private readonly keepMark?: (identity: string, path: string) => boolean
  ) {
    this.seen = new Set(seen)
    this.watermarks = new Map(marks.map((mark) => [mark[0], mark]))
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
          this.watermarks.get(input.identity ?? id)?.[3] === input.completionId ||
          (input.completionAt !== undefined &&
            input.completionAt <=
              Math.max(this.firstUse, this.watermarks.get(input.identity ?? id)?.[1] ?? 0)))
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

  schedulePrune() {
    if (this.firstUse) this.saveTimer ??= uiTimers.setTimeout(() => this.flush(), 500)
  }

  flush() {
    if (this.saveTimer === undefined) return
    uiTimers.clearTimeout(this.saveTimer)
    this.saveTimer = undefined
    for (const [identity, , path] of this.watermarks.values())
      if (path && this.keepMark && !this.keepMark(identity, path)) this.watermarks.delete(identity)
    this.saveMarks?.([...this.watermarks.values()])
    if (this.legacyDirty) this.saveSeen?.([...this.seen])
    this.legacyDirty = false
  }

  acknowledge(id: string, completionId: string, identity = id, at?: number, path?: string) {
    if (!this.firstUse || id.startsWith('run:')) return
    if (at && Number.isFinite(at)) {
      if (at <= Math.max(this.firstUse, this.watermarks.get(identity)?.[1] ?? 0)) return
      this.watermarks.set(identity, path ? [identity, at, path] : [identity, at])
    } else if (path) {
      const previous = this.watermarks.get(identity)
      if (previous?.[3] === completionId) return
      this.watermarks.set(identity, [identity, previous?.[1] ?? 0, path, completionId])
    } else {
      if (this.seen.has(completionId)) return
      this.seen.add(completionId)
      this.legacyDirty = true
    }
    this.schedulePrune()
    const activity = this.rows.get(id)?.activity
    if (activity?.value.completionId === completionId && activity.value.unread) {
      const current = activity.value
      activity.value = {
        ...current,
        unread: false,
        kind: current.kind === 'finished' && current.excerpt ? 'idle' : current.kind,
      }
    }
  }
}
