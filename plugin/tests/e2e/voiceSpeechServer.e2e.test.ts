import { encodeWav, TARGET_SAMPLE_RATE } from '@/audio/wav'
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
import { rebindFixtureListener } from './helpers/fixtureRebind'
import { exposeToPhone, screenshot } from './helpers/phone'
import { shotDir } from './helpers/shots'
import { onPhone, targets } from './helpers/target'

targets('desktop', 'phone')
const realPhone = onPhone()
const available = realPhone || (isObsidianRunning() && hasTestApi())
const shots = shotDir('abele-voice-speech')

it.skipIf(!available)(
  'uploads WAV and shows the connection settings on desktop and phone layouts',
  async () => {
    const uploads: string[] = []
    const receiverErrors: string[] = []
    const wav = [...encodeWav(new Float32Array([0, 0.1, -0.1]), TARGET_SAMPLE_RATE)]
    const apiKey = realPhone ? 'sample-speech-key' : ''
    const server = createServer(async (req, res) => {
      if (req.method === 'GET' && req.url === '/') return res.end('ready')
      try {
        expect(req.method).toBe('POST')
        expect(req.headers.authorization).toBe(apiKey ? `Bearer ${apiKey}` : undefined)
        const chunks = []
        for await (const chunk of req) chunks.push(chunk)
        const form = await new Response(Buffer.concat(chunks), {
          headers: { 'content-type': req.headers['content-type']! },
        }).formData()
        const audio = form.get('file') as File
        expect(req.url).toBe('/v1/audio/transcriptions')
        expect(audio.type).toBe('audio/wav')
        expect(audio.name).toBe('recording.wav')
        expect([...new Uint8Array(await audio.arrayBuffer())]).toEqual(wav)
        expect(form.get('language')).toBe('en')
        expect(form.get('response_format')).toBe('json')
        const model = String(form.get('model'))
        uploads.push(model)
        if (model === 'sample-large') {
          res.statusCode = 413
          res.setHeader('content-type', 'text/html')
          res.end('<html>Sample request rejected</html>')
        } else if (realPhone) {
          res.setHeader('content-type', 'text/plain; charset=utf-8')
          res.end('Sample transcript')
        } else {
          res.setHeader('content-type', 'application/json')
          res.end(JSON.stringify({ text: 'Sample transcript' }))
        }
      } catch (error) {
        receiverErrors.push(String(error))
        res.statusCode = 400
        res.end()
      }
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    let port = (server.address() as import('node:net').AddressInfo).port
    let unexpose: (() => Promise<void>) | undefined
    try {
      if (realPhone) {
        const excluded = new Set([port])
        unexpose = await exposeToPhone(port, 20000, true, async () => {
          port = await rebindFixtureListener(server, excluded)
          return port
        })
      }
      const base = `http://127.0.0.1:${port}/v1/`
      const result = await evalLong(`(async () => {
      const { transcribe } = window.__abeleTest
      const wav = new Uint8Array(${JSON.stringify(wav)})
      const options = { kind: 'speech', endpoint: ${JSON.stringify(base)}, apiKey: ${JSON.stringify(apiKey)}, modelId: 'sample-model', language: 'en' }
      const text = await transcribe(wav, options)
      const error = await transcribe(wav, { ...options, modelId: 'sample-large' })
        .then(() => '', error => error.message)
      return { text, error }
    })()`)
      expect(receiverErrors).toEqual([])
      expect(JSON.parse(result)).toEqual({
        text: 'Sample transcript',
        error: 'The recording exceeds the speech server’s upload limit.',
      })
      expect(uploads).toEqual(['sample-model', 'sample-large'])

      const layouts = realPhone
        ? [true]
        : process.env.ABELE_E2E_REAL_PHONE === '1'
          ? [false]
          : [false, true]
      for (const mobile of layouts) {
        if (mobile && !realPhone) await enterPhone()
        const prefix = shots + (realPhone ? '/real-phone-' : mobile ? '/phone-' : '/desktop-')
        expect(
          await evalLong(
            `(async () => {
        const config = window.__abeleTest.AbeleConfig.getInstance()
        const previous = JSON.parse(JSON.stringify(config.ai))
        const realPhone = ${realPhone}
        const remote = realPhone ? null : require('@electron/remote')
        let screenshotPending = false
        const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
        const until = async fn => {
          for (let attempt = 0; attempt < 120; attempt++) {
            const value = fn()
            if (value) return value
            await wait(50)
          }
          throw Error('Voice settings did not render')
        }
        const restore = async () => {
          app.setting.close()
          config.editSettings(() => { config.ai = previous })
          await config.saveSettings()
        }
        try {
          config.editSettings(() => { config.ai.enabled = true; delete config.ai.voice })
          app.setting.open()
          app.setting.openTabById('abele')
          if (app.setting.activeTab?.id === 'abele') app.setting.activeTab.display()
          const root = await until(() => app.setting.activeTab?.id === 'abele' && app.setting.activeTab.containerEl)
          const settingsWindow = remote && await (${waitForLiveWindow.toString()})(
            () => remote.BrowserWindow.getAllWindows(), app.vault.getName(), 5000, wait,
            () => root.ownerDocument === document ? remote.getCurrentWindow() : undefined
          )
          settingsWindow?.setContentSize(${mobile ? 390 : 900}, ${mobile ? 844 : 800})
          const press = async (selector, label) => {
            const el = await until(() => [...root.querySelectorAll(selector)].find(node => node.textContent.trim() === label))
            el.click()
          }
          await press('.abele-settings__nav .abele-tabs__tab', 'AI Agent')
          await press('.abele-ai-settings__tabs .abele-tabs__tab', 'Models')
          if (${mobile} && (!root.querySelector('.abele-settings__content_phone') || root.querySelector('.abele-settings__nav'))) {
            throw Error('Phone settings must show the selected page without a sidebar')
          }
          const row = label => [...root.querySelectorAll('.setting-item')].find(item => item.querySelector('.setting-item-name')?.textContent.trim() === label)
          const capture = async (name, field) => {
            field.scrollIntoView({ block: 'center', behavior: 'instant' })
            await wait(300)
            const image = await (${boundedCapture.toString()})(() => settingsWindow.webContents.capturePage(), 15000)
            require('fs').writeFileSync(${JSON.stringify(prefix)} + name + '.png', image.toPNG())
          }
          const picker = await until(() => row('Connection kind')?.querySelector('select'))
          if (picker.value !== 'chat') throw Error('Chat connection is not the default')
          const spacing = item => {
            const style = item.ownerDocument.defaultView.getComputedStyle(item)
            return [style.paddingBlockStart, style.paddingBlockEnd, style.marginBlockStart, style.marginBlockEnd, style.rowGap].join('/')
          }
          if (spacing(row('Connection kind')) !== spacing(row('Auxiliary Model'))) {
            throw Error('Voice settings row spacing differs from the neighbouring section')
          }
          if (!${mobile}) await capture('neighbour', row('Auxiliary Model'))
          if (!realPhone) await capture('chat', picker)
          picker.value = 'speech'
          picker.dispatchEvent(new Event('change', { bubbles: true }))
          const address = await until(() => row('Server URL')?.querySelector('input'))
          const enter = (input, value) => {
            input.value = value
            input.dispatchEvent(new Event('input', { bubbles: true }))
            input.dispatchEvent(new Event('change', { bubbles: true }))
          }
          enter(address, ${JSON.stringify(base)})
          enter(row('Model id').querySelector('input'), 'sample-model')
          enter(row('Language').querySelector('input'), 'en')
          await until(() => config.ai.voice?.speechLanguage === 'en')
          if (realPhone) {
            address.scrollIntoView({ block: 'center', behavior: 'instant' })
            await wait(300)
            window.__abeleVoiceSettingsRestore = restore
            screenshotPending = true
            return 'captured'
          }
          await capture('filled', address)
          enter(address, 'invalid-address')
          const error = await until(() => row('Server URL')?.querySelector('[role="alert"]'))
          const style = error.ownerDocument.defaultView.getComputedStyle(error)
          if (!['start', 'left'].includes(style.textAlign) ||
              Math.abs(error.getBoundingClientRect().left - address.getBoundingClientRect().left) > 2) {
            throw Error('The address error must start under the address field')
          }
          await capture('error', error)
          return 'captured'
        } finally {
          if (!screenshotPending) await restore()
        }
      })()`,
            85_000
          )
        ).toBe('captured')
        if (realPhone) screenshot(prefix + 'filled.png')
      }
    } finally {
      try {
        if (realPhone) {
          await evalLong(
            `(async () => {
            const restore = window.__abeleVoiceSettingsRestore
            delete window.__abeleVoiceSettingsRestore
            await restore?.()
            return true
          })()`,
            15_000
          )
        } else if (evalJson<boolean>('!!app.isMobile')) {
          await reloadApp('app.emulateMobile(false)')
        }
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

/** What every step of the second case starts with: its state outlives one evaluated script. */
const heldPrelude = `
  const api = window.__abeleTest, plugin = app.plugins.plugins.abele
  const config = api.AbeleConfig.getInstance(), store = api.secrets()
  const keyId = 'sample-synced-speech', value = 'sample-synced-value'
  const locals = ['abele-key-destinations-v1', 'abele-key-refused-v1']
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
  const cards = () => window.__e2eHost?.surfaces.querySelectorAll('.modal .abele-voice')
    ?? [...document.querySelectorAll('.modal .abele-voice')]
  const liveCard = () => {
    const prior = window.__abeleVoiceHeld?.priorCards
    return prior && cards().find(card => card.isConnected && !prior.has(card))
  }
  const describeCards = () => cards().map(card => ({
    main: card.ownerDocument === document,
    text: card.textContent.trim(),
    buttons: [...card.querySelectorAll('button')].map(button => button.getAttribute('aria-label') ?? button.textContent.trim())
  }))
  const until = async (fn, what, evidence = describeCards) => {
    for (let attempt = 0; attempt < 200; attempt++) {
      const found = fn()
      if (found) return found
      await wait(50)
    }
    throw Error('Did not appear: ' + what + '; voice cards: ' + JSON.stringify(evidence()))
  }
  const button = (root, text) => [...(root?.querySelectorAll('button') ?? [])].find(one => one.textContent.trim() === text)
`

it.skipIf(!available)(
  'sends the key to an address from another device, and asks about one nobody chose',
  async () => {
    const seen: (string | undefined)[] = []
    const server = createServer((req, res) => {
      req.resume()
      req.on('end', () => {
        if (req.method === 'GET') return res.end('ready')
        seen.push(req.headers.authorization)
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify({ text: 'Sample transcript' }))
      })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    let port = (server.address() as import('node:net').AddressInfo).port
    let unexpose: (() => Promise<void>) | undefined
    const run = async (body: string): Promise<string> => {
      const raw = await evalLong(`(async () => { ${heldPrelude} ${body} })()`, 60_000)
      if (raw.startsWith('Error:')) throw new Error(raw)
      return raw
    }
    const wav = [...encodeWav(new Float32Array(8000).fill(0.1), TARGET_SAMPLE_RATE)]
    /** Settings written by another device, on one that was never asked about any address. */
    const arrive = (held: boolean) => `
      for (const name of locals) app.saveLocalStorage(name, {})
      const arrived = JSON.parse(JSON.stringify(window.__abeleVoiceHeld.data ?? {}))
      const origin = 'http://127.0.0.1:${port}'
      arrived.ai = { ...arrived.ai, enabled: true, voice: { modelId: '', endpoint: '', apiKeyId: '', language: '',
        kind: 'speech', speechEndpoint: origin + '/v1', speechModelId: 'sample-model', speechApiKeyId: keyId,
        ...(${held} ? { unconfirmedAddresses: [{ keyId, origin }] } : {}) } }
      await plugin.saveData(arrived)
      await config.reloadSettings()
      if (config.ai.voice?.speechEndpoint !== origin + '/v1') throw Error('The arrived settings were not read')
    `
    /** Records through the real card; only the microphone is made up. */
    const record = `
      window.__abeleVoiceHeld.priorCards = new Set(cards())
      window.__abeleVoiceHeld.words = api.dictate(app)
      const heldCard = await until(liveCard, 'voice card')
      const evidence = () => ({ heldConnected: heldCard.isConnected, cards: describeCards() })
      const finish = () => liveCard()?.querySelector('[aria-label="Finish recording"]')
      const recording = 'recording with ' + (navigator.mediaDevices?.getUserMedia === window.__abeleVoiceHeld.microphone ? 'the made up' : 'another') + ' microphone'
      await until(finish, recording, evidence)
      await wait(300)
      ;(await until(finish, recording, evidence)).click()
      ;(await until(() => { const card = liveCard(); return card && button(card, 'Insert') }, 'Insert', evidence)).click()
    `
    const allowed = `
      const saved = await plugin.loadData()
      if (saved.ai.voice.unconfirmedAddresses?.length) throw Error('The wait is still in the settings')
    `
    try {
      if (realPhone) {
        const excluded = new Set([port])
        unexpose = await exposeToPhone(port, 20000, true, async () => {
          port = await rebindFixtureListener(server, excluded)
          return port
        })
      }
      const layouts = realPhone
        ? [true]
        : process.env.ABELE_E2E_REAL_PHONE === '1'
          ? [false]
          : [false, true]
      for (const mobile of layouts) {
        if (mobile && !realPhone) await enterPhone()
        const prefix = shots + (realPhone ? '/real-phone-' : mobile ? '/phone-' : '/desktop-')
        const picture = (name: string, window: string) =>
          realPhone
            ? ''
            : `await wait(300)
               {
                 const target = ${window}
                 const image = await (${boundedCapture.toString()})(() => target.webContents.capturePage(), 15000)
                 require('fs').writeFileSync(${JSON.stringify(prefix + name + '.png')}, image.toPNG())
               }`
        seen.length = 0
        try {
          await run(`
            const existing = store.get(keyId)
            // A killed run leaves this synthetic value in the persistent key slot.
            if (existing && existing !== value) throw Error('The sample key slot is occupied')
            const media = navigator.mediaDevices, Recorder = window.MediaRecorder
            window.__abeleVoiceHeld = { data: await plugin.loadData(), local: locals.map(name => app.loadLocalStorage(name)),
              media: Object.getOwnPropertyDescriptor(media, 'getUserMedia'), Recorder,
              // Held: WebKit may drop the object of the devices, and the made up microphone with it.
              devices: media }
            window.__abeleVoiceHeld.microphone = async () => {
              const context = window.__abeleVoiceHeld.context = new AudioContext()
              return context.createMediaStreamDestination().stream
            }
            Object.defineProperty(media, 'getUserMedia', { configurable: true, value: window.__abeleVoiceHeld.microphone })
            const sound = new Uint8Array(${JSON.stringify(wav)})
            window.MediaRecorder = class {
              static isTypeSupported() { return false }
              state = 'inactive'
              mimeType = 'audio/wav'
              start() { this.state = 'recording' }
              pause() { this.state = 'paused' }
              resume() { this.state = 'recording' }
              stop() {
                this.state = 'inactive'
                setTimeout(() => {
                  this.ondataavailable?.({ data: new Blob([sound], { type: 'audio/wav' }) })
                  this.onstop?.()
                }, 0)
              }
            }
            store.set(keyId, value)
            await store.flush()
            return 'ready'
          `)

          expect(
            await run(`${arrive(false)} ${record} return await window.__abeleVoiceHeld.words`)
          ).toBe('Sample transcript')
          expect(seen).toEqual(['Bearer sample-synced-value'])

          const said = await run(`${arrive(true)} ${record}
            const alert = await until(() => liveCard()?.querySelector('[role="alert"]'), 'the reason')
            const allow = await until(() => button(liveCard(), 'Allow and continue'), 'Allow and continue')
            const box = allow.getBoundingClientRect()
            if (box.left < 0 || box.right > innerWidth || box.bottom > innerHeight) throw Error('The button is off the screen')
            ${picture('voice-held', `require('@electron/remote').getCurrentWindow()`)}
            return alert.textContent`)
          if (realPhone) screenshot(prefix + 'voice-held.png')
          expect(said).toContain(`http://127.0.0.1:${port}`)
          expect(seen).toHaveLength(1)

          expect(
            await run(`
              ;(await until(() => button(liveCard(), 'Allow and continue'), 'Allow and continue')).click()
              const words = await window.__abeleVoiceHeld.words
              ${allowed}
              return words`)
          ).toBe('Sample transcript')
          expect(seen).toEqual(['Bearer sample-synced-value', 'Bearer sample-synced-value'])

          await run(`${arrive(true)}
            app.setting.open()
            app.setting.openTabById('abele')
            if (app.setting.activeTab?.id === 'abele') app.setting.activeTab.display()
            const root = await until(() => app.setting.activeTab?.id === 'abele' && app.setting.activeTab.containerEl, 'settings')
            const press = async (selector, label) =>
              (await until(() => [...root.querySelectorAll(selector)].find(one => one.textContent.trim() === label), label)).click()
            await press('.abele-settings__nav .abele-tabs__tab', 'AI Agent')
            await press('.abele-ai-settings__tabs .abele-tabs__tab', 'Models')
            const row = await until(() => root.querySelector('.abele-key-address-notice'), 'the row of the held address')
            row.scrollIntoView({ block: 'center', behavior: 'instant' })
            await wait(300)
            ${picture(
              'settings-held',
              `await (${waitForLiveWindow.toString()})(
                () => require('@electron/remote').BrowserWindow.getAllWindows(), app.vault.getName(), 5000, wait,
                () => root.ownerDocument === document ? require('@electron/remote').getCurrentWindow() : undefined
              )`
            )}
            return 'shown'`)
          if (realPhone) screenshot(prefix + 'settings-held.png')

          await run(`
            const root = app.setting.activeTab.containerEl
            button(root.querySelector('.abele-key-address-notice'), 'Allow this address').click()
            await until(() => !root.querySelector('.abele-key-address-notice'), 'the row to go')
            ${allowed}
            return 'allowed'`)
          expect(seen).toHaveLength(2)
        } finally {
          await run(`
            const before = window.__abeleVoiceHeld
            if (!before) return 'nothing to restore'
            app.setting.close()
            liveCard()?.closest('.modal-container')?.querySelector('.modal-close-button')?.click()
            window.MediaRecorder = before.Recorder
            if (before.media) Object.defineProperty(navigator.mediaDevices, 'getUserMedia', before.media)
            else delete navigator.mediaDevices.getUserMedia
            if (store.get(keyId) === value) { store.remove(keyId); await store.flush() }
            await plugin.saveData(before.data)
            await config.reloadSettings()
            locals.forEach((name, index) => app.saveLocalStorage(name, before.local[index]))
            delete window.__abeleVoiceHeld
            return 'restored'`)
        }
      }
    } finally {
      try {
        if (!realPhone && evalJson<boolean>('!!app.isMobile'))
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
  300_000
)
