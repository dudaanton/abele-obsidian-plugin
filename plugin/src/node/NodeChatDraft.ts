import { uiErrorMessage, uiField } from '@/i18n/streamBErrors'
import { ref, watch, type WatchStopHandle } from 'vue'
import type { ChatDraft } from '@/ai/types'
import type { NodeClientState } from './NodeClientStore'
import type { NodeConnection } from './NodeService'

type StoredDraft = NonNullable<NodeClientState['chatDrafts']>[string]

/** What the draft needs of the chat it is written in. */
export interface ChatDraftOwner {
  client(): NodeConnection['client']
  sessionId: string
  report(error: unknown): void
}

/** The words in a chat's composer and the note over them, saved on the device as they change. */
export class NodeChatDraft {
  readonly draft = ref<ChatDraft>({ text: '', attachments: [] })
  readonly draftNotice = ref('')
  /** Moves with every edit made here, so a delayed read knows it is late. */
  revision = 0
  /** The last save asked for; saves run one after another. */
  written: Promise<void> = Promise.resolve()
  private loaded = false
  private restoring = false
  private readonly stopWatch: WatchStopHandle

  constructor(private readonly owner: ChatDraftOwner) {
    this.stopWatch = watch(
      () => [this.draft.value.text, this.draftNotice.value],
      () => {
        if (this.restoring) return
        ++this.revision
        this.persist()
      },
      { flush: 'sync' }
    )
  }
  /** Puts back what the device kept for this chat, read when the draft stood at `revision`. */
  restore(draft: StoredDraft | undefined, revision: number): void {
    if (!this.loaded || (this.revision === 0 && !this.draft.value.text && draft)) {
      this.loaded = true
      // A delayed read must not replace text entered while reopening the chat.
      if (draft && this.revision === revision && this.revision === 0) {
        this.restoring = true
        this.draft.value.text = draft.text
        uiField(this.draftNotice, 'value', uiErrorMessage(draft.notice))
        this.restoring = false
      }
    }
  }
  persist(onlyIfVacant = false): void {
    const saved = { text: this.draft.value.text, notice: this.draftNotice.value }
    this.written = this.written
      .catch(() => {})
      .then(() =>
        this.owner.client().store.transaction((raw) => {
          const state = raw as NodeClientState
          state.chatDrafts ??= {}
          const current = state.chatDrafts[this.owner.sessionId]
          // A closed presenter must not overwrite another composer's newer draft.
          if (onlyIfVacant && current && current.text !== saved.text) return
          if (saved.text) state.chatDrafts[this.owner.sessionId] = saved
          else delete state.chatDrafts[this.owner.sessionId]
        })
      )
    void this.written.catch((error: unknown) => this.owner.report(error))
  }
  destroy(): void {
    this.stopWatch()
  }
}
