import { reactive } from 'vue'

export interface CommentDraft {
  body: string
  /** A comment or merge is on its way: a box opened again meanwhile must not send it twice. */
  busy: boolean
}

const drafts = new Map<string, CommentDraft>()

/**
 * What is typed under an issue or pull request, kept while the plugin runs. The box comes and
 * goes with the tab it is on; the text stays until it is sent.
 */
export function commentDraft(key: string): CommentDraft {
  let draft = drafts.get(key)
  if (!draft) {
    draft = reactive({ body: '', busy: false })
    drafts.set(key, draft)
  }
  return draft
}
