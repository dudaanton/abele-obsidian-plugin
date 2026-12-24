import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { initializeLocale } from '../helpers/i18n'
import { screens as german } from '@/i18n/locales/de/screens'
import { t } from '@/i18n'
import {
  chatErrorWords,
  providerErrorWords,
  providerHint,
  providerMessage,
  providerWords,
} from '@/i18n/providerWords'
import { presentUiMessage, UiError, uiErrorMessage, uiMessage } from '@/i18n/streamBErrors'
import { providerErrorPresentation, retryPlan, DEFAULT_RETRY } from '@/ai/retry'

const body = (message: string, more: object = {}) => JSON.stringify({ error: { message, ...more } })
const provider = (key: string) => (german as Record<string, string>)[`screens.provider.${key}`]

afterEach(() => initializeLocale('en'))

it('shows a provider’s error in English exactly as it came', () => {
  for (const error of [
    `HTTP 401: ${body('Incorrect API key provided: sample')}`,
    'Compact failed: HTTP 429: slow down',
    'Failed to fetch',
  ]) {
    expect(providerWords(error)).toBe(error)
    expect(chatErrorWords(error)).toBe(error)
    expect(providerHint(error)).toBe('')
  }
  expect(presentUiMessage(providerMessage(401, 'Bad key'))).toBe('Bad key')
})

describe('in another language', () => {
  beforeEach(() => initializeLocale('de'))

  it.each([
    [`HTTP 401: ${body('Incorrect API key provided: sample')}`, 'key'],
    [`HTTP 400: ${body('API key not valid. Please pass a valid API key.')}`, 'key'],
    [`HTTP 402: ${body('This request requires more credits')}`, 'credit'],
    [
      `HTTP 429: ${body('You exceeded your current quota', { code: 'insufficient_quota' })}`,
      'credit',
    ],
    [`HTTP 429: ${body('Rate limit reached for sample-model')}`, 'rate'],
    [`HTTP 400: ${body("This model's maximum context length is 1000 tokens")}`, 'tooLong'],
    [`HTTP 400: ${body('prompt is too long: 2000 tokens > 1000 maximum')}`, 'tooLong'],
    [`HTTP 404: ${body('The model `sample-model` does not exist')}`, 'model'],
    ['HTTP 404: nothing here', 'notFound'],
    [`HTTP 403: ${body('Country not supported')}`, 'forbidden'],
    ['HTTP 408: request timeout', 'slow'],
    ['HTTP 413: big', 'tooLarge'],
    ['OpenAI API error 401: no', 'key'],
    [`OpenRouter API error 402: ${body('Insufficient credits')}`, 'credit'],
    ['Responses request failed: [rate_limit_exceeded] Wait a little', 'rate'],
    ['You exceeded your current quota', 'credit'],
  ])('%s', (error, key) => {
    const shown = providerWords(error)
    expect(shown.startsWith(provider(key))).toBe(true)
    expect(shown).not.toContain('{')
  })

  it('keeps the provider’s own words as the detail, out of the body they came in', () => {
    expect(providerWords(`HTTP 401: ${body('Sample key was revoked')}`)).toBe(
      provider('details')
        .replace('{reason}', provider('key'))
        .replace('{details}', 'Sample key was revoked')
    )
    const relayed = body('Provider returned error', { metadata: { raw: 'sample host is full' } })
    expect(providerWords(`HTTP 429: ${relayed}`)).toContain('sample host is full')
    expect(providerWords('HTTP 400: {"broken')).toContain('{"broken')
    expect(providerWords('HTTP 401: ')).toBe(provider('key'))
  })

  it('says a dropped connection and leaves what it does not recognise alone', () => {
    expect(providerWords('Failed to fetch')).toBe(german['screens.said.host.fetch'])
    expect(providerWords('Sample provider said something')).toBe('Sample provider said something')
  })

  it('tells the reason inside a failed compaction, stored or fresh', () => {
    const error = `Compact failed: HTTP 429: ${body('Slow down')}`
    const shown = chatErrorWords(error)
    expect(shown).toContain(provider('rate'))
    expect(shown).toContain('Slow down')
    const fresh = uiMessage('screens.chatError.compact', { error: error.slice(16) })
    expect(chatErrorWords(error, fresh)).toBe(shown)
  })

  it('keeps a presentation the chat already prepared', () => {
    const down = 'HTTP 503: overloaded'
    expect(chatErrorWords(down, providerErrorPresentation(down))).toBe(
      t('streamB.providerUnavailable')
    )
    const strange = 'Responses request failed: Sample trouble'
    expect(chatErrorWords(strange, providerErrorPresentation(strange))).toBe(
      presentUiMessage(providerErrorPresentation(strange)!)
    )
    const key = 'HTTP 401: Responses request failed: Bad key'
    expect(chatErrorWords(key, providerErrorPresentation(key))).toContain(provider('key'))
    const plain = 'HTTP 401: Bad key'
    expect(chatErrorWords(plain, uiErrorMessage(new Error(plain)))).toContain(provider('key'))
  })

  it('translates a speech refusal once and leaves its kept message in English', () => {
    const error = new UiError(providerMessage(401, 'Incorrect API key'))
    expect(error.message).toBe('Incorrect API key')
    const shown = providerErrorWords(error)
    expect(shown).toContain('Incorrect API key')
    expect(shown.split(provider('key'))).toHaveLength(2)
  })

  it('gives a picture’s refusal without repeating the words already shown', () => {
    expect(providerHint('OpenAI API error 401: Bad key')).toBe(provider('key'))
    expect(providerHint('A text about a rate limit\n\nImage saved: sample.png')).toBe('')
  })

  it('does not change which failures are tried again', () => {
    const settings = { ...DEFAULT_RETRY, attempts: 1 }
    expect(retryPlan(settings, 'HTTP 429: x', 0)).not.toBeNull()
    expect(retryPlan(settings, 'HTTP 401: x', 0)).toBeNull()
  })
})
