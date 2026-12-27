import { modalDismiss } from './helpers/modalDismiss'
import { describe, expect, it } from 'vitest'
import { evalLong, hasTestApi, isObsidianRunning } from './helpers/obsidianCli'
import { shotDir } from './helpers/shots'
import { targets } from './helpers/target'
import { WAIT_PRELUDE } from './helpers/wait'

targets('desktop', 'phone')
const available = isObsidianRunning() && hasTestApi()
const shot = shotDir('abele-model-settings') + '/timeout.png'

describe.skipIf(!available)('per-model timeout settings on a real screen', () => {
  it('saves, reopens and clears a model override while retaining the global timeout', async () => {
    const raw = await evalLong(
      `(async () => {
      ${WAIT_PRELUDE}
      const config = window.__abeleTest.AbeleConfig.getInstance()
      const originalAi = config.ai
      let result
      try {
        config.editSettings(() => {
          config.ai = {...config.ai, enabled: true, requestTimeoutSeconds: 120, providers: [{
            id: 'sample-provider', name: 'Sample provider', baseUrl: 'https://sample.invalid/v1', apiKeyId: '',
            models: [{id: 'sample-model', name: 'Sample model', contextWindow: 1000, maxTokens: 100, supportsReasoning: false}],
          }]}
        })
        const open = async (validateGlobal = false) => {
          app.setting.open()
          app.setting.openTabById('abele')
          if (!await until(() => app.setting.activeTab?.containerEl, 5000)) throw Error('Settings did not open')
          await wait(300)
          const doc = app.setting.activeTab.containerEl.ownerDocument
          const nav = () => doc.querySelector('.abele-settings__nav .abele-tabs__tab')?.getBoundingClientRect().width
          if (!nav()) { (doc.querySelector('.abele-settings__back') ?? doc.querySelector('.modal-setting-back-button'))?.click(); await wait(300) }
          if (!await until(nav, 5000)) throw Error('Settings navigation did not open')
          ;[...doc.querySelectorAll('.abele-settings__nav .abele-tabs__tab')].find(t => t.textContent.trim() === 'AI Agent')?.click()
          if (!await until(() => doc.querySelector('.abele-ai-settings__tabs'), 5000)) throw Error('AI settings did not open')
          // The global timeout stands among the models it applies to, after the retry policy.
          ;[...doc.querySelectorAll('.abele-ai-settings__tabs .abele-tabs__tab')].find(t => t.textContent.trim() === 'Models')?.click()
          if (validateGlobal) {
            const row = await until(() => [...doc.querySelectorAll('.abele-settings__ai .setting-item')].find(e => e.querySelector('.setting-item-name')?.textContent === 'Request timeout (seconds)'), 5000)
            if (!row) throw Error('Global timeout field is missing on Models')
            const input = row.querySelector('input')
            await edit(input, '500')
            await edit(input, '5000')
            if (input.value !== '5000' || !row.querySelector('[role="alert"]') || config.ai.requestTimeoutSeconds !== 500) throw Error('Invalid global timeout was silently accepted: ' + JSON.stringify({draft: input.value, alert: !!row.querySelector('[role="alert"]'), stored: config.ai.requestTimeoutSeconds, version: config.version.value}))
            await edit(input, '120')
          }
          const provider = await until(() => doc.querySelector('.abele-ai-provider [aria-label="Change this provider and its models"]'), 5000)
          if (!provider) throw Error('Provider did not open')
          provider.click()
          const card = await until(() => [...doc.querySelectorAll('.modal .abele-card')].find(el => el.textContent.includes('Sample model')), 5000)
          if (!card) throw Error('Model card did not open')
          card.click()
          if (!await until(() => doc.querySelector('.abele-model-edit'), 5000)) throw Error('Model editor did not open')
          const editor = doc.querySelector('.abele-model-edit')
          const row = [...editor.querySelectorAll('.setting-item')].find(e => e.querySelector('.setting-item-name')?.textContent === 'Request timeout (seconds)')
          if (!row) throw Error('Model timeout field is missing')
          return {doc, editor, input: row.querySelector('input')}
        }
        const edit = async (input, value) => {
          input.value = value
          input.dispatchEvent(new Event('input', {bubbles: true}))
          await wait(700)
        }
        const save = async ({doc, editor}) => {
          editor.closest('.modal').querySelector('.abele-modal__footer button').click()
          if (!await until(() => !doc.querySelector('.abele-model-edit'), 5000)) throw Error('Model editor did not close')
          const provider = [...doc.querySelectorAll('.modal')].find(el => el.querySelector('.abele-ai-provider__delete'))
          ;[...provider.querySelectorAll('button')].find(el => el.textContent.trim() === 'Done').click()
          if (!await until(() => !provider.isConnected, 5000)) throw Error('Provider editor did not close')
          window.__abelePhoneLifecycle?.mark('model timeout save settings')
          await config.saveSettings()
          app.setting.close()
          window.__abelePhoneLifecycle?.mark('model timeout reload settings')
          await config.reloadSettings()
        }
        const capture = async (path) => {
          window.__abelePhoneLifecycle?.mark('model timeout capture')
          if (window.__e2eHost) return window.__e2eHost.shot(path)
          const fs = require('fs')
          fs.mkdirSync(${JSON.stringify(shotDir('abele-model-settings'))}, {recursive: true})
          const image = await require('@electron/remote').getCurrentWindow().webContents.capturePage()
          fs.writeFileSync(path, image.toPNG())
          return path
        }
        window.__abelePhoneLifecycle?.mark('model timeout open settings')
        const first = await open(true)
        const initial = first.input.value
        await edit(first.input, '500')
        await edit(first.input, '5000')
        const button = first.editor.closest('.modal').querySelector('.abele-modal__footer button')
        if (first.input.value !== '5000' || !first.editor.querySelector('[role="alert"]') || !button.disabled) throw Error('Invalid model timeout was silently accepted')
        button.click()
        await wait(300)
        if (!first.doc.querySelector('.abele-model-edit') || config.ai.providers[0].models[0].requestTimeoutSeconds !== undefined) throw Error('Invalid model timeout was saved')
        first.input.scrollIntoView({block: 'center'})
        await wait(300)
        const invalidShot = await capture(${JSON.stringify(shotDir('abele-model-settings') + '/timeout-invalid.png')})
        await edit(first.input, '180')
        first.input.scrollIntoView({block: 'center'})
        await wait(300)
        const r = first.input.getBoundingClientRect()
        const outside = r.width <= 0 || r.left < 0 || r.right > innerWidth || r.top < 0 || r.bottom > innerHeight
        const savedShot = await capture(${JSON.stringify(shot)})
        await save(first)
        const saved = config.ai.providers[0].models[0].requestTimeoutSeconds
        window.__abelePhoneLifecycle?.mark('model timeout open settings')
        const reopened = await open()
        const displayed = reopened.input.value
        await edit(reopened.input, '')
        await save(reopened)
        result = {initial, saved, displayed, cleared: config.ai.providers[0].models[0].requestTimeoutSeconds === undefined,
          global: config.ai.requestTimeoutSeconds, outside, shot: savedShot, invalidShot}
      } finally {
        const doc = app.setting.activeTab?.containerEl.ownerDocument
        ;(${modalDismiss})(doc?.querySelector('.modal:has(.abele-model-edit)'))?.click()
        ;(${modalDismiss})(doc?.querySelector('.modal:has(.abele-ai-provider__delete)'))?.click()
        app.setting.close()
        config.editSettings(() => { config.ai = originalAi })
        await config.saveSettings()
      }
      return JSON.stringify(result)
    })()`,
      90_000
    )
    const result = JSON.parse(raw)
    expect(result).toMatchObject({
      initial: '',
      saved: 180,
      displayed: '180',
      cleared: true,
      global: 120,
      outside: false,
    })
    expect(result.shot).toBeTruthy()
    expect(result.shot).not.toMatch(/^no picture:/)
    expect(result.invalidShot).toBeTruthy()
    expect(result.invalidShot).not.toMatch(/^no picture:/)
    console.info(JSON.stringify(result))
  }, 120_000)
})
