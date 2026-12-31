import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { encodeWav } from '@/audio/wav'
import { SPEECH_FILES } from '@/audio/local/models'
import {
  enterPhone,
  evalLong,
  hasTestApi,
  isObsidianRunning,
  reloadApp,
  waitForLiveWindow,
} from './helpers/obsidianCli'
import { boundedCapture } from './helpers/boundedCapture'
import { shotDir } from './helpers/shots'
import { onPhone, targets } from './helpers/target'
import { exposeToPhone } from './helpers/phone'
import { rebindFixtureListener } from './helpers/fixtureRebind'

targets('desktop', 'phone')
const weights = process.env.ABELE_LOCAL_SPEECH_WEIGHTS

async function startFixture(source: string) {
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
    if (request.url === '/') return response.end('ready')
    const data = files.get(request.url ?? '')
    response.statusCode = data ? 200 : 404
    response.end(data)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return server
}

it.skipIf(onPhone() || !weights || !isObsidianRunning() || !hasTestApi())(
  'recognizes a public Russian sample using the real local worker',
  async () => {
    const server = await startFixture(weights!)
    const { port } = server.address() as import('node:net').AddressInfo
    const base = JSON.stringify(`http://127.0.0.1:${port}/`)
    try {
      const shots = shotDir('abele-voice-local-live')
      for (const mobile of [false, true]) {
        if (mobile) await enterPhone(390, 844)
        const prefix = JSON.stringify(join(shots, mobile ? 'phone-' : 'desktop-'))
        const result = await evalLong(
          `(async () => {
        const { localSpeech, transcribe, dictate, AbeleConfig } = window.__abeleTest
        const base = ${base}
        const store = localSpeech.store()
        const previous = await store.read()
        const signal = new AbortController().signal
        const config = AbeleConfig.getInstance()
        const originalAi = JSON.parse(JSON.stringify(config.ai))
        const devices = navigator.mediaDevices
        const microphone = Object.getOwnPropertyDescriptor(devices, 'getUserMedia')
        let context
        const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
        const until = async find => {
          for (let count = 0; count < 500; count++) {
            const found = find()
            if (found) return found
            await pause(100)
          }
          throw Error('Expected dictation state did not render')
        }
        const capture = async (name, doc = document) => {
          await pause(200)
          const remote = require('@electron/remote')
          const target = doc === document ? remote.getCurrentWindow() :
            await (${waitForLiveWindow.toString()})(() => remote.BrowserWindow.getAllWindows(), app.vault.getName(), 5000, pause)
          const image = await (${boundedCapture.toString()})(() => target.webContents.capturePage(), 15000)
          require('fs').writeFileSync(${prefix} + name + '.png', image.toPNG())
        }
        try {
          config.editSettings(() => {
            config.ai.enabled = true
            config.ai.voice = { kind: 'local', localLanguage: 'ru', language: '', modelId: '', apiKeyId: '', endpoint: '' }
          })
          app.setting.open()
          app.setting.openTabById('abele')
          app.setting.activeTab.display()
          const doc = await until(() => app.setting.activeTab?.containerEl?.ownerDocument)
          await until(() => doc.querySelector('.abele-settings__nav, .abele-settings__back'))
          if (!doc.querySelector('.abele-settings__nav')) doc.querySelector('.abele-settings__back').click()
          const tab = (selector, label) => [...doc.querySelectorAll(selector)].find(el => el.textContent.trim() === label)
          ;(await until(() => tab('.abele-settings__nav .abele-tabs__tab', 'AI Agent'))).click()
          ;(await until(() => tab('.abele-ai-settings__tabs .abele-tabs__tab', 'Models'))).click()
          const picker = await until(() => [...doc.querySelectorAll('.setting-item select')]
            .find(el => el.options.length > 38))
          picker.scrollIntoView({ block: 'center' })
          await capture('languages', doc)
          app.setting.close()
          const loadStart = performance.now()
          const files = []
          for (const file of localSpeech.files) {
            files.push(await localSpeech.downloadFile(file, signal, () => {}, (_, init) => fetch(base + file.name, init)))
          }
          await store.write(files, signal)
          const response = await fetch(base + 'sample.wav')
          const recording = new Uint8Array(await response.arrayBuffer())
          const words = await transcribe(recording, { kind: 'local', apiKey: '', modelId: '', language: 'ru' })
          console.info("Local model and reference pass", Math.round(performance.now()-loadStart), "ms", words)
          Object.defineProperty(devices, 'getUserMedia', { configurable: true, value: async () => {
            context = new AudioContext()
            const destination = context.createMediaStreamDestination()
            const buffer = await context.decodeAudioData(recording.slice().buffer)
            const player = context.createBufferSource()
            player.buffer = buffer
            player.loop = true
            player.connect(destination)
            await context.resume()
            player.start(context.currentTime + 0.6)
            return destination.stream
          } })
          const liveStart = performance.now()
          dictate(app)
          const card = await until(() => document.querySelector('.modal .abele-voice'))
          const transcript = () => card.querySelector('.abele-voice-transcript')
          const icon = label => card.querySelector('[aria-label="' + label + '"]')
          await until(() => transcript()?.textContent.trim())
          console.info('Local first words', Math.round(performance.now()-liveStart), 'ms', transcript().textContent)
          await capture('short')
          await until(() => transcript()?.scrollHeight > transcript()?.clientHeight)
          await capture('scroll')
          icon('Pause').click()
          await until(() => icon('Carry on recording'))
          await capture('paused')
          icon('Carry on recording').click()
          const finishStart = performance.now()
          icon('Finish recording').click()
          await until(() => [...card.querySelectorAll('button')].find(el => el.textContent.trim() === 'Insert'))
          if (!transcript()?.textContent.trim()) throw Error('Missing final transcript')
          console.info('Local final pass', Math.round(performance.now()-finishStart), 'ms', transcript().textContent)
          await capture('final')
          return words
        } finally {
          app.setting.close()
          document.querySelector('.modal:has(.abele-voice) .modal-close-button')?.click()
          if (microphone) Object.defineProperty(devices, 'getUserMedia', microphone)
          else delete devices.getUserMedia
          await context?.close()
          config.editSettings(() => { config.ai = originalAi })
          await config.saveSettings()
          if (previous) await store.write(previous, signal)
          else await store.remove()
        }
      })()`,
          110_000
        )
        expect(result.toLowerCase()).toContain('видеть в темноте')
      }
    } finally {
      await reloadApp('app.emulateMobile(false)').catch(() => {})
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  },
  260_000
)

it.skipIf(!onPhone() || !weights)(
  'measures real-phone local recognition without a microphone',
  async () => {
    const server = await startFixture(weights!)
    let port = (server.address() as import('node:net').AddressInfo).port
    let unexpose: (() => Promise<void>) | undefined
    try {
      const excluded = new Set([port])
      unexpose = await exposeToPhone(port, 20000, true, async () => {
        port = await rebindFixtureListener(server, excluded)
        return port
      })
      const base = JSON.stringify(`http://127.0.0.1:${port}/`)
      const result = await evalLong(
        `(async () => {
        const { localSpeech, transcribe } = window.__abeleTest
        const base = ${base}
        const store = localSpeech.store('ru')
        const previous = await store.read()
        const options = { kind: 'local', apiKey: '', modelId: '', language: 'ru', signal: evalSignal }
        const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
        let session
        try {
          const files = []
          for (const file of localSpeech.files) {
            files.push(await localSpeech.downloadFile(
              file, evalSignal, () => {}, (_, init) => fetch(base + file.name, init)
            ))
          }
          await store.write(files, evalSignal)
          const reply = await fetch(base + 'sample.wav', { signal: evalSignal })
          if (!reply.ok) throw Error('Sample fetch failed: ' + reply.status)
          const recording = new Uint8Array(await reply.arrayBuffer())
          const audio = new DataView(recording.buffer, 44)
          const sampleCount = audio.byteLength / 2
          const pcm = Float32Array.from({ length: sampleCount }, (_, index) => audio.getInt16(index * 2, true) / 32768)
          const count = Math.ceil(pcm.length / 2400)
          const sampleSeconds = sampleCount / 16000
          let engineLoadMs = -1, coldReadyMs = -1, firstWordsMs = -1
          let totalPushMs = 0, longestPushMs = 0, completedPushes = 0, fellBehind = false
          let liveWords = ''
          localSpeech.stop()
          const liveStart = performance.now()
          session = localSpeech.openLive('ru', text => {
            liveWords = [text.settled, text.partial].filter(Boolean).join(' ')
            if (liveWords && firstWordsMs < 0) firstWordsMs = performance.now() - liveStart
          }, failed => { fellBehind ||= failed }, timing => {
            if (timing.loadMs !== undefined) {
              engineLoadMs = timing.loadMs
              coldReadyMs = performance.now() - liveStart
            }
            if (timing.pushMs !== undefined) {
              completedPushes++
              totalPushMs += timing.pushMs
              longestPushMs = Math.max(longestPushMs, timing.pushMs)
            }
          })
          if (!session) throw Error('The local live runtime did not start')
          for (let at = 0; at < pcm.length && !fellBehind; at += 2400) {
            await pause(Math.max(0, liveStart + 1000 * at / 16000 - performance.now()))
            evalSignal.throwIfAborted()
            session.push(pcm.slice(at, at + 2400))
          }
          const deadline = liveStart + 1000 * sampleSeconds + 8000
          while (!fellBehind && completedPushes < count && performance.now() < deadline) {
            evalSignal.throwIfAborted()
            await pause(25)
          }
          fellBehind ||= completedPushes !== count
          session.close()
          session = undefined
          const finalStart = performance.now()
          const finalText = await transcribe(recording, options)
          const finalMs = performance.now() - finalStart

          const longSeconds = 300
          const longStart = performance.now()
          const longText = await transcribe(async () => (function* () {
            const total = longSeconds * 16000
            const pieceSamples = 30 * 16000
            for (let at = 0; at < total; at += pieceSamples) {
              const length = Math.min(pieceSamples, total - at)
              const buffer = new ArrayBuffer(length * 2)
              const view = new DataView(buffer)
              for (let index = 0; index < length; index++) {
                view.setInt16(index * 2, audio.getInt16(((at + index) % sampleCount) * 2, true), true)
              }
              yield buffer
            }
          })(), options)
          const longFinalMs = performance.now() - longStart
          return { sampleSeconds, engineLoadMs, coldReadyMs, firstWordsMs, totalPushMs, longestPushMs,
            completedPushes, expectedPushes: count, fellBehind, finalMs, longSeconds, longFinalMs,
            liveWords, finalText, longExcerpt: longText.slice(0, 400) }
        } finally {
          session?.close()
          localSpeech.stop()
          if (previous) await store.write(previous, new AbortController().signal)
          else await store.remove()
        }
      })()`,
        180_000
      )
      const metrics = JSON.parse(result) as {
        engineLoadMs: number
        coldReadyMs: number
        firstWordsMs: number
        totalPushMs: number
        longestPushMs: number
        completedPushes: number
        expectedPushes: number
        fellBehind: boolean
        finalMs: number
        longFinalMs: number
        liveWords: string
        finalText: string
        longExcerpt: string
      }
      console.info('[local speech real phone]', JSON.stringify(metrics))
      expect(metrics.fellBehind).toBe(false)
      expect(metrics.completedPushes).toBe(metrics.expectedPushes)
      for (const key of [
        'engineLoadMs',
        'coldReadyMs',
        'firstWordsMs',
        'totalPushMs',
        'longestPushMs',
        'finalMs',
        'longFinalMs',
      ] as const) {
        expect(metrics[key]).toBeGreaterThan(0)
      }
      for (const text of [metrics.liveWords, metrics.finalText, metrics.longExcerpt]) {
        expect(text.toLowerCase()).toContain('видеть в темноте')
      }
    } finally {
      try {
        await unexpose?.()
      } finally {
        server.closeAllConnections()
        await new Promise<void>((resolve) => server.close(() => resolve()))
      }
    }
  },
  240_000
)
