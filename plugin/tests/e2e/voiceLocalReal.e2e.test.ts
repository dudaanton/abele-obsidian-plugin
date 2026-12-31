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
