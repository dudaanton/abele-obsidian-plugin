/**
 * Attaching a chat to a note by hand, from either end.
 *
 * From a note: *Attach a chat to note* in its file menu — the explorer, a tab's header and its "more
 * options" all build that one menu — and as a command for the note in front. It picks a chat
 * out of the history. *Attach to a chat* is the other way round and picks nothing: the note's
 * link goes into the chat in front. From a chat: the Artifacts view attaches the chat
 * to the note in front or to one picked, and detaches it from the notes it is attached to.
 * Detaching from the note's end is the button on the chat's card under the note.
 *
 * All of it is `chatNoteLinks`: the same link a chat makes by writing to a note, so the chat's
 * card under the note looks the same whichever way it got there.
 */
import { Menu, Notice, TFile, type App, type Plugin, type TAbstractFile } from 'obsidian'
import { AbeleConfig } from '@/services/AbeleConfig'
import { GlobalStore } from '@/stores/GlobalStore'
import { ChatStorage } from '@/ai/ChatStorage'
import type { ChatSession } from '@/ai/ChatSession'
import { attachNote, detachNote } from '@/ai/chatNoteLinks'
import { isScriptPath } from '@/scripting/scriptPath'
import { pickChat } from '@/helpers/suggesters/ChatPicker'
import { pickNote } from '@/helpers/suggesters/NotePicker'
import { ChatService } from '@/ai/ChatService'
import { grantNote, type NoteSelection } from './chatAboutNote'
import { linkToLines } from '@/lineLinks/register'
import { noteWikilink } from './noteWikilink'
import { NOTE_ACTIONS, noteActionTitle } from './noteActions'
import { t } from '@/i18n'

export const ATTACH_ICON = NOTE_ACTIONS[3].icon
export const DETACH_ICON = 'unlink'

/**
 * Whether a chat can be attached to this: a note, which has a footer to show it under, or a
 * script, whose code view lists its chats the same way.
 */
export function canAttachTo(file: TAbstractFile | null | undefined): file is TFile {
  return file instanceof TFile && (file.extension === 'md' || isScriptPath(file.path))
}

const titleOf = (chatPath: string): string =>
  ChatStorage.getInstance()
    .getHistory()
    .find((e) => e.path === chatPath)?.title || t('screens.noteActions.theChat')

const nameOf = (notePath: string): string => notePath.replace(/^.*\//, '').replace(/\.md$/, '')

/** Picks a chat for this note and attaches it. Answers whether one was attached. */
export async function attachChatToNote(note: TFile): Promise<boolean> {
  const { app } = GlobalStore.getInstance()
  const chat = await pickChat(app, undefined, {
    hide: (entry) => entry.notes?.some((n) => n.path === note.path) ?? false,
    placeholder: t('screens.noteActions.attachChatTo', { name: nameOf(note.path) }),
  })
  if (!chat) return false
  if (!(await attachNote(chat.path, note.path))) return false
  new Notice(
    t('screens.noteActions.attached', { chat: titleOf(chat.path), name: nameOf(note.path) })
  )
  return true
}

/**
 * Inserts a link to the note into the draft of the chat in front — the sidebar's active tab, as
 * *Add to agent context* and a drawing's attach use — and shows it; with no chat there, into a
 * new one. Gives that chat access to the note; this does not attach a card to the note.
 */
export async function attachNoteToChat(
  note: TFile,
  selection?: NoteSelection | null
): Promise<boolean> {
  const text =
    selection?.lines && selection.text.trim()
      ? linkToLines(GlobalStore.getInstance().app, note, selection.lines)
      : noteWikilink(note)
  const service = ChatService.getInstance()
  const session = service.activeSession.value ?? (await service.openBlankChat())
  if (!session || session.isDestroyed) return false
  grantNote(session.scopeResolver, note.path)
  service.pendingInput.value = {
    text: `${text} `,
    tabId: session.id,
    focus: true,
    append: true,
  }
  await service.revealSidebar()
  return true
}

/** Attaches a chat to one note, and says so — the chat's end has no card to show it. */
export async function attachFromChat(chatPath: string, notePath: string): Promise<void> {
  if (await attachNote(chatPath, notePath))
    new Notice(t('screens.noteActions.attachedTo', { name: nameOf(notePath) }))
}

async function detachFromChat(chatPath: string, notePath: string): Promise<void> {
  if (await detachNote(chatPath, notePath))
    new Notice(t('screens.noteActions.detachedFrom', { name: nameOf(notePath) }))
}

/**
 * The menu behind the link button in a chat's header: attach to the note in front, attach to
 * another, and one line per note it is attached to, to detach it. Empty for a chat that has
 * no file yet — nothing to write the link into.
 */
export function chatNotesMenu(session: ChatSession): Menu {
  const { app } = GlobalStore.getInstance()
  // Drawn by the page, like every other menu the plugin opens from its own views: the native
  // one on a Mac is a different widget from the sidebar it came out of, and a phone has none.
  const menu = new Menu()
  const chatPath = session.currentChatFile.value?.path
  if (!chatPath) return menu

  const linked = session.touched.value.map((n) => n.path)
  const active = app.workspace.getActiveFile()
  const run = (job: Promise<void>): void => {
    job.catch((e: unknown) => {
      console.error('[Abele] Attaching the chat failed:', e)
      const reason = e instanceof Error ? e.message : t('screens.panels.unknownLower')
      new Notice(t('screens.noteActions.notesFailed', { reason }))
    })
  }

  if (canAttachTo(active) && !linked.includes(active.path)) {
    menu.addItem((item) =>
      item
        .setTitle(t('screens.noteActions.attachTo', { name: active.basename }))
        .setIcon(ATTACH_ICON)
        .onClick(() => run(attachFromChat(chatPath, active.path)))
    )
  }
  menu.addItem((item) =>
    item
      .setTitle(t('screens.noteActions.attachToNote'))
      .setIcon('file-search')
      .onClick(() => run(pickAndAttach(app, chatPath, linked, active)))
  )

  if (linked.length) menu.addSeparator()
  for (const path of linked) {
    menu.addItem((item) =>
      item
        .setTitle(t('screens.noteActions.detachFrom', { name: nameOf(path) }))
        .setIcon(DETACH_ICON)
        .onClick(() => run(detachFromChat(chatPath, path)))
    )
  }
  return menu
}

export async function pickAndAttach(
  app: App,
  chatPath: string,
  linked: string[],
  active: TFile | null
): Promise<void> {
  const note = await pickNote(app, {
    first: active?.path,
    exclude: new Set(linked),
    placeholder: t('screens.noteActions.attachThisChat'),
  })
  if (note) await attachFromChat(chatPath, note.path)
}

function run(note: TFile): void {
  void attachChatToNote(note).catch((e: unknown) => {
    console.error('[Abele] Attaching a chat failed:', e)
    new Notice(
      t('screens.noteActions.attachFailed', {
        reason: e instanceof Error ? e.message : t('screens.panels.unknownLower'),
      })
    )
  })
}

const aiEnabled = () => AbeleConfig.getInstance().ai.enabled

export function registerAttachChat(plugin: Plugin, menus = true): void {
  const { workspace } = plugin.app

  if (menus)
    plugin.registerEvent(
      workspace.on('file-menu', (menu, file) => {
        if (!aiEnabled() || !canAttachTo(file)) return
        menu.addItem((item) =>
          item
            .setTitle(noteActionTitle(NOTE_ACTIONS[3]))
            .setIcon(ATTACH_ICON)
            .onClick(() => run(file))
        )
      })
    )

  plugin.addCommand({
    id: 'attach-chat-to-current-note',
    name: t('commands.attach-chat-to-current-note'),
    icon: ATTACH_ICON,
    checkCallback: (checking) => {
      const file = workspace.getActiveFile()
      if (!aiEnabled() || !canAttachTo(file)) return false
      if (!checking) run(file)
      return true
    },
  })
}
