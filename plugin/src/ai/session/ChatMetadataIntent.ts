import type { MessageComment } from '../types'
import type { OverrideKey, SessionOverrides } from '../agents/types'

/** Unconfirmed edits, kept until the save that includes them succeeds. */
export class ChatMetadataIntent {
  private readonly comments = new Map<string, { comment?: MessageComment }>()
  private readonly overrideKeys = new Map<OverrideKey, symbol>()

  noteOverrides(before: SessionOverrides, after: SessionOverrides): void {
    const keys = new Set([...Object.keys(before), ...Object.keys(after)] as OverrideKey[])
    for (const key of keys) {
      if (JSON.stringify(before[key]) !== JSON.stringify(after[key]))
        this.overrideKeys.set(key, Symbol())
    }
  }

  applyOverrides(saved: SessionOverrides, local: SessionOverrides): SessionOverrides {
    const overrides = { ...saved }
    for (const key of this.overrideKeys.keys()) {
      if (local[key] === undefined) delete overrides[key]
      else Object.assign(overrides, { [key]: local[key] })
    }
    return overrides
  }

  setComment(id: string, comment?: MessageComment): void {
    this.comments.set(id, { comment })
  }

  applyComments(saved: MessageComment[] = []): MessageComment[] {
    const comments = new Map(saved.map((comment) => [comment.id, comment]))
    for (const [id, edit] of this.comments) {
      if (edit.comment) comments.set(id, edit.comment)
      else comments.delete(id)
    }
    return [...comments.values()]
  }

  capture(): () => void {
    const pending = new Map(this.comments)
    const overrides = new Map(this.overrideKeys)
    return () => {
      for (const [id, edit] of pending) {
        if (this.comments.get(id) === edit) this.comments.delete(id)
      }
      for (const [key, edit] of overrides) {
        if (this.overrideKeys.get(key) === edit) this.overrideKeys.delete(key)
      }
    }
  }

  clear(): void {
    this.comments.clear()
    this.overrideKeys.clear()
  }
}
