/**
 * Sending a recording off to be turned into words.
 *
 * OpenRouter has no transcription endpoint: the audio goes as part of an ordinary chat
 * message, which means the model has to be *told* to write out what it hears and nothing
 * else — left to itself a chat model answers the question it heard rather than typing it out.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { transcribe, TRANSCRIPTION_MODELS, DEFAULT_TRANSCRIPTION } from '@/ai/transcription'

const { requestUrl } = vi.hoisted(() => ({ requestUrl: vi.fn() }))

vi.mock('obsidian', async () => ({
  ...(await vi.importActual<Record<string, unknown>>('../mocks/obsidian')),
  requestUrl,
}))

const wav = () => new Uint8Array([82, 73, 70, 70, 1, 2, 3, 4])

const answered = (text: string) =>
  requestUrl.mockResolvedValue({ status: 200, json: { choices: [{ message: { content: text } }] } })

const sent = () => JSON.parse(requestUrl.mock.calls.at(-1)![0].body as string)

const options = { apiKey: 'sk-test', modelId: 'google/gemini-3.5-flash-lite' }

beforeEach(() => {
  requestUrl.mockReset()
})

describe('what gets sent', () => {
  it('goes to OpenRouter as a chat message by default', async () => {
    answered('привет')

    await transcribe(wav(), options)

    expect(requestUrl.mock.calls[0][0].url).toBe(DEFAULT_TRANSCRIPTION.endpoint)
    expect(sent().model).toBe('google/gemini-3.5-flash-lite')
  })

  it('carries the audio itself, base64 and named as WAV', async () => {
    answered('привет')

    await transcribe(wav(), options)

    const part = sent().messages[0].content.find((p: { type: string }) => p.type === 'input_audio')
    expect(part.input_audio.format).toBe('wav')
    expect(part.input_audio.data).toBe('UklGRgECAwQ=')
  })

  it('tells the model to write out the speech rather than answer it', async () => {
    answered('привет')

    await transcribe(wav(), options)

    const text = sent().messages[0].content.find((p: { type: string }) => p.type === 'text').text
    expect(text.toLowerCase()).toContain('transcribe')
  })

  it('names the language when one was chosen, and says nothing when it was not', async () => {
    answered('привет')

    await transcribe(wav(), { ...options, language: 'Russian' })
    const withLanguage = sent().messages[0].content[0].text

    await transcribe(wav(), options)
    const without = sent().messages[0].content[0].text

    expect(withLanguage).toContain('Russian')
    expect(without).not.toContain('Russian')
  })

  it('uses the key it was given, and asks for no reasoning it would have to strip', async () => {
    answered('привет')

    await transcribe(wav(), options)

    expect(requestUrl.mock.calls[0][0].headers.Authorization).toBe('Bearer sk-test')
    expect(sent().temperature).toBe(0)
  })

  it('goes wherever it is pointed, for a model somewhere else entirely', async () => {
    answered('привет')

    await transcribe(wav(), { ...options, endpoint: 'https://example.dev/v1/chat/completions' })

    expect(requestUrl.mock.calls[0][0].url).toBe('https://example.dev/v1/chat/completions')
  })
})

describe('what comes back', () => {
  it('is the words, with the whitespace tidied', async () => {
    answered('  привет, как дела \n')

    await expect(transcribe(wav(), options)).resolves.toBe('привет, как дела')
  })

  /** Models like to introduce themselves; the prompt asks them not to, and this catches it. */
  it('drops a wrapper the model put around the words anyway', async () => {
    answered('```\nпривет\n```')

    await expect(transcribe(wav(), options)).resolves.toBe('привет')
  })

  it('is empty when the recording held no speech', async () => {
    answered('')

    await expect(transcribe(wav(), options)).resolves.toBe('')
  })

  it('says what went wrong rather than throwing something unreadable', async () => {
    requestUrl.mockResolvedValue({
      status: 402,
      json: { error: { message: 'Insufficient credits' } },
    })

    await expect(transcribe(wav(), options)).rejects.toThrow('Insufficient credits')
  })

  it('complains plainly when there is no key', async () => {
    await expect(transcribe(wav(), { ...options, apiKey: '' })).rejects.toThrow(/key/i)
    expect(requestUrl).not.toHaveBeenCalled()
  })
})

describe('the models offered', () => {
  it('are the two that were chosen, by their OpenRouter ids', () => {
    expect(TRANSCRIPTION_MODELS.map((m) => m.id)).toEqual([
      'google/gemini-3.5-flash-lite',
      'mistralai/voxtral-small-24b-2507',
    ])
  })

  it('each say where they run and what they cost, because that is why they were picked', () => {
    for (const model of TRANSCRIPTION_MODELS) {
      expect(model.note).toBeTruthy()
    }
  })
})

it('uploads a keyless WAV to an OpenAI-compatible receiver', async () => {
  const { createServer, request } = await import('node:http')
  const { setRequestTransport } = await import('@/helpers/http')
  const server = createServer(async (req, res) => {
    try {
      expect(req.url).toBe('/v1/audio/transcriptions')
      expect(req.headers.authorization).toBeUndefined()
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      const form = await new Response(Buffer.concat(chunks), {
        headers: { 'content-type': req.headers['content-type']! },
      }).formData()
      expect(form.get('model')).toBe('sample-model')
      expect(form.get('language')).toBe('en')
      expect(form.get('response_format')).toBe('json')
      const audio = form.get('file') as File
      expect(audio.name).toBe('recording.wav')
      expect(audio.type).toBe('audio/wav')
      expect(new Uint8Array(await audio.arrayBuffer())).toEqual(wav())
      res.end(JSON.stringify({ text: 'Sample transcript' }))
    } catch (error) {
      res.statusCode = 400
      res.end(String(error))
    }
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    const { port } = server.address() as import('node:net').AddressInfo
    setRequestTransport(
      ({ url, method, headers, body }) =>
        new Promise((resolve, reject) => {
          const upload = request(url, { method, headers }, async (response) => {
            const chunks = []
            for await (const chunk of response) chunks.push(chunk)
            resolve({
              status: response.statusCode!,
              headers: {},
              text: Buffer.concat(chunks).toString(),
              arrayBuffer: new ArrayBuffer(0),
              json: undefined,
            })
          })
          upload.on('error', reject)
          upload.end(body instanceof ArrayBuffer ? Buffer.from(body) : body)
        })
    )
    await expect(
      transcribe(wav(), {
        kind: 'speech',
        endpoint: `http://127.0.0.1:${port}/v1/`,
        apiKey: '',
        modelId: 'sample-model',
        language: 'en',
      })
    ).resolves.toBe('Sample transcript')
  } finally {
    setRequestTransport(undefined)
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

describe('speech server responses', () => {
  const speech = {
    kind: 'speech',
    endpoint: 'https://speech.example.com/v1/audio/transcriptions/',
    apiKey: '',
    modelId: 'sample-model',
  } as const

  it.each([
    [401, 'denied access'],
    [403, 'denied access'],
    [404, 'endpoint or model'],
    [413, 'upload limit'],
    [429, 'too many requests'],
    [503, 'HTTP 503'],
    [200, 'unexpected response'],
  ])('handles HTML at HTTP %i without displaying the response body', async (status, message) => {
    const { setRequestTransport } = await import('@/helpers/http')
    const send = vi.fn().mockResolvedValue({
      status,
      text: '<html>Sample private error</html>',
      headers: { 'content-type': 'text/html' },
    })
    setRequestTransport(send)
    try {
      await expect(transcribe(wav(), speech)).rejects.toThrow(message)
      expect(send.mock.calls[0][0].url).toBe('https://speech.example.com/v1/audio/transcriptions')
    } finally {
      setRequestTransport(undefined)
    }
  })

  it('accepts plain text and rejects an empty transcript', async () => {
    const { setRequestTransport } = await import('@/helpers/http')
    const send = vi
      .fn()
      .mockResolvedValueOnce({ status: 200, text: ' Sample transcript\n', headers: {} })
      .mockResolvedValueOnce({ status: 200, text: '{"text":" "}', headers: {} })
    setRequestTransport(send)
    try {
      await expect(transcribe(wav(), speech)).resolves.toBe('Sample transcript')
      await expect(transcribe(wav(), speech)).rejects.toThrow('empty transcript')
    } finally {
      setRequestTransport(undefined)
    }
  })

  it.each([
    ['text/plain', '<h1>Service unavailable</h1>', null],
    ['', '<div><p>Service unavailable</p></div>', null],
    ['', '<!-- error -->\n<title>Service unavailable</title>', null],
    ['text/plain', '< 5 and 6 > 4', '< 5 and 6 > 4'],
    ['', 'Write <example> as a placeholder', 'Write <example> as a placeholder'],
    ['', '<example> is a placeholder', '<example> is a placeholder'],
    ['text/plain; charset=utf-8', '{"text":"sample"}', '{"text":"sample"}'],
    ['application/json', '{"text":"sample"}', 'sample'],
    ['', '{"text":"sample"}', 'sample'],
  ])('interprets %s response %s', async (type, text, expected) => {
    const { setRequestTransport } = await import('@/helpers/http')
    setRequestTransport(
      vi.fn().mockResolvedValue({
        status: 200,
        text,
        headers: type ? { 'content-type': type } : {},
      })
    )
    try {
      const result = transcribe(wav(), speech)
      if (expected === null) await expect(result).rejects.toThrow('unexpected response')
      else await expect(result).resolves.toBe(expected)
    } finally {
      setRequestTransport(undefined)
    }
  })

  it('allows ten minutes for upload and recognition together', async () => {
    const { setRequestTransport } = await import('@/helpers/http')
    vi.useFakeTimers()
    setRequestTransport(() => new Promise(() => {}))
    try {
      const completed = vi.fn()
      const result = transcribe(wav(), speech).catch(completed)
      await vi.advanceTimersByTimeAsync(599_999)
      expect(completed).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1)
      await result
      expect(completed).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'The speech server took too long to respond.',
        })
      )
    } finally {
      setRequestTransport(undefined)
      vi.useRealTimers()
    }
  })

  it('reports a timeout without exposing transport details', async () => {
    const { setRequestTransport } = await import('@/helpers/http')
    setRequestTransport(vi.fn().mockRejectedValue(new Error('Request timed out after 30s')))
    try {
      await expect(transcribe(wav(), speech)).rejects.toThrow('took too long to respond')
    } finally {
      setRequestTransport(undefined)
    }
  })
})

it.each(['ios', 'android'])(
  'passes binary multipart and the speech deadline through the %s bridge',
  async (platform) => {
    const request = vi.fn().mockResolvedValue({
      status: 200,
      headers: { 'content-type': 'text/plain' },
      data: btoa('Sample transcript'),
    })
    vi.stubGlobal('Capacitor', {
      isNativePlatform: () => true,
      getPlatform: () => platform,
      Plugins: { CapacitorHttp: { request } },
    })
    try {
      await expect(
        transcribe(wav(), {
          kind: 'speech',
          endpoint: 'https://speech.example.com',
          apiKey: '',
          modelId: 'sample-model',
        })
      ).resolves.toBe('Sample transcript')

      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'https://speech.example.com/audio/transcriptions',
          method: 'POST',
          dataType: 'formData',
          disableRedirects: true,
          connectTimeout: platform === 'ios' ? 600_000 : 30_000,
          readTimeout: 600_000,
        })
      )
      expect(request.mock.calls[0][0].data).toEqual([
        { type: 'string', key: 'model', value: 'sample-model' },
        { type: 'string', key: 'response_format', value: 'json' },
        {
          type: 'base64File',
          key: 'file',
          fileName: 'recording.wav',
          contentType: 'audio/wav',
          value: Buffer.from(wav()).toString('base64'),
        },
      ])

      request.mockResolvedValue({
        status: 413,
        headers: { 'content-type': 'text/html' },
        data: '<html>Sample private error</html>',
      })
      await expect(
        transcribe(wav(), {
          kind: 'speech',
          endpoint: 'https://speech.example.com',
          apiKey: '',
          modelId: 'sample-model',
        })
      ).rejects.toThrow('upload limit')
    } finally {
      vi.unstubAllGlobals()
    }
  }
)

it('waits for a long recording longer than an ordinary request', async () => {
  vi.useFakeTimers()
  try {
    requestUrl.mockImplementation(
      () =>
        new Promise((resolve) =>
          setTimeout(
            () => resolve({ status: 200, json: { choices: [{ message: { content: 'Sample' } }] } }),
            31_000
          )
        )
    )
    const result = transcribe(wav(), options).catch((error: Error) => error.message)
    await vi.advanceTimersByTimeAsync(31_000)
    expect(await result).toBe('Sample')
  } finally {
    vi.useRealTimers()
  }
})
