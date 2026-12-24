import { uiErrorMessage, UiError, uiMessage } from '@/i18n/streamBErrors'

/**
 * Turning a recording into words.
 *
 * OpenRouter has no transcription endpoint — no `/audio/transcriptions`, no Whisper — so the
 * audio rides inside an ordinary chat message as an `input_audio` part, and the model is asked
 * to type out what it hears. That asking matters: a chat model given speech will cheerfully
 * *answer* it instead, so the instruction is explicit and the temperature is nailed to zero.
 */
import { headerValue, request as requestUrl, requestText } from '@/helpers/http'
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
  kind?: 'chat' | 'speech'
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

const toBase64 = (bytes: Uint8Array): string => {
  let binary = ''
  // In chunks: `String.fromCharCode(...bytes)` on a minute of audio is a million arguments,
  // which overflows the call stack rather than returning a string.
  const CHUNK = 0x8000
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  }
  return btoa(binary)
}

/** A model that wrapped the words in a code fence or quotes despite being asked not to. */
const unwrap = (text: string): string =>
  text
    .replace(/^```[a-z]*\n?/i, '')
    .replace(/\n?```$/, '')
    .replace(/^["«](.*)["»]$/s, '$1')
    .trim()

export async function transcribe(wav: Uint8Array, options: TranscribeOptions): Promise<string> {
  if (options.kind === 'speech') return transcribeSpeech(wav, options)

  if (!options.apiKey) {
    throw new UiError(uiMessage('streamBError.a58f1e0c12'))
  }

  const response = await requestUrl({
    url: options.endpoint || DEFAULT_TRANSCRIPTION.endpoint,
    method: 'POST',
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
        ? uiErrorMessage(new Error(body.error.message))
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
  const encoder = new TextEncoder()
  const parts = Object.entries(fields)
    .filter(([, value]) => value)
    .map(
      ([name, value]) =>
        `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`
    )
  const prefix = encoder.encode(
    parts.join('') +
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="recording.wav"\r\nContent-Type: audio/wav\r\n\r\n`
  )
  const suffix = encoder.encode(`\r\n--${boundary}--\r\n`)
  const body = new Uint8Array(prefix.length + wav.length + suffix.length)
  body.set(prefix)
  body.set(wav, prefix.length)
  body.set(suffix, prefix.length + wav.length)

  const response = await requestText({
    url,
    method: 'POST',
    headers: {
      ...(options.apiKey ? { Authorization: `Bearer ${options.apiKey}` } : {}),
      'Content-Type': `multipart/form-data; boundary=${boundary}`,
    },
    body: body.buffer,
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

  const type = headerValue(response.headers, 'content-type') ?? ''
  let text = response.text.trim()
  if (/html/i.test(type) || /^(<!doctype\s+html|<html\b)/i.test(text))
    throw new UiError(uiMessage('streamBError.speechResponse'))
  if (text && (/json/i.test(type) || text.startsWith('{'))) {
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
