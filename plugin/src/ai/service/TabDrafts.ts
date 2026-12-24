import { ref, watch } from 'vue'
import { debounceSave } from '@/helpers/beforeHidden'
import { GlobalStore } from '@/stores/GlobalStore'
import type { ChatService } from '../ChatService'
import type { ChatSession } from '../ChatSession'
import { isChatLog } from '../chatText'
import { hasDraft, restoreDraft, savedDrafts, type SavedDraft } from '../savedDrafts'

/** The live tabs whose composers are kept. */
export type DraftsHost = Pick<ChatService, 'activeTabId' | 'saveTabs' | 'sessions' | 'tabOrder'>

/**
 * What is typed in the tabs and not sent, for the saved layout to carry, and what was typed in
 * chats that are gone since.
 *
 * It decides when a change to a draft is worth saving the layout for: a moment after typing, and
 * at once when a draft is sent or cleared. `TabLayout` writes and reads the layout itself.
 */
export class TabDrafts {
  /** Tabs whose draft is in the saved layout: one that is sent or cleared goes from it at once. */
  private readonly kept = new Set<string>()
  private readonly saveLater = debounceSave(() => this.host.saveTabs(), 1000)
  private readonly stopDrafts: () => void
  private readonly stopUnsent: () => void
  /** Words whose chat is gone, until another takes them. */
  readonly unsentWords = ref('')
  /** Vault paths of the files that went with them. */
  readonly unsentFiles = ref<string[]>([])

  constructor(
    private readonly host: DraftsHost,
    tabsRestored: () => boolean
  ) {
    const draftOf = (id: string) => host.sessions.get(id)?.draft.value
    this.stopDrafts = watch(
      () =>
        host.tabOrder.value.map((id) => {
          const draft = draftOf(id)
          // The paths, not the list: a file is taken off it in place.
          const files = draft?.attachments.map((file) => file.path)
          return [id, draft?.text, files, draft?.editingDraftId] as const
        }),
      () => {
        if (!tabsRestored()) return
        if ([...this.kept].some((id) => !hasDraft(draftOf(id)))) host.saveTabs()
        else if (host.tabOrder.value.some((id) => hasDraft(draftOf(id)))) this.saveLater()
      }
    )
    this.stopUnsent = watch([this.unsentWords, this.unsentFiles], () => {
      if (tabsRestored()) host.saveTabs()
    })
  }

  keepUnsent(words: string, files: string[] = []): void {
    this.unsentWords.value = [this.unsentWords.value, words].filter(Boolean).join(' ')
    if (files.length) this.unsentFiles.value = [...new Set([...this.unsentFiles.value, ...files])]
  }

  /** The same for a draft read from the device, whatever is in it. */
  keepUnsentDraft({ text, attachments }: SavedDraft): void {
    this.keepUnsent(
      typeof text === 'string' ? text : '',
      Array.isArray(attachments) ? attachments : []
    )
  }

  /** What waits for a chat to take it, as the layout saves it. */
  get unsent(): SavedDraft | undefined {
    if (!this.unsentWords.value && !this.unsentFiles.value.length) return undefined
    return { text: this.unsentWords.value, attachments: [...this.unsentFiles.value] }
  }

  /** The drafts of these tabs as the layout is about to save them, one per tab. */
  take(ids: readonly string[]): (SavedDraft | undefined)[] {
    this.saveLater.cancel()
    const drafts = savedDrafts(
      ids.map((id) => this.host.sessions.get(id)?.draft.value),
      Math.max(0, ids.indexOf(this.host.activeTabId.value ?? ''))
    )
    this.kept.clear()
    ids.forEach((id, at) => drafts[at] && this.kept.add(id))
    return drafts
  }

  /** The layout went to the device without them. Answers whether it had any to lose. */
  dropped(): boolean {
    const had = this.kept.size > 0
    this.kept.clear()
    return had
  }

  /** Puts a saved draft back in its chat. Answers false where something was typed there meanwhile. */
  putBack(session: ChatSession, draft: SavedDraft): boolean {
    const { app } = GlobalStore.getInstance()
    if (!restoreDraft(app, session.draft.value, draft, session.messages.value)) return false
    // Attaching a file let the agent read it. A chat with a file of its own has that saved there.
    if (!session.currentChatFile.value)
      for (const { path } of session.draft.value.attachments)
        if (!isChatLog(path)) session.scopeResolver.addFile(path)
    return true
  }

  /** Saves what is still waiting to be, then stops following the tabs. */
  destroy(): void {
    this.saveLater.flush()
    this.stopDrafts()
    this.stopUnsent()
  }
}
