import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { encodeWav } from '@/audio/wav'
import { SPEECH_FILES } from '@/audio/local/models'
import { evalLong, hasTestApi, isObsidianRunning } from './helpers/obsidianCli'
import { targets } from './helpers/target'

targets('desktop')
const weights = process.env.ABELE_LOCAL_SPEECH_WEIGHTS

it.skipIf(!weights || !isObsidianRunning() || !hasTestApi())(
  'recognizes a public Russian sample using the real local worker',
  async () => {
    const source = weights!
    const sample = await readFile(join(source, 'wav', 'f0.wav'))
    // This public fixture is a 16 kHz, mono, float32 WAV.
    expect(sample.toString('ascii', 50, 54)).toBe('data')
    expect(sample.readUInt32LE(24)).toBe(16000)
    const pcm = Float32Array.from({ length: sample.readUInt32LE(54) / 4 }, (_, i) =>
      sample.readFloatLE(58 + i * 4)
    )
    const recording = encodeWav(pcm, 16000)
    const files = new Map<string, Buffer>()
    for (const { name } of SPEECH_FILES) files.set('/' + name, await readFile(join(source, name)))
    files.set('/sample.wav', Buffer.from(recording))

    const server = createServer((request, response) => {
      response.setHeader('Access-Control-Allow-Origin', '*')
      const data = files.get(request.url ?? '')
      response.statusCode = data ? 200 : 404
      response.end(data)
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const { port } = server.address() as import('node:net').AddressInfo
    const base = JSON.stringify(`http://127.0.0.1:${port}/`)
    try {
      const result = await evalLong(
        `(async () => {
        const { localSpeech, transcribe } = window.__abeleTest
        const base = ${base}
        const store = localSpeech.store()
        const previous = await store.read()
        const signal = new AbortController().signal
        try {
          const files = []
          for (const file of localSpeech.files) {
            files.push(await localSpeech.downloadFile(file, signal, () => {}, (_, init) => fetch(base + file.name, init)))
          }
          await store.write(files, signal)
          const response = await fetch(base + 'sample.wav')
          const recording = new Uint8Array(await response.arrayBuffer())
          return await transcribe(recording, { kind: 'local', apiKey: '', modelId: '', language: 'ru' })
        } finally {
          if (previous) await store.write(previous, signal)
          else await store.remove()
        }
      })()`,
        90_000
      )
      expect(result.toLowerCase()).toContain('видеть в темноте')
    } finally {
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  },
  120_000
)
