import { t } from '@/i18n'
import { Notice, type FileView } from 'obsidian'
import { AbeleConfig } from '@/services/AbeleConfig'
import { attachNoteToChat } from './attachChat'
import { NOTE_ACTIONS, noteActionTitle } from './noteActions'

/** The same file attachment in canvas and presentation headers; pane menus use file-menu. */
export function addFileChatAction(view: Pick<FileView, 'file' | 'addAction'>): void {
  const attach = NOTE_ACTIONS[2]
  view.addAction(attach.icon, noteActionTitle(attach), () => {
    if (!view.file || !AbeleConfig.getInstance().ai.enabled) return
    void attachNoteToChat(view.file).catch((error: unknown) => {
      console.error('[Abele] File attachment failed:', error)
      new Notice(
        t('screens.noteActions.attachFileFailed', {
          reason: error instanceof Error ? error.message : t('screens.panels.unknownLower'),
        })
      )
    })
  })
}
