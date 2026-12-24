import { t } from '@/i18n'
/** Shared labels, command ids and Obsidian icons for every note menu. */
export const NOTE_ACTIONS = [
  { id: 'add-to-agent-context', icon: 'bot' },
  { id: 'chat-about-current-note', icon: 'message-square-plus' },
  { id: 'attach-note-to-chat', icon: 'paperclip' },
  { id: 'attach-chat-to-current-note', icon: 'link' },
  { id: 'copy-note-wikilink', icon: 'copy' },
] as const

/** The menu row's words: the command's own name, in the interface language. */
export const noteActionTitle = (action: (typeof NOTE_ACTIONS)[number]): string =>
  t(`commands.${action.id}`)
