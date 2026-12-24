/**
 * Copying a key from a screen, and saying what became of it.
 *
 * One place for every screen that copies a key — the list of all keys and each field a key is
 * entered in — so they all clear the clipboard the same way and say so in the same words.
 */
import { t } from '@/i18n'
import { Notice } from 'obsidian'
import { copySecret, platformClipboard } from './clipboard'

/** `win` is the window the screen is in: settings can be a window of their own. */
export async function copyKey(text: string, what: string, win: Window): Promise<void> {
  try {
    const { clears } = await copySecret(text, platformClipboard(win))
    new Notice(
      clears
        ? t('screens.savedKey.copiedClears', { what })
        : t('screens.savedKey.copiedStays', { what })
    )
  } catch (e) {
    // The failure, never the text that was being copied.
    console.error('[Abele] a key could not be copied', (e as Error)?.message)
    new Notice(t('screens.savedKey.refused'))
  }
}
