import { createServer } from 'node:http'
import { expect, it } from 'vitest'
import { boundedCapture } from './helpers/boundedCapture'
import {
  enterPhone,
  evalJson,
  evalLong,
  hasTestApi,
  isObsidianRunning,
  reloadApp,
  waitForLiveWindow,
} from './helpers/obsidianCli'
import { exposeToPhone, screenshot } from './helpers/phone'
import { rebindFixtureListener } from './helpers/fixtureRebind'
import { shotDir } from './helpers/shots'
import { onPhone, targets } from './helpers/target'

targets('desktop', 'phone')
const phone = onPhone()
const available = phone || (isObsidianRunning() && hasTestApi())

const prelude = `
  const state = window.__abeleLocalVoice
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
  const until = async find => {
    for (let attempt = 0; attempt < 160; attempt++) {
      const match = find()
      if (match) return match
      await pause(50)
    }
    throw Error('Expected local voice state did not render')
  }
  const button = (root, label) => [...root.querySelectorAll('button')]
    .find(node => node.textContent.trim() === label)
  const settingsDoc = () => app.setting.activeTab?.containerEl?.ownerDocument
  const row = label => [...(settingsDoc()?.querySelectorAll('.setting-item') ?? [])]
    .find(node => node.querySelector('.setting-item-name')?.textContent.trim() === label)
`

const run = (body: string) => evalLong(`(async () => { ${prelude} ${body} })()`, 40_000)

it.skipIf(!available)(
  'shows local model states and a voice card that needs the model',
  async () => {
    let requests = 0
    let fail: (() => void) | undefined
    const server = createServer((request, response) => {
      response.setHeader('Access-Control-Allow-Origin', '*')
      if (request.url === '/') return response.end('ready')
      requests++
      // Send headers so the download enters the streaming state before the test releases it.
      response.writeHead(200)
      response.write('sample')
      fail = () => response.end()
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    let port = (server.address() as import('node:net').AddressInfo).port
    let unexpose: (() => Promise<void>) | undefined
    const shots = shotDir('abele-voice-local')
    try {
      if (phone) {
        const excluded = new Set([port])
        unexpose = await exposeToPhone(port, 20000, true, async () => {
          port = await rebindFixtureListener(server, excluded)
          return port
        })
      }
      for (const mobile of phone ? [true] : [false, true]) {
        if (mobile && !phone) await enterPhone()
        const origin = JSON.stringify(`http://127.0.0.1:${port}/sample.gz`)
        const capture = async (label: string, selector: string) => {
          const path = `${shots}/${phone ? 'real-phone' : mobile ? 'phone' : 'desktop'}-${label}.png`
          expect(
            await run(`
          const element = await until(() => ${selector})
          element.scrollIntoView({ block: 'center' })
          await pause(250)
          if (!${phone}) {
            const remote = require('@electron/remote')
            const window = element.ownerDocument === document ? remote.getCurrentWindow() :
              await (${waitForLiveWindow.toString()})(() => remote.BrowserWindow.getAllWindows(), app.vault.getName(), 5000, pause)
            const image = await (${boundedCapture.toString()})(() => window.webContents.capturePage(), 15000)
            require('fs').writeFileSync(${JSON.stringify(path)}, image.toPNG())
          }
          return 'ready'
        `)
          ).toBe('ready')
          if (phone) screenshot(path)
        }
        const model = "row('Speech recognition model')"
        const previousRequests = requests
        try {
          expect(
            await run(`
          const api = window.__abeleTest
          const config = api.AbeleConfig.getInstance()
          const store = api.localSpeech.store()
          window.__abeleLocalVoice = { config, previous: JSON.parse(JSON.stringify(config.ai)),
            files: await store.read(), store, fetch: window.fetch, recorder: window.MediaRecorder,
            devices: navigator.mediaDevices, microphone: Object.getOwnPropertyDescriptor(navigator.mediaDevices, 'getUserMedia') }
          await store.remove()
          const original = window.fetch
          window.fetch = (url, init) => typeof url === 'string' && url.startsWith('https://raw.githubusercontent.com/dkaraush/tinyasr/')
            ? original(${origin}, init) : original(url, init)
          config.editSettings(() => { config.ai.enabled = true })
          app.setting.open()
          app.setting.openTabById('abele')
          app.setting.activeTab.display()
          const doc = await until(settingsDoc)
          const tab = (selector, label) => [...doc.querySelectorAll(selector)]
            .find(node => node.textContent.trim() === label)
          await until(() => doc.querySelector('.abele-settings__nav, .abele-settings__back'))
          if (!doc.querySelector('.abele-settings__nav'))
            doc.querySelector('.abele-settings__back')?.click()
          ;(await until(() => tab('.abele-settings__nav .abele-tabs__tab', 'AI Agent'))).click()
          ;(await until(() => tab('.abele-ai-settings__tabs .abele-tabs__tab', 'Models'))).click()
          window.__abeleLocalVoice.choose = async value => {
            const picker = await until(() => row('Connection kind')?.querySelector('select'))
            picker.value = value
            picker.dispatchEvent(new doc.defaultView.Event('change', { bubbles: true }))
          }
          await window.__abeleLocalVoice.choose('local')
          return 'opened'
        `)
          ).toBe('opened')
          await capture('missing', `button(${model} ?? document, 'Download model')`)
          expect(requests).toBe(previousRequests)
          await run(`button(${model}, 'Download model').click(); return true`)
          await capture('downloading', `button(${model} ?? document, 'Cancel')`)
          await expect.poll(() => requests).toBe(previousRequests + 1)
          fail?.()
          await capture('failed', `${model}?.querySelector('[role="alert"]')`)
          await run(`
          await state.choose('chat')
          await pause(100)
          await state.store.write(Array.from({ length: 3 }, () => new ArrayBuffer(1)), new AbortController().signal)
          await state.choose('local')
          return true
        `)
          await capture('ready', `button(${model} ?? document, 'Delete model')`)
          await run(`
          button(${model}, 'Delete model').click()
          await until(() => button(${model}, 'Download model'))
          app.setting.close()
          Object.defineProperty(state.devices, 'getUserMedia', { configurable: true, value: async () => {
            state.context = new AudioContext()
            return state.context.createMediaStreamDestination().stream
          } })
          const sample = new ArrayBuffer(16044)
          const header = new DataView(sample)
          for (const [at, text] of [[0, 'RIFF'], [8, 'WAVE'], [12, 'fmt '], [36, 'data']])
            for (let i = 0; i < text.length; i++) header.setUint8(at + i, text.charCodeAt(i))
          ;[[4,16036],[16,16],[24,16000],[28,32000],[40,16000]].forEach(([at,value]) => header.setUint32(at,value,true))
          ;[[20,1],[22,1],[32,2],[34,16]].forEach(([at,value]) => header.setUint16(at,value,true))
          window.MediaRecorder = class {
            static isTypeSupported() { return false }
            state = 'inactive'
            mimeType = 'audio/wav'
            start() { this.state = 'recording' }
            stop() {
              this.state = 'inactive'
              setTimeout(() => {
                this.ondataavailable?.({ data: new Blob([sample], { type: 'audio/wav' }) })
                this.onstop?.()
              }, 0)
            }
          }
          window.__abeleTest.dictate(app)
          const card = await until(() => document.querySelector('.modal .abele-voice'))
          ;(await until(() => card.querySelector('[aria-label="Finish recording"]'))).click()
          ;(await until(() => button(card, 'Insert'))).click()
          return true
        `)
          await capture(
            'voice-missing',
            "button(document.querySelector('.modal .abele-voice') ?? document, 'Download model')"
          )
          expect(requests).toBe(previousRequests + 1)
        } finally {
          await run(`
          if (!state) return true
          app.setting.close()
          document.querySelector('.modal:has(.abele-voice) .modal-close-button')?.click()
          window.fetch = state.fetch
          window.MediaRecorder = state.recorder
          if (state.microphone) Object.defineProperty(state.devices, 'getUserMedia', state.microphone)
          else delete state.devices.getUserMedia
          await state.context?.close()
          if (state.files) await state.store.write(state.files, new AbortController().signal)
          else await state.store.remove()
          state.config.editSettings(() => { state.config.ai = state.previous })
          await state.config.saveSettings()
          delete window.__abeleLocalVoice
          return true
        `)
        }
      }
    } finally {
      try {
        if (!phone && evalJson<boolean>('!!app.isMobile'))
          await reloadApp('app.emulateMobile(false)')
      } finally {
        try {
          await unexpose?.()
        } finally {
          server.closeAllConnections()
          await new Promise<void>((resolve) => server.close(() => resolve()))
        }
      }
    }
  },
  240_000
)
