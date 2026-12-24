/**
 * Trying a failed request again, on its own.
 *
 * Temporary failures have built-in detection. Saved patterns add matches against the error
 * text. The wait may stay fixed or double between attempts, depending on the chat setting.
 */

import type { RetrySettings } from './types'
import { uiMessage, type UiMessage } from '@/i18n/streamBErrors'

export type { RetrySettings }

/** Show Responses diagnostics with a localized hint; retain other providers' presentation. */
export function providerErrorPresentation(error: string): UiMessage | null {
  if (/^(HTTP \d{3}: )?Responses request failed/.test(error))
    return uiMessage('streamB.responsesFailure', {
      details: error
        .replace(/Responses request failed(?:: )?/, '')
        .trim()
        .slice(0, 1200),
    })
  return /\bHTTP\s+5\d{2}\b/i.test(error) ? uiMessage('streamB.providerUnavailable') : null
}

export const DEFAULT_RETRY: RetrySettings = {
  attempts: 0,
  firstDelayMs: 2000,
  increaseWait: true,
  patterns: '',
}

/** Invalid patterns are ignored individually, so a valid line still applies. */
export function matchingRetryPattern(error: string, lines = ''): boolean {
  return lines.split(/\r?\n/).some((line) => {
    if (!line.trim()) return false
    try {
      return new RegExp(line.trim(), 'i').test(error)
    } catch {
      return false
    }
  })
}

/** Nobody waits this long for a chat message to go out. */
const MAX_DELAY_MS = 60_000

/** HTTP codes that mean "not now" rather than "not ever". */
const TRANSIENT_CODES = [408, 409, 425, 429]

/** What a dropped connection looks like once it reaches us as text. */
const TRANSIENT_TEXT =
  /failed to fetch|fetch failed|network|connection|timed out|timeout|socket|econn|temporarily|response ended before completion/i

export function isTransportFailure(error: string): boolean {
  return TRANSIENT_TEXT.test(error)
}

export function isTransient(error: string): boolean {
  if (!error) return false

  const status = /HTTP (\d{3})/.exec(error)
  if (status) {
    const code = Number(status[1])
    return code >= 500 || TRANSIENT_CODES.includes(code)
  }

  const providerCode = /^Responses request failed: \[([^\]]+)\]/.exec(error)?.[1]
  if (providerCode) {
    if (
      /invalid_request|auth|permission|model_not_found|content_policy|content_filter|insufficient_quota/i.test(
        providerCode
      )
    )
      return false
    if (
      /^(server_error|internal_server_error|internal_error|rate_limit_exceeded|rate_limit_error|overloaded|overloaded_error|request_timeout|timeout|timeout_error|service_unavailable|bad_gateway|gateway_timeout|5\d{2})$/i.test(
        providerCode
      )
    )
      return true
  }

  return TRANSIENT_TEXT.test(error)
}

/** @param attempt which retry this is, counting from one */
export function backoffDelay(attempt: number, firstDelayMs: number): number {
  if (firstDelayMs <= 0) return 0
  return Math.min(MAX_DELAY_MS, firstDelayMs * 2 ** (attempt - 1))
}

/**
 * Whether a failed request deserves another go under these settings, and after what wait.
 * Transport failures get at least two retries even when the setting allows fewer.
 *
 * @param attempt how many retries were already made
 */
export function retryPlan(
  settings: RetrySettings,
  failure: string,
  attempt: number
): { of: number; waitMs: number } | null {
  // A key waiting for a person is not a failure that passes, whatever words the address holds.
  if (/^The key for .+ was not sent: /.test(failure)) return null
  const of =
    isTransportFailure(failure) && settings.attempts >= 0
      ? Math.max(2, settings.attempts)
      : settings.attempts
  if (of >= 0 && attempt >= of) return null
  if (!isTransient(failure) && !matchingRetryPattern(failure, settings.patterns)) return null
  const waitMs =
    settings.increaseWait === false
      ? settings.firstDelayMs
      : backoffDelay(attempt + 1, settings.firstDelayMs)
  return { of, waitMs }
}
