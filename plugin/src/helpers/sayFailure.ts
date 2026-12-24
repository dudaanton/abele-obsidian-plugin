import { Notice } from 'obsidian'
import { t } from '@/i18n'
import { errorWords } from '@/i18n/saidWords'

type FailureKey =
  | 'area.timerNotStopped'
  | 'area.commentNotAdded'
  | 'area.coverNotSet'
  | 'area.calendarNoteNotMoved'

/**
 * Runs what a press asked for and, when it fails, says so with the reason. The error goes on to
 * the caller, so whatever depended on the work does not run and the console still has it.
 */
export async function sayFailure<T>(key: FailureKey, work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    new Notice(t(key, { error: errorWords(error) }))
    throw error
  }
}
