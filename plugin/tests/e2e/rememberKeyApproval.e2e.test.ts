import { modalMotion } from './helpers/modalMotion'
import { browserCompletion, dialogEvidence, waitForBrowser } from './helpers/browserReadiness'
import { modalDismiss } from './helpers/modalDismiss'
import { describe, expect, it } from 'vitest'
import {
  evalRaw,
  reloadApp,
  evalLong,
  hasTestApi,
  isObsidianRunning,
  restoreDesktopWindow,
} from './helpers/obsidianCli'
import { shotDir } from './helpers/shots'
import { onPhone, targets } from './helpers/target'

targets('desktop', 'phone')
const available = isObsidianRunning() && hasTestApi()
const shots = shotDir('abele-key-approval')

describe.skipIf(!available)('remembered saved-key recipients', () => {
  it.each(onPhone() ? ['phone'] : ['desktop', 'mobile'])(
    '%s does not repeat the key question',
    async (screen) => {
      try {
        if (screen === 'mobile') {
          await reloadApp('app.emulateMobile(true)')
          evalRaw(`require('@electron/remote').getCurrentWindow().setContentSize(390, 844)`)
        }
        const raw = await evalLong(
          `(async () => {
        const api = window.__abeleTest
        const config = api.AbeleConfig.getInstance()
        const store = api.secrets(), keyId = 'sample-approval-key'
        if (store.get(keyId)) throw Error('Sample protected fixture slot already exists')
        let ownedKey = false
        const previous = config.ai
        const save = config.saveSettings
        const storageKey = 'abele-key-destinations-v1'
        const local = app.loadLocalStorage(storageKey)
        let persisted
        config.ai = { ...previous, secrets: [{ name: 'sample', keyId: 'sample-approval-key' }] }
        config.saveSettings = async () => { persisted = JSON.parse(JSON.stringify(config.ai)) }
        const request = {
          url: 'https://api.sample.example/first',
          headers: { Authorization: '\${abele_key:sample}' },
        }
        const approve = api.networkSecurity.approveScriptKeyRequest
        const until = ${waitForBrowser}, evidence = ${dialogEvidence}, settle = ${browserCompletion}
        ${modalMotion}
        const dismiss = ${modalDismiss}
        const pages = window.__e2eHost?.surfaces ?? document
        const existing = new Set(pages.querySelectorAll('.modal.abele-modal'))
        const active = () => [...pages.querySelectorAll('.modal.abele-modal')].find(modal => !existing.has(modal) && modal.querySelector('.abele-key-request__facts'))
        const controller = new AbortController()
        let pending
        const begin = input => {
          let result
          pending = approve(input, controller.signal).then(
            () => result = { error: null },
            error => result = { error }
          )
          return () => result
        }
        const questionOrOutcome = (outcome, label) => until(() => active() || outcome(), label, evidence)
        const cancel = modal => {
          const close = dismiss(modal)
          if (!close) throw Error('Saved-key question has no close control: ' + evidence())
          close.click()
        }
        try {
          // Recipient consent validates the current protected value, not just its key identifier.
          store.set(keyId, 'fake-sample-recipient-value'); ownedKey = true; await store.flush()
          const first = begin(request)
          const modal = await questionOrOutcome(first, 'Initial key question did not open')
          if (modal === first()) throw first().error ?? Error('Initial key question did not open: ' + evidence())
          await modalReady(modal)
          const buttons = [...modal.querySelectorAll('button')]
          const viewport = modal.ownerDocument.defaultView
          const outside = buttons.filter(button => {
            const r = button.getBoundingClientRect()
            return r.width <= 0 || r.left < 0 || r.right > viewport.innerWidth || r.top < 0 || r.bottom > viewport.innerHeight
          }).map(button => button.textContent)
          const text = modal.textContent
          const shot = ${JSON.stringify(shots + '/' + screen + '.png')}
          let saved
          if (window.__e2eHost) saved = await window.__e2eHost.shot(shot)
          else {
            const image = await require('@electron/remote').getCurrentWindow().webContents.capturePage()
            require('fs').writeFileSync(shot, image.toPNG()); saved = shot
          }
          buttons.find(button => button.textContent === 'Allow address and send').click()
          const firstResult = await settle(pending, 'Initial approval did not settle', evidence)
          if (firstResult.error) throw firstResult.error
          await until(() => !modal.isConnected, 'Initial key question did not close', evidence)
          const allowed = persisted?.secrets[0].allowedOrigins
          // Re-read the saved settings rather than relying on the dialog's config object.
          config.ai = persisted
          const next = begin({ ...request, url: 'https://API.SAMPLE.EXAMPLE:443/next?q=2' })
          await questionOrOutcome(next, 'Remembered key request did not settle')
          const repeatedModal = active()
          const repeated = !!repeatedModal
          const repeatedText = repeatedModal?.textContent.slice(0, 160) ?? ''
          if (repeatedModal) cancel(repeatedModal)
          const nextError = (await settle(pending, 'Remembered key request did not settle', evidence)).error?.message ?? ''
          if (repeatedModal) await until(() => !repeatedModal.isConnected, 'Repeated key question did not close', evidence)
          const other = begin({ ...request, url: 'https://other.example/next' })
          await questionOrOutcome(other, 'Other recipient question did not open')
          const otherModal = active()
          const otherAsked = !!otherModal
          if (otherModal) cancel(otherModal)
          const otherRefused = !!(await settle(pending, 'Other recipient request did not settle', evidence)).error
          return { allowed, repeated, repeatedText, nextError, otherAsked, otherRefused, outside, text, shot: saved }
        } finally {
          controller.abort()
          try {
            if (pending) await settle(pending, 'Key request cleanup did not settle', evidence)
          } finally {
            config.ai = previous
            config.saveSettings = save
            app.saveLocalStorage(storageKey, local)
            if (ownedKey) { store.remove(keyId); await store.flush() }
          }
        }
      })()`,
          60_000
        )
        if (raw.startsWith('Error:')) throw Error(raw)
        const result = JSON.parse(raw)
        console.info('remembered recipient', JSON.stringify({ ...result, text: undefined }))
        expect(result.allowed).toEqual(['https://api.sample.example'])
        expect(result.repeated).toBe(false)
        expect(result.nextError).toBe('')
        expect(result.otherAsked).toBe(true)
        expect(result.otherRefused).toBe(true)
        expect(result.outside).toEqual([])
        expect(result.text).toContain('on this device, so it will not ask again here')
        expect(result.shot).not.toMatch(/^no picture:/)
        console.info(result.shot)
      } finally {
        if (screen === 'mobile') await restoreDesktopWindow()
      }
    },
    90_000
  )
})
