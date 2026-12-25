import type { MessageComment } from '../types'

/** Unconfirmed comment operations, keyed by their stable identity. */
export class ChatMetadataIntent {
  private readonly comments = new Map<string, { comment?: MessageComment }>()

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
    return () => {
      for (const [id, edit] of pending) {
        if (this.comments.get(id) === edit) this.comments.delete(id)
      }
    }
  }

  clear(): void {
    this.comments.clear()
  }
}
