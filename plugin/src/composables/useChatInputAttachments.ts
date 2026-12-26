import { isImagePath } from '@/ai/tools/ReadImageTool'
import { chatImageLink } from '@/ai/chatImageLink'
import { t } from '@/i18n'
import { errorWords } from '@/i18n/saidWords'
import { uiTimers } from '@/helpers/viewDocument'
import { ref, watch, type Ref } from 'vue'
import { Menu, TFile, Notice } from 'obsidian'
import { isHeicImport } from '@/media/imageImport'
import { imageFileForImport } from '@/media/importImageFile'
import { GlobalStore } from '@/stores/GlobalStore'
import { pickVaultFile } from '@/helpers/suggesters/VaultFilePicker'
import { pickChat } from '@/helpers/suggesters/ChatPicker'
import { ChatService } from '@/ai/ChatService'
import { importExternalFile } from '@/ai/attachments'
import type { ChatDraft } from '@/ai/types'
import { DraftImports, type ConversationOwner } from '@/ai/draftImports'

interface AttachmentProps {
  textOnly?: boolean
  isCurrentConversation?: (owner?: ConversationOwner) => boolean
  ownsConversation?: (owner?: ConversationOwner) => boolean
  attachmentReady?: (path: string, owner?: ConversationOwner) => void
}
interface InputAttachmentOptions {
  props: AttachmentProps
  draft: Ref<ChatDraft>
  owner: () => ConversationOwner | undefined
  fileInputEl: Ref<HTMLInputElement | null>
  selection?: () => { from: number; to: number }
  replace?: (from: number, to: number, value: string, cursor: number) => void
  emitAttachFile: (path: string, owner?: ConversationOwner) => void
}

/** Picker, paste and drop delivery into the conversation captured before any await. */
export function useChatInputAttachments(options: InputAttachmentOptions) {
  const { props, draft, owner: draftOwner, fileInputEl, emitAttachFile } = options

  function captureInsertion(state = importsFor(draft.value, draftOwner()), atEnd = false) {
    let text = state.target.text
    let { from, to } = (!atEnd && options.selection?.()) || { from: text.length, to: text.length }

    function move(next: string) {
      // Follow each edit so typing in several places cannot move the anchor across intact text.
      let prefix = 0
      while (prefix < Math.min(text.length, next.length) && text[prefix] === next[prefix])
        prefix++
      let oldEnd = text.length
      let newEnd = next.length
      while (oldEnd > prefix && newEnd > prefix && text[oldEnd - 1] === next[newEnd - 1]) {
        oldEnd--
        newEnd--
      }
      const map = (position: number) =>
        position <= prefix ? position : position >= oldEnd ? position + newEnd - oldEnd : newEnd
      const editedSelection = from < to && prefix < to && oldEnd > from
      from = map(editedSelection ? to : from)
      to = map(to)
      text = next
    }

    const track = () => watch(() => state.target.text, move, { flush: 'sync' })
    const insert = (files: TFile[], explicitLink?: string) => {
      const current = state.target
      const pictures = files.filter(
        (file) => isImagePath(file.path) && current.attachments.some((kept) => kept.path === file.path)
      )
      const links = explicitLink ? [explicitLink] : pictures.map(chatImageLink)
      if (!state.active || !links.length) return
      move(current.text)
      const left = /[\p{L}\p{N}_!]$/u.test(text.slice(0, from)) ? ' ' : ''
      const right = /^[\p{L}\p{N}_]/u.test(text.slice(to)) ? ' ' : ''
      const value = left + links.join(' ') + right
      if (!explicitLink) {
        current.imageReferences = {
          ...current.imageReferences,
          ...Object.fromEntries(pictures.map((file, index) => [file.path, links[index]])),
        }
      }
      if (
        current === draft.value &&
        options.replace &&
        (props.isCurrentConversation?.(state.owner) ?? true)
      )
        options.replace(from, to, value, from + value.length - right.length)
      else current.text = text.slice(0, from) + value + text.slice(to)
    }
    return { insert, track }
  }

  const insertLink = (link: string) => captureInsertion().insert([], link)

  const showAttachMenu = (event: MouseEvent) => {
    const menu = new Menu()
    menu.addItem((item) => {
      item.setTitle(t('screens.chatAttach.fromVault')).setIcon('vault').onClick(pickFromVault)
    })
    menu.addItem((item) => {
      item.setTitle(t('screens.chatAttach.fromDisk')).setIcon('hard-drive').onClick(pickFromDisk)
    })
    menu.addItem((item) => {
      item
        .setTitle(t('screens.chatAttach.agentChat'))
        .setIcon('messages-square')
        .onClick(pickFromChats)
    })
    menu.showAtMouseEvent(event)
  }

  /**
   * Another chat, for the agent to read what was said in it. Not announced as `attachFile`: that
   * puts the file into the chat's scope, and a chat log in scope would be the whole log — every
   * note the other agent read — where an attachment is only the conversation.
   */
  const pickFromChats = async () => {
    const { app } = GlobalStore.getInstance()
    const owner = draftOwner()
    const state = importsFor(draft.value, owner)
    const current = ChatService.getInstance().activeSession.value?.currentChatFile.value?.path
    const file = await pickChat(app, current)
    const target = state.target
    if (
      file &&
      state.active &&
      (props.ownsConversation?.(owner) ?? true) &&
      !target.attachments.some((a) => a.path === file.path)
    ) {
      target.attachments = [...target.attachments, file]
    }
  }

  const pickFromVault = async () => {
    const { app } = GlobalStore.getInstance()
    const owner = draftOwner()
    const state = importsFor(draft.value, owner)
    const anchor = captureInsertion(state)
    const stop = anchor.track()
    try {
      const file = await pickVaultFile(app)
      if (!file || !state.active || !(props.ownsConversation?.(owner) ?? true)) return
      const added = await attachToDraft(file, state.target, owner)
      anchor.insert(added ? [added] : [])
    } finally {
      stop()
    }
  }

  function importDestination() {
    const owner = draftOwner()
    const state = importsFor(draft.value, owner)
    return { owner, state, anchor: captureInsertion(state) }
  }

  let diskDestination: ReturnType<typeof importDestination> | undefined
  const pickFromDisk = () => {
    diskDestination = importDestination()
    fileInputEl.value?.click()
  }

  const onFileSelected = async (e: Event) => {
    const input = e.target as HTMLInputElement
    const fileList = input.files ? Array.from(input.files) : []
    input.value = ''
    const destination = diskDestination
    diskDestination = undefined
    if (!fileList.length) return

    await importFiles(fileList, destination)
  }

  const onPaste = async (e: ClipboardEvent) => {
    if (props.textOnly) return
    const items = e.clipboardData?.items
    if (!items) return

    const files: File[] = []
    for (const item of Array.from(items)) {
      if (item.kind === 'file') {
        const file = item.getAsFile()
        if (file) files.push(file)
      }
    }

    if (!files.length) return
    e.preventDefault()

    await importFiles(files)
  }

  // ── Drag & drop ──

  const isDragging = ref(false)
  let dragLeaveTimer: number | null = null

  const onDragOver = () => {
    if (props.textOnly) return
    if (dragLeaveTimer) {
      uiTimers.clearTimeout(dragLeaveTimer)
      dragLeaveTimer = null
    }
    isDragging.value = true
  }

  const onDragLeave = () => {
    // Small delay to prevent flicker when moving between child elements
    dragLeaveTimer = uiTimers.setTimeout(() => {
      isDragging.value = false
    }, 50)
  }

  const onDrop = async (e: DragEvent) => {
    if (props.textOnly) return
    isDragging.value = false
    const dt = e.dataTransfer
    if (!dt) return

    console.debug('[Abele drop]', {
      types: [...dt.types],
      text: dt.getData('text/plain'),
      html: dt.getData('text/html'),
      files: dt.files?.length,
    })

    // 1. Obsidian internal drag — files from file explorer
    // Obsidian puts the path in text/plain and may also provide Files
    const textData = dt.getData('text/plain')?.trim()
    if (textData) {
      const { app } = GlobalStore.getInstance()
      const files: TFile[] = []
      for (const line of textData
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean)) {
        // Both URI and wikilink drags must work here now that this event stops at the composer.
        const fileParam = line.match(/[?&]file=([^&]+)/)
        const path = fileParam ? decodeURIComponent(fileParam[1]) : line.replace(/^\[\[|\]\]$/g, '')
        const file = app.vault.getAbstractFileByPath(path)
        if (file instanceof TFile) {
          files.push(file)
        }
      }
      if (files.length) {
        await addAttachments(files)
        return
      }
    }

    // 2. External files from OS
    const fileList = dt.files ? Array.from(dt.files) : []
    await importFiles(fileList)
  }

  function importsFor(target: ChatDraft, owner?: ConversationOwner): DraftImports<ChatDraft> {
    if (!target.imports) target.imports = new DraftImports(target, owner)
    return target.imports
  }

  function attachToDraft(
    file: TFile,
    target: ChatDraft,
    owner?: ConversationOwner
  ): TFile | undefined | Promise<TFile | undefined> {
    const state = importsFor(target, owner)
    const owns = props.ownsConversation ?? (() => true)
    const ready = props.attachmentReady ?? emitAttachFile
    const current = state.target
    if (!state.active || !owns(owner) || current.attachments.some((a) => a.path === file.path))
      return
    current.attachments = [...current.attachments, file]
    if (!isHeicImport(file.path)) {
      ready(file.path, owner)
      return file
    }
    return convertAttachment(file, state, owns, ready, owner)
  }

  async function convertAttachment(
    file: TFile,
    state: DraftImports<ChatDraft>,
    owns: NonNullable<AttachmentProps['ownsConversation']>,
    ready: NonNullable<AttachmentProps['attachmentReady']>,
    owner?: ConversationOwner
  ): Promise<TFile | undefined> {
    const done = state.begin(file.path)
    if (!done) return
    try {
      const converted = await imageFileForImport(GlobalStore.getInstance().app, file)
      const current = state.target
      if (!state.active || !owns(owner) || !current.attachments.some((a) => a.path === file.path))
        return
      current.attachments = current.attachments.map((a) => (a.path === file.path ? converted : a))
      ready(converted.path, owner)
      return converted
    } catch (err) {
      new Notice(t('screens.chatAttach.importFailed', { name: file.name, reason: errorWords(err) }))
    } finally {
      done()
    }
  }

  async function addAttachments(files: TFile[], withReferences = true, atEnd = false) {
    const target = draft.value
    const owner = draftOwner()
    const anchor = withReferences ? captureInsertion(importsFor(target, owner), atEnd) : undefined
    const stop = anchor?.track()
    try {
      const results = files.map((file) => attachToDraft(file, target, owner))
      const added = results.some((result) => result instanceof Promise)
        ? await Promise.all(results.map((result) => Promise.resolve(result)))
        : results
      anchor?.insert(added.filter((file): file is TFile => file instanceof TFile))
    } finally {
      stop?.()
    }
  }

  const addAttachment = (file: TFile, withReference = true, atEnd = false) => {
    void addAttachments([file], withReference, atEnd)
  }

  /** Capture once before any await: disk, paste and whole-chat drops obey the same ownership. */
  async function importFiles(files: File[], destination = importDestination()): Promise<void> {
    const { owner, state, anchor } = destination
    const owns = props.ownsConversation ?? (() => true)
    const ready = props.attachmentReady ?? emitAttachFile
    const pictures: TFile[] = []
    const done = state.begin(`external-${Date.now()}-${Math.random()}`)
    if (!done) return
    const stop = anchor.track()
    try {
      for (const file of files) {
        if (!state.active || !owns(owner)) break
        try {
          const imported = await importExternalFile(file)
          const current = state.target
          if (state.active && owns(owner)) {
            // importExternalFile already attempted normalization, including non-convertible HEIC.
            if (!current.attachments.some((a) => a.path === imported.path)) {
              current.attachments = [...current.attachments, imported]
              pictures.push(imported)
              ready(imported.path, owner)
            }
          }
        } catch (err) {
          new Notice(
            t('screens.chatAttach.importFailed', {
              name: file.name,
              reason: errorWords(err),
            })
          )
        }
      }
      anchor.insert(pictures)
    } finally {
      stop()
      done()
    }
  }

  return {
    insertLink,
    showAttachMenu,
    onFileSelected,
    onPaste,
    isDragging,
    onDragOver,
    onDragLeave,
    onDrop,
    addAttachment,
    addAttachments,
    importFiles,
  }
}
