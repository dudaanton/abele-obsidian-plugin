import { nodeErrorNotice } from './errorNotice'
import { t } from '@/i18n'

/** Runs what a menu or a picker started; a failure is reported where it shows, or in a notice. */
export const nodePathAction = (
  run: () => Promise<unknown> | void,
  report?: (error: unknown) => void
): void => {
  void Promise.resolve()
    .then(run)
    .catch((error: unknown) => {
      if (report) report(error)
      else nodeErrorNotice(error, t('streamB.nodeActionFailed.35c41e'))
    })
}
