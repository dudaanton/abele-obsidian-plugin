import { currentLocale, t } from './index'
import { saidWords } from './saidWords'
import { presentUiError, presentUiMessage, type UiMessage } from './streamBErrors'

/**
 * What a chat model, image or speech provider refused with, for the person reading the screen.
 * The error itself stays in English everywhere else: retries, the saved chat and agents read it.
 */

const CREDIT =
  /insufficient[_ ](quota|credits?|balance|funds)|exceeded your current quota|credit balance|(more|out of|not enough) credits|payment required/i
const TOO_LONG =
  /context_length_exceeded|(maximum|max) context|context (window|length)|prompt is too long|input is too long|input token count|too many (input )?tokens/i
const KEY =
  /invalid_api_key|(incorrect|invalid|missing) (x-)?api[- ]key|api key not valid|authentication_error|no auth credentials/i
const MODEL =
  /model_not_found|model\b.{0,120}(does not exist|not found|not exist)|no endpoints found|not a valid model/i
const RATE = /rate[_ ]limit|too many requests/i

/** The sentence for a refusal, by what the provider said first and by its status after that. */
function sentence(status: number | undefined, said: string): string | undefined {
  if (status === 402 || CREDIT.test(said)) return t('screens.provider.credit')
  if ((status === undefined || status < 500) && TOO_LONG.test(said) && status !== 429)
    return t('screens.provider.tooLong')
  if (status === 429 || (status === undefined && RATE.test(said))) return t('screens.provider.rate')
  if (status === 401 || KEY.test(said)) return t('screens.provider.key')
  if ((status === undefined || status < 500) && MODEL.test(said)) return t('screens.provider.model')
  if (status === undefined) return undefined
  if (status === 403) return t('screens.provider.forbidden')
  if (status === 404) return t('screens.provider.notFound')
  if (status === 408 || status === 504) return t('screens.provider.slow')
  if (status === 413) return t('screens.provider.tooLarge')
  if (status >= 500) return t('streamB.providerUnavailable')
  return status >= 400 ? t('screens.provider.refused', { status: String(status) }) : undefined
}

/** The provider's own words out of the body it answered with; the body itself when there are none. */
function ownWords(body: string): string {
  const text = body.trim()
  if (!/^[[{]/.test(text)) return text
  try {
    const parsed: unknown = JSON.parse(text)
    const answer = (Array.isArray(parsed) ? parsed[0] : parsed) as {
      error?: string | { message?: unknown; metadata?: { raw?: unknown } }
      message?: unknown
    } | null
    const error = answer?.error
    if (typeof error === 'string' && error) return error
    const message = typeof error === 'object' ? error?.message : answer?.message
    if (typeof message !== 'string' || !message) return text
    // A provider standing between passes on what the model's own host said.
    const raw = typeof error === 'object' ? error?.metadata?.raw : undefined
    return typeof raw === 'string' && raw && raw !== message ? `${message}: ${raw}` : message
  } catch {
    return text
  }
}

interface Refusal {
  sentence: string
  details: string
}
const ANSWERED = /^(?:HTTP|(?:OpenAI|OpenRouter) API error) (\d{3}): ([^]*)$/
function refusal(error: string): Refusal | undefined {
  const answer = ANSWERED.exec(error)
  const status = answer ? Number(answer[1]) : undefined
  const responses = /^Responses request failed(?:: |$)([^]*)$/.exec(answer ? answer[2] : error)
  const details = ownWords(responses ? responses[1] : answer ? answer[2] : error)
  const said = sentence(status, details)
  return said ? { sentence: said, details } : undefined
}

/** Only the translated sentence, for a place that already shows the provider's own words. */
export function providerHint(error: string): string {
  if (!error || currentLocale().language === 'en') return ''
  if (ANSWERED.test(error)) return refusal(error)?.sentence ?? ''
  const said = saidWords(error)
  return said === error ? '' : said
}

/** A provider's error in the interface language, its own words kept after it. */
export function providerWords(error: string): string {
  if (!error || currentLocale().language === 'en') return error
  const compact = /^Compact failed: ([^]+)$/.exec(error)
  if (compact) return t('screens.chatError.compact', { error: providerWords(compact[1]) })
  // An answer with a status is the provider's. Otherwise our own sentences come first: they are
  // exact, and a provider's are only recognised.
  if (!ANSWERED.test(error)) {
    const own = saidWords(error)
    if (own !== error) return own
  }
  const found = refusal(error)
  if (!found) return error
  return found.details
    ? t('screens.provider.details', { reason: found.sentence, details: found.details })
    : found.sentence
}

/** A failed call to a provider, when nothing has put it into the reader's language yet. */
export function providerErrorWords(error: unknown): string {
  const shown = presentUiError(error)
  const kept = error instanceof Error ? error.message : String(error ?? '')
  return shown === kept ? providerWords(shown) : shown
}

/** Messages that only wrap what the provider said, so its reason can still be told better. */
const WRAPPERS = new Set<string>(['streamB.responsesFailure', 'screens.chatError.compact'])

/** The chat's error: what was prepared for the person, or the kept English words translated. */
export function chatErrorWords(error: string, presentation?: UiMessage | null): string {
  const presented = presentation ? presentUiMessage(presentation) : error
  if (currentLocale().language === 'en') return presented
  const wrapped = !!presentation && 'key' in presentation && WRAPPERS.has(presentation.key)
  if (presented !== error && !wrapped) return presented
  const words = providerWords(error)
  return words === error ? presented : words
}

/** An error message of a provider that came with its status, for a dialog that shows it once. */
export const providerMessage = (status: number, message: string): UiMessage => ({
  original: message,
  localized: () =>
    currentLocale().language === 'en' ? message : providerWords(`HTTP ${status}: ${message}`),
})
