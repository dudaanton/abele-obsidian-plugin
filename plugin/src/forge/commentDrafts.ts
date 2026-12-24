import { reactive } from 'vue'

export interface CommentDraft {
  body: string
  /** A comment or merge is on its way: a box opened again meanwhile must not send it twice. */
  busy: boolean
  /** Why the last attempt failed. Kept here, as the box it was made in may be gone by then. */
  error: string
  /** Nobody knows whether the last attempt arrived: sending waits until a box has said so. */
  uncertain: boolean
  /** How many attempts arrived, and how many of them the conversation was refreshed for. */
  sent: number
  refreshed: number
}

const drafts = new Map<string, CommentDraft>()

/**
 * What is typed under an issue or pull request, kept while the plugin runs. The box comes and
 * goes with the tab it is on; the text stays until it is sent.
 */
export function commentDraft(key: string): CommentDraft {
  let draft = drafts.get(key)
  if (!draft) {
    draft = reactive({ body: '', busy: false, error: '', uncertain: false, sent: 0, refreshed: 0 })
    drafts.set(key, draft)
  }
  return draft
}
