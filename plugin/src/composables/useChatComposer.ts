import { nextTick, onMounted, onUnmounted, watch, type Ref } from 'vue'
import { Notice, Platform, TFile } from 'obsidian'
import { ChatService, type PendingInput } from '@/ai/ChatService'
import type { ChatSession } from '@/ai/ChatSession'
import type { ConversationOwner } from '@/ai/draftImports'
import type { ChatDraft } from '@/ai/types'
import { chatImageLink } from '@/ai/chatImageLink'
import { isImagePath } from '@/ai/tools/ReadImageTool'
import { t } from '@/i18n'
import { GlobalStore } from '@/stores/GlobalStore'

/** What the chat asks of its composer (`AiChatInput`). */
export interface ChatComposerInput {
  focus(options?: { atEnd?: boolean }): void
  hasFocus(): boolean
  setText(text: string): void
  takeDraft(): ChatDraft
  putDraft(draft: ChatDraft): void
  isDraftFor(owner?: ConversationOwner): boolean
  addAttachment(file: TFile, withReference?: boolean, atEnd?: boolean): void
}

interface ChatComposerOptions {
  session: Ref<ChatSession | null>
  chatService: ChatService
  chatContainer: Ref<HTMLElement | null>
  chatInput: Ref<ChatComposerInput | null>
  attachmentOwner: Ref<ConversationOwner | undefined>
}

/** The vault files a pending input attaches, those still there. */
export function filesOf(paths: string[] | undefined): TFile[] {
  const { app } = GlobalStore.getInstance()
  return (paths ?? [])
    .map((p) => app.vault.getAbstractFileByPath(p))
    .filter((f): f is TFile => f instanceof TFile)
}

/** Inserted links and files alone join the draft; new-chat text still replaces it. */
function pendingDraft(pending: PendingInput, saved: ChatDraft): ChatDraft {
  const join = pending.append || (!pending.text && !!pending.attachments?.length)
  const before = saved.text
  return {
    ...saved,
    text: join
      ? `${before}${before && pending.text && !before.endsWith('\n') ? '\n' : ''}${pending.text}`
      : pending.text,
  }
}

/** Move a drawing's reference along with its attachment. */
function replaceDrawing(draft: ChatDraft, oldPath: string, file: TFile): boolean {
  const index = draft.attachments.findIndex((attachment) => attachment.path === oldPath)
  if (index < 0 || !isImagePath(file.path)) return false
  const original = draft.attachments[index]
  const refs = { ...draft.imageReferences }
  const oldLink = refs[oldPath] ?? chatImageLink(original)
  const newLink = refs[file.path] ?? chatImageLink(file)
  const at = draft.text.indexOf(oldLink)
  const alreadyLinked = oldLink !== newLink && draft.text.includes(newLink)
  if (at >= 0) {
    const end = at + oldLink.length
    const skipSpace =
      alreadyLinked && draft.text[end] === ' ' && (at === 0 || draft.text[at - 1] === ' ')
    draft.text =
      draft.text.slice(0, at) +
      (alreadyLinked ? '' : newLink) +
      draft.text.slice(end + Number(skipSpace))
  }
  if (oldPath !== file.path) {
    const attachments = [...draft.attachments]
    // A concurrent import may have resolved to the same vault path independently.
    attachments.splice(index, 1)
    draft.attachments = attachments
    if (!attachments.some((attachment) => attachment.path === oldPath)) delete refs[oldPath]
  }
  if (at >= 0 || alreadyLinked) refs[file.path] = newLink
  draft.imageReferences = refs
  return at >= 0 || alreadyLinked
}

/**
 * What reaches the composer from outside it: text and files handed to the tab in front, and the
 * cursor. Owns the retries of a focus that has not taken yet.
 */
export function useChatComposer(options: ChatComposerOptions) {
  const { session, chatService, chatContainer, chatInput, attachmentOwner } = options

  /** The text waiting to go into this tab's input, if any. */
  function pendingFor(tabId: string | null | undefined): PendingInput | null {
    const pending = chatService.pendingInput.value
    if (!pending || !tabId) return null
    if (pending.tabId && pending.tabId !== tabId) return null
    if (
      pending.conversationVersion !== undefined &&
      pending.conversationVersion !== attachmentOwner.value?.version
    ) {
      if (chatService.pendingInput.value === pending) chatService.pendingInput.value = null
      new Notice(t('streamB.theConversationChangedAttachTheSavedPicture.a1c452'))
      return null
    }
    return pending
  }

  /** Marks it taken, and puts the cursor after it when that was asked for. */
  function takePending(pending: PendingInput) {
    if (chatService.pendingInput.value === pending) chatService.pendingInput.value = null
    if (pending.focus) void nextTick(focusComposer)
  }

  // Text from outside — a context menu, "Chat about this" — for the tab in front. One arriving
  // with a tab switch is put in by the chat's own switch, so this waits a tick and takes only what
  // is still left, rather than racing it.
  function consumePendingInput() {
    void nextTick(() => {
      const pending = pendingFor(chatService.activeTabId.value)
      const input = chatInput.value
      if (!input || !input.isDraftFor(attachmentOwner.value)) return
      if (pending) {
        const draft = pendingDraft(pending, input.takeDraft())
        const files = filesOf(pending.attachments)
        const replacement = files[0]
        const linked =
          pending.replaceAttachment && replacement
            ? replaceDrawing(draft, pending.replaceAttachment, replacement)
            : false
        input.putDraft(draft)
        for (const file of files) input.addAttachment(file, !(linked && file === replacement), true)
        takePending(pending)
      }
      // After it, because new-chat text replaces the draft these join.
      const words = chatService.unsentWords.value
      const paths = chatService.unsentFiles.value
      if ((!words && !paths.length) || !session.value) return
      if (words) input.putDraft(pendingDraft({ text: words, append: true }, input.takeDraft()))
      for (const file of filesOf(paths)) input.addAttachment(file, false)
      chatService.unsentWords.value = ''
      chatService.unsentFiles.value = []
    })
  }

  watch(
    [
      () => chatService.pendingInput.value,
      () => chatService.unsentWords.value,
      () => chatService.unsentFiles.value,
    ],
    consumePendingInput
  )
  // A pending clone hides the composer without changing tab or conversation lifetime.
  // Retry delivery when its editor mounts; consumePendingInput retains the ownership checks.
  watch(
    () => chatInput.value,
    (input) => {
      if (input) consumePendingInput()
    },
    { flush: 'post' }
  )

  onMounted(() => {
    // The sidebar may have been opened for this very text.
    consumePendingInput()
  })

  /**
   * Puts the cursor in the composer, after whatever is already typed there, and goes on trying
   * for a moment when it does not take.
   *
   * A focus given to a field not on screen yet is dropped without a word, and a new chat is
   * asked for at exactly that moment: the panel's leaf is still being made, a phone's drawer is
   * still sliding in, the tab just added has not rendered. One try on a timer lost that race as
   * often as it won it. Once the cursor is in, nothing more is tried, so a click somewhere else
   * afterwards is left alone.
   */
  const FOCUS_TRIES_FOR_MS = 1000
  const FOCUS_RETRY_MS = 50
  let focusTimer: number | null = null
  /**
   * The window the chat is drawn in, whose clock the retries run on: a chat in a popout window
   * waits on that window, and the timers go with it when it closes.
   */
  let focusWindow: Window | null = null

  function stopFocusing() {
    if (focusTimer !== null) focusWindow?.clearTimeout(focusTimer)
    focusTimer = null
  }

  function focusComposer() {
    stopFocusing()
    if (chatService.openingSelection.value || chatService.pendingAnchorReturn.value) return
    focusWindow = chatContainer.value?.ownerDocument.defaultView ?? window
    const win = focusWindow
    const until = Date.now() + FOCUS_TRIES_FOR_MS
    const attempt = () => {
      focusTimer = null
      if (chatService.openingSelection.value || chatService.pendingAnchorReturn.value) return
      const input = chatInput.value
      input?.focus({ atEnd: true })
      if (input?.hasFocus()) return
      if (Date.now() < until) focusTimer = win.setTimeout(attempt, FOCUS_RETRY_MS)
    }
    attempt()
  }

  /**
   * The panel opening puts the cursor in the composer, except over a conversation on a phone: there
   * the keyboard comes up with the cursor and covers half of what the panel was opened to read. A
   * new chat is for writing, so it still gets the cursor there.
   */
  onMounted(() => {
    if (Platform.isPhone && !ChatService.isBlank(session.value)) return
    void nextTick(focusComposer)
  })
  onUnmounted(stopFocusing)

  // A new chat or a new comment, and somebody about to type into it. After the tab has rendered.
  watch(
    () => chatService.focusRequest.value,
    () => void nextTick(focusComposer)
  )

  return { focusComposer, stopFocusing, consumePendingInput }
}
