import { providerMessage } from '@/i18n/providerWords'
import { UiError, uiMessage } from '@/i18n/streamBErrors'
import type { SpeechPieces } from '@/audio/local/filePieces'

/**
 * Turning a recording into words.
 *
 * OpenRouter has no transcription endpoint — no `/audio/transcriptions`, no Whisper — so the
 * audio rides inside an ordinary chat message as an `input_audio` part, and the model is asked
 * to type out what it hears. That asking matters: a chat model given speech will cheerfully
 * *answer* it instead, so the instruction is explicit and the temperature is nailed to zero.
 */
import { headerValue, request as requestUrl, requestText } from '@/helpers/http'
import { SERVICE_REQUEST } from '@/secrets/destinations'
import { toBase64 } from '@/secrets/crypto'
import { clientHeaders } from './client/clientName'

export interface TranscriptionModel {
  id: string
  name: string
  /** Why this one is on the list — where it runs, what it costs. */
  note: string
}

/**
 * The two picked out of everything OpenRouter offers with audio input, on 2026-08-29.
 *
 * There are no dedicated speech models there at all; these are the cheapest of the ones that
 * hear, that run in Europe, and that are not training on what is sent.
 */
export const TRANSCRIPTION_MODELS: TranscriptionModel[] = [
  {
    id: 'google/gemini-3.5-flash-lite',
    name: 'Gemini 3.5 Flash Lite',
    note: 'About $0.0006 a minute. Has a European endpoint (google-vertex/eu); Vertex does not train on what it is sent.',
  },
  {
    id: 'mistralai/voxtral-small-24b-2507',
    name: 'Voxtral Small (Mistral)',
    note: 'About $0.006 a minute. French, built for transcription, and its endpoint is tagged zero-data-retention.',
  },
]

export const DEFAULT_TRANSCRIPTION = {
  endpoint: 'https://openrouter.ai/api/v1/chat/completions',
  modelId: TRANSCRIPTION_MODELS[0].id,
  /** Where the OpenRouter key lives, so voice and images can share the one key. */
  apiKeyId: 'abele-openrouter',
}

export interface TranscribeOptions {
  kind?: 'chat' | 'speech' | 'local'
  signal?: AbortSignal
  clientName?: string
  apiKey: string
  modelId: string
  /** For a model somewhere other than OpenRouter. */
  endpoint?: string
  /** Named in the instruction when set. Left out, the model decides for itself. */
  language?: string
}

const instruction = (language?: string) =>
  [
    'Transcribe the speech in this audio exactly as spoken.',
    language ? `The speech is in ${language}.` : '',
    'Reply with the transcription only: no preamble, no translation, no commentary,',
    'no quotation marks around it, and no description of the audio.',
    'If there is no speech, reply with nothing at all.',
  ]
    .filter(Boolean)
    .join(' ')

/** A model that wrapped the words in a code fence or quotes despite being asked not to. */
const unwrap = (text: string): string =>
  text
    .replace(/^```[a-z]*\n?/i, '')
    .replace(/\n?```$/, '')
    .replace(/^["«](.*)["»]$/s, '$1')
    .trim()

export async function transcribe(
  wav: Uint8Array | (() => Promise<SpeechPieces>),
  options: TranscribeOptions
): Promise<string> {
  if (options.kind === 'local') {
    const { recognizeLocalSpeech, supportsLocalSpeech } = await import('@/audio/local/runtime')
    if (!supportsLocalSpeech()) throw new UiError(uiMessage('settings.voice.localUnsupported'))
    return recognizeLocalSpeech(wav, options.language ?? 'en', options.signal)
  }
  if (typeof wav === 'function') throw new Error('Remote transcription requires WAV bytes')
  if (options.kind === 'speech') return transcribeSpeech(wav, options)

  if (!options.apiKey) {
    throw new UiError(uiMessage('streamBError.a58f1e0c12'))
  }

  const response = await requestUrl({
    url: options.endpoint || DEFAULT_TRANSCRIPTION.endpoint,
    method: 'POST',
    keyConsent: SERVICE_REQUEST,
    // The upload and the whole transcription, as for a speech server: minutes, not seconds.
    timeoutMs: 600_000,
    signal: options.signal,
    headers: {
      ...clientHeaders(options.clientName),
      Authorization: `Bearer ${options.apiKey}`,
      'Content-Type': 'application/json',
    },
    // Obsidian throws on a non-2xx by default, which loses the body that says what went wrong.
    throw: false,
    body: JSON.stringify({
      model: options.modelId,
      temperature: 0,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: instruction(options.language) },
            { type: 'input_audio', input_audio: { data: toBase64(wav), format: 'wav' } },
          ],
        },
      ],
    }),
  })

  const body = response.json as {
    choices?: { message?: { content?: string } }[]
    error?: { message?: string }
  }

  if (response.status >= 300) {
    throw new UiError(
      body?.error?.message
        ? providerMessage(response.status, body.error.message)
        : uiMessage('streamBError.7fce93039c', { v0: String(response.status) })
    )
  }

  return unwrap(body?.choices?.[0]?.message?.content ?? '')
}

export function speechEndpoint(address: string | undefined): string | null {
  let url: URL
  try {
    url = new URL(address ?? '')
  } catch {
    return null
  }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return null

  const path = url.pathname.replace(/\/+$/, '')
  url.pathname = path.endsWith('/audio/transcriptions') ? path : `${path}/audio/transcriptions`
  return url.href
}

async function transcribeSpeech(wav: Uint8Array, options: TranscribeOptions): Promise<string> {
  const url = speechEndpoint(options.endpoint)
  if (!url) throw new UiError(uiMessage('streamBError.speechAddress'))
  if (!options.modelId.trim()) throw new UiError(uiMessage('streamBError.speechModel'))

  const boundary = `abele-${crypto.randomUUID()}`
  const fields = { model: options.modelId, response_format: 'json', language: options.language }
  const entries = Object.entries(fields).filter((entry): entry is [string, string] => !!entry[1])
  const file = { key: 'file', fileName: 'recording.wav', contentType: 'audio/wav' }
  const encoder = new TextEncoder()
  const parts = entries.map(
    ([name, value]) =>
      `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`
  )
  const prefix = encoder.encode(
    parts.join('') +
      `--${boundary}\r\nContent-Disposition: form-data; name="${file.key}"; filename="${file.fileName}"\r\nContent-Type: ${file.contentType}\r\n\r\n`
  )
  const suffix = encoder.encode(`\r\n--${boundary}--\r\n`)
  const body = new Uint8Array(prefix.length + wav.length + suffix.length)
  body.set(prefix)
  body.set(wav, prefix.length)
  body.set(suffix, prefix.length + wav.length)

  const response = await requestText({
    url,
    method: 'POST',
    keyConsent: SERVICE_REQUEST,
    signal: options.signal,
    headers: {
      ...(options.apiKey ? { Authorization: `Bearer ${options.apiKey}` } : {}),
      'Content-Type': `multipart/form-data; boundary=${boundary}`,
    },
    body: body.buffer,
    timeoutMs: 600_000,
    nativeMultipart: () => [
      ...entries.map(([key, value]) => ({ type: 'string' as const, key, value })),
      { ...file, type: 'base64File', value: toBase64(wav) },
    ],
    sameOriginRedirects: true,
    maxRedirects: 0,
  }).catch((error: unknown) => {
    const timeout = error instanceof Error && /time[ -]?out|timed out/i.test(error.message)
    throw new UiError(
      uiMessage(timeout ? 'streamBError.speechTimeout' : 'streamBError.speechNetwork')
    )
  })
  const { status } = response
  if (status === 401 || status === 403) throw new UiError(uiMessage('streamBError.speechAuth'))
  if (status === 404) throw new UiError(uiMessage('streamBError.speechNotFound'))
  if (status === 413) throw new UiError(uiMessage('streamBError.speechTooLarge'))
  if (status === 429) throw new UiError(uiMessage('streamBError.speechRateLimit'))
  if (status >= 500)
    throw new UiError(uiMessage('streamBError.speechServer', { v0: String(status) }))
  if (status >= 300) throw new UiError(uiMessage('streamBError.7fce93039c', { v0: String(status) }))

  const type = headerValue(response.headers, 'content-type')?.split(';')[0].trim().toLowerCase()
  let text = response.text.trim()
  // Match markup at the beginning, including error fragments without a document wrapper.
  // A comparison or an angle bracket within the transcript is ordinary text.
  const html =
    /^(?:<!--|<!doctype\s+html\b|<\/?(?:html|head|body|title|meta|link|style|script|main|section|article|header|footer|div|span|p|h[1-6]|pre|code|strong|em|b|i|a|br|hr|img|ul|ol|li|table|tr|td|form)(?=[\s/>])[^>]*>)/i
  if (type === 'text/html' || type === 'application/xhtml+xml' || html.test(text))
    throw new UiError(uiMessage('streamBError.speechResponse'))
  if (
    text &&
    (type?.endsWith('/json') || type?.endsWith('+json') || (!type && text.startsWith('{')))
  ) {
    try {
      const result = JSON.parse(text) as { text?: unknown } | null
      if (typeof result?.text !== 'string') throw new Error()
      text = result.text.trim()
    } catch {
      throw new UiError(uiMessage('streamBError.speechResponse'))
    }
  }
  if (!text) throw new UiError(uiMessage('streamBError.speechEmpty'))
  return text
}
