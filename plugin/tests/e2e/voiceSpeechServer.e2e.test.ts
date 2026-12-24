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
