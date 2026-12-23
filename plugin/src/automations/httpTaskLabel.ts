import { t } from '@/i18n'

export function httpFailureLabel(state?: string): string {
  const code = /^http_status_(\d{3})$/.exec(state ?? '')?.[1]
  if (code) return t('chat.backgroundHttpStatus', { code })
  if (state === 'http_not_allowed') return t('chat.backgroundHttpNotAllowed')
  if (state === 'http_refused') return t('chat.backgroundHttpRefused')
  if (state === 'http_failed') return t('chat.backgroundHttpFailed')
  return t('chat.backgroundHttpLost')
}
