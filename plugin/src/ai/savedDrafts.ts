import { TFile, type App } from 'obsidian'
import type { ChatDraft, ChatMessage } from './types'

/** What a tab's composer held, kept with the tab in this device's own store. */
export interface SavedDraft {
  text: string
  /** Vault paths. */
  attachments?: string[]
  imageReferences?: Record<string, string>
  editingDraftId?: string
}

/**
 * All of the drafts together, in characters. The store they go to is small and written while
 * somebody types: one book pasted into a composer must not make it slow, or fail for every tab.
 */
const ROOM = 300_000

export const hasDraft = (draft?: ChatDraft | null): boolean =>
  !!draft && (draft.text.trim().length > 0 || draft.attachments.length > 0)

/** One per tab, in the order given; `first` has the first claim on the room there is. */
export function savedDrafts(
  drafts: readonly (ChatDraft | undefined)[],
  first: number
): (SavedDraft | undefined)[] {
  let room = ROOM
  const save = (draft?: ChatDraft): SavedDraft | undefined => {
    if (!draft || !hasDraft(draft)) return undefined
    if (draft.text.length > room) {
      console.debug('[Abele chat] draft too long to keep', { length: draft.text.length })
      return undefined
    }
    room -= draft.text.length
    return {
      text: draft.text,
      ...(draft.attachments.length ? { attachments: draft.attachments.map((f) => f.path) } : {}),
      ...(draft.imageReferences ? { imageReferences: draft.imageReferences } : {}),
      ...(draft.editingDraftId ? { editingDraftId: draft.editingDraftId } : {}),
    }
  }
  const out: (SavedDraft | undefined)[] = drafts.map((): undefined => undefined)
  out[first] = save(drafts[first])
  drafts.forEach((draft, at) => {
    if (at !== first) out[at] = save(draft)
  })
  return out
}

/** Puts a kept draft back, in place. Answers false where something was typed there meanwhile. */
export function restoreDraft(
  app: App,
  draft: ChatDraft,
  saved: SavedDraft,
  messages: readonly ChatMessage[]
): boolean {
  if (hasDraft(draft)) return false
  draft.text = typeof saved.text === 'string' ? saved.text : ''
  draft.attachments = (Array.isArray(saved.attachments) ? saved.attachments : [])
    .map((path) => app.vault.getAbstractFileByPath(path))
    .filter((file): file is TFile => file instanceof TFile)
  draft.imageReferences = Object.fromEntries(
    draft.attachments.flatMap(({ path }) => {
      const link = saved.imageReferences?.[path]
      return typeof link === 'string' && link ? [[path, link]] : []
    })
  )
  // The message it was an edit of may have gone meanwhile; the words are then a new message.
  if (messages.some((message) => message.id === saved.editingDraftId && message.draft))
    draft.editingDraftId = saved.editingDraftId
  return true
}
