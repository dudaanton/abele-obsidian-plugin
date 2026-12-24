import { computed, ref } from 'vue'
import { t } from '@/i18n'
import { DEFAULT_RETRY, type RetrySettings } from '@/ai/retry'
import type { AbeleConfig } from '@/services/AbeleConfig'

interface RetrySettingsOptions {
  config: AbeleConfig
  save: () => void
}

/**
 * How a failed request is retried, with the pattern text as it is being typed: a line that is
 * not a valid expression yet stays in the field and is left out of what is saved.
 */
export function useRetrySettings({ config, save }: RetrySettingsOptions) {
  const retry = ref<RetrySettings>({ ...DEFAULT_RETRY, ...(config.ai.autoRetry ?? {}) })

  const patternInput = ref(retry.value.patterns ?? '')
  const patternError = computed(() => {
    const index = patternInput.value.split(/\r?\n/).findIndex((line) => {
      if (!line.trim()) return false
      try {
        new RegExp(line.trim(), 'i')
        return false
      } catch {
        return true
      }
    })
    return index < 0
      ? ''
      : t('settings.ai.GeneralSettings.retry_invalid_line', { line: String(index + 1) })
  })
  const setRetryPatterns = (value: string) => {
    patternInput.value = value
    retry.value = {
      ...retry.value,
      patterns: value
        .split(/\r?\n/)
        .filter((line) => {
          if (!line.trim()) return false
          try {
            new RegExp(line.trim(), 'i')
            return true
          } catch {
            return false
          }
        })
        .join('\n'),
    }
    save()
  }
  const setRetry = <K extends keyof RetrySettings>(key: K, value: RetrySettings[K]) => {
    retry.value = { ...retry.value, [key]: value }
    save()
  }

  /** Settings changed elsewhere, or this screen's own save finishing: only new patterns replace the draft. */
  const acceptIncoming = () => {
    const incomingRetry = { ...DEFAULT_RETRY, ...(config.ai.autoRetry ?? {}) }
    if (incomingRetry.patterns !== retry.value.patterns) patternInput.value = incomingRetry.patterns
    retry.value = incomingRetry
  }

  return { retry, patternInput, patternError, setRetryPatterns, setRetry, acceptIncoming }
}
