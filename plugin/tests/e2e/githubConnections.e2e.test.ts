import { modalDismiss } from './helpers/modalDismiss'
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'
import { isObsidianRunning, hasTestApi } from './helpers/obsidianCli'
import { evalAsync, startFakeGithub, type FakeGithub, PRELUDE } from './helpers/githubLive'
import { targets, onPhone } from './helpers/target'
import { shotDir } from './helpers/shots'
import { evalLong } from './helpers/obsidianCli'
import { focusPhoneInput } from './helpers/phoneInput'

targets('desktop', 'phone')
const available = isObsidianRunning() && hasTestApi()
const shots = shotDir('abele-github-connections')

describe.skipIf(!available)(
  'GitHub connection editor against independent invented credentials',
  () => {
    let server: FakeGithub
    beforeAll(async () => {
      server = await startFakeGithub({ mode: 'accounts' })
    })
    afterAll(() => server?.stop())
    const closeDialogs = () =>
      evalAsync(`(async () => {
    ${PRELUDE}
    for (let i=0;i<8 && (window.__e2eHost?.surfaces ?? document).querySelector('.modal');i++) {
      await window.__e2eHost?.surfaces.hideMenus()
      const box = [...(window.__e2eHost?.surfaces ?? document).querySelectorAll('.modal-container')].at(-1)
      if (!box) break
      const close = (${modalDismiss})(box)
      if (close) close.click()
      else box.ownerDocument.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',code:'Escape',keyCode:27,bubbles:true}))
      await wait(150)
    }
    return !(window.__e2eHost?.surfaces ?? document).querySelector('.modal')
  })()`)
    beforeEach(() => {
      expect(closeDialogs()).toBe(true)
    })
    afterEach(() => {
      closeDialogs()
    })

    it.each(['footer', 'token'])(
      'saves a replacement token with the %s save control',
      (control) => {
        const result = evalAsync<{ saved: boolean; closed: boolean }>(`(async () => {
        ${PRELUDE}
        const api = window.__abeleTest, config = api.AbeleConfig.getInstance()
        const previous = config.github, persist = config.saveSettings
        const store = api.secrets(), get = store.get, set = store.set
        let credential = 'invented-connection-one'
        try {
          store.get = id => id === 'sample-replacement-slot' ? credential : get.call(store, id)
          store.set = (id, value) => {
            if (id !== 'sample-replacement-slot') throw Error('Unexpected credential slot')
            credential = value
          }
          config.saveSettings = async () => {}
          api.openDialog('github-connections')
          await until(() => (window.__e2eHost?.surfaces ?? document).querySelector('.abele-settings__github'))
          config.github = {...config.github, enabled:true, connections:[{
            id:'sample-replacement', name:'Sample connection', server:${JSON.stringify(server.origin)},
            keyId:'sample-replacement-slot', owners:[], isDefault:true
          }]}
          config.version.value++
          const row = await until(() => [...(window.__e2eHost?.surfaces ?? document).querySelectorAll('.abele-settings__github .setting-item')].find(el => el.querySelector('.setting-item-name')?.textContent.trim().endsWith('Sample connection')))
          const edit = row?.querySelector('[aria-label="Edit connection"]')
          if (!edit) throw Error('Edit control missing')
          edit.click()
          const modal = await until(() => [...(window.__e2eHost?.surfaces ?? document).querySelectorAll('.modal.abele-modal')].find(el => el.querySelector('.abele-modal__footer button.mod-cta') && el.querySelector('input[type="password"]')))
          if (!modal) throw Error('Existing connection editor missing')
          if (!modal.querySelector('.abele-secret-field__stored')) throw Error('Stored token was not rendered in the editor')
          const footerSave = modal.querySelector('.abele-modal__footer button.mod-cta')
          if (footerSave.textContent.trim() !== 'Save') throw Error('Editor footer Save button missing')
          const input = modal.querySelector('.abele-secret-field input[type="password"]')
          if (!input) throw Error('Token input missing')
          input.value = 'invented-connection-two'
          input.dispatchEvent(new Event('input', {bubbles:true}))
          const selector = ${JSON.stringify(control)} === 'footer' ? '.abele-modal__footer button.mod-cta' : '[aria-label="Use this token when saving the connection"]'
          const save = await until(() => modal.querySelector(selector))
          if (!save) throw Error('Save control missing')
          if (save.disabled) throw Error('Save control disabled')
          save.click()
          await until(() => !modal.isConnected)
          return {saved:credential === 'invented-connection-two', closed:!modal.isConnected}
        } finally {
          store.get = get; store.set = set
          config.saveSettings = persist; config.github = previous; config.version.value++
        }
      })()`)
        expect(result).toEqual({ saved: true, closed: true })
      }
    )

    it('keeps imported provider rows quiet and removable beside working GitHub controls', () => {
      const result = evalAsync<{
        unavailable: boolean
        actions: string[]
        githubEditable: boolean
        removed: boolean
        retained: boolean
        shots: string[]
      }>(`(async () => {
        ${PRELUDE}
        window.__abeleTest.openDialog('github-connections')
        const root = await until(() => (window.__e2eHost?.surfaces ?? document).querySelector('.abele-settings__github'))
        if (!root) throw Error('Connection settings did not open')
        const config = window.__abeleTest.AbeleConfig.getInstance()
        const github = {...config.github.connections[0], name:'Sample GitHub'}
        config.github.connections = [github, {...github, id:'sample-pending-provider', provider:'gitlab', name:'Sample pending service', server:'https://git.example.test/team', keyId:''}]
        config.version.value++
        const row = await until(() => [...root.querySelectorAll('.setting-item')].find(el => el.querySelector('.setting-item-name')?.textContent.trim() === 'Sample pending service'))
        if (!row) throw Error('Imported connection row did not render')
        const actions = [...row.querySelectorAll('[aria-label]')].filter(el => el.classList.contains('clickable-icon')).map(el => el.getAttribute('aria-label'))
        const unavailable = row.textContent.includes('GitLab, available in a later version')
        const githubRow = [...root.querySelectorAll('.setting-item')].find(el => el.querySelector('.setting-item-name')?.textContent.includes('Sample GitHub'))
        const githubEditable = !!githubRow.querySelector('[aria-label="Edit connection"]')
        const paths = []
        const shoot = async path => {
          if (window.__e2eHost) return window.__e2eHost.shot(path)
          const image = await Promise.race([require('@electron/remote').getCurrentWebContents().capturePage(), wait(8000).then(() => null)])
          if (!image) throw Error('Connection settings screenshot did not arrive')
          require('fs').writeFileSync(path,image.toPNG())
          return path
        }
        row.scrollIntoView({block:'center'}); await wait(200)
        paths.push(await shoot(${JSON.stringify(shots + '/unavailable-provider-desktop.png')}))
        if (!${JSON.stringify(onPhone())}) {
          const win = require('@electron/remote').getCurrentWindow()
          const size = win.getContentSize(), phone = document.body.classList.contains('is-phone')
          try {
            win.setContentSize(390,844); document.body.classList.add('is-phone')
            await wait(300); row.scrollIntoView({block:'center'}); await wait(200)
            paths.push(await shoot(${JSON.stringify(shots + '/unavailable-provider-phone.png')}))
          } finally {win.setContentSize(...size);document.body.classList.toggle('is-phone',phone)}
        }
        row.querySelector('[aria-label="Connection actions"]')?.click()
        const deleteAction = await until(() => (window.__e2eHost?.surfaces.menuItems() ?? [...(window.__e2eHost?.surfaces ?? document).querySelectorAll('.menu-item')]).find(el => el.textContent.trim() === 'Delete')); if (!deleteAction) throw Error('Delete menu action missing'); deleteAction.click()
        const confirmation = await until(() => [...(window.__e2eHost?.surfaces ?? document).querySelectorAll('.modal')].find(modal => modal.textContent.includes('Delete Sample pending service?')))
        if (!confirmation) throw Error('Connection deletion did not ask for confirmation')
        const remove = [...confirmation.querySelectorAll('button')].find(button => button.textContent.trim() === 'Delete')
        if (!remove) throw Error('Connection deletion has no confirm action')
        remove.click()
        const removed = !!(await until(() => !config.github.connections.some(c => c.id === 'sample-pending-provider')))
        return {unavailable,actions,githubEditable,removed,retained:config.github.connections.some(c => c.id === github.id),shots:paths}
      })()`)
      expect(result).toMatchObject({
        unavailable: true,
        actions: ['Connection actions'],
        githubEditable: true,
        removed: true,
        retained: true,
      })
      expect(result.shots.length).toBeGreaterThan(0)
    })

    it('checks two unsaved credentials against their own account and never renders or stores them', async () => {
      const result = evalAsync<{
        accounts: string[]
        exposed: boolean
        unchanged: boolean
      }>(`(async () => {
      ${PRELUDE}
      const config = window.__abeleTest.AbeleConfig.getInstance()
      const before = JSON.stringify(config.github)
      const accounts = []
      let exposed = false
      for (const [token, expected] of [['invented-connection-one','sample-account-one'], ['invented-connection-two','sample-account-two']]) {
        window.__abeleTest.openDialog('github-connection')
        const modal = await until(() => (window.__e2eHost?.surfaces ?? document).querySelector('input[placeholder="github_pat_..."]')?.closest('.modal.abele-modal'))
        const set = (placeholder, value) => {
          const field = [...modal.querySelectorAll('input')].find(i => i.placeholder === placeholder)
          field.value = value; field.dispatchEvent(new Event('input', {bubbles:true}))
        }
        set('github.com', ${JSON.stringify(server.origin)})
        set('github_pat_...', token)
        await wait(100)
        const check = [...modal.querySelectorAll('button')].find(b => b.textContent.trim() === 'Check access')
        check.click()
        const report = await until(() => modal.querySelector('.abele-github-access'))
        accounts.push(report?.textContent.includes(expected) ? expected : report?.textContent || 'no report')
        exposed ||= modal.textContent.includes(token)
        const cancel = [...modal.querySelectorAll('button')].find(b => b.textContent.trim() === 'Cancel')
        cancel.click()
        // The next credential has to go into a new form, not into this one on its way out.
        if (!await until(() => !modal.isConnected)) throw Error('The connection form did not close')
      }
      return {accounts, exposed, unchanged:JSON.stringify(config.github) === before}
    })()`)
      expect(result.accounts).toEqual(['sample-account-one', 'sample-account-two'])
      expect(result.exposed).toBe(false)
      expect(result.unchanged).toBe(true)
      expect((await server.drainRequests()).filter((r) => r.includes('/api/v3/user')).length).toBe(
        2
      )
    })

    it('keeps the long connection list and editor controls inside the phone screen', async () => {
      if (!onPhone()) return // 390x844 desktop emulation is covered by phoneLayout.
      // Native keyboard probes and captures can outlive a single driver reply.
      const result = JSON.parse(
        await evalLong(`(async () => {
      ${PRELUDE}
      const paths = []
      window.__abeleTest.openDialog('github-connections')
      let modal = await until(() => (window.__e2eHost?.surfaces ?? document).querySelector('.abele-settings__github .abele-section__heading')?.closest('.modal.abele-modal'))
      const heading = [...modal.querySelectorAll('.abele-section__heading')].find(e=>e.textContent==='Connections')
      heading.scrollIntoView({block:'start'})
      await wait(300)
      paths.push(await window.__e2eHost.shot(${JSON.stringify(shots + '/list.png')}))
      const edit = modal.querySelector('[aria-label="Edit connection"]')
      edit.scrollIntoView({block:'center'}); edit.click()
      modal = await until(() => (window.__e2eHost?.surfaces ?? document).querySelector('input[type=password][placeholder="github_pat_..."]')?.closest('.modal.abele-modal'))
      const token = modal.querySelector('input[type=password]')
      await (${focusPhoneInput.toString()})(token, (x,y) => window.__e2eHost.tap(x,y), wait)
      // A short value exercises secure native input without a long key-by-key driver run.
      await window.__e2eHost.type('xx')
      if (!await until(() => token.value === 'xx')) throw Error('Native token input did not arrive intact: expected length 2, received length ' + token.value.length)
      await wait(500)
      paths.push(await window.__e2eHost.shot(${JSON.stringify(shots + '/token-keyboard.png')}))
      const footer = modal.querySelector('.abele-modal__footer').getBoundingClientRect().bottom
      const overflow = modal.scrollWidth - modal.clientWidth
      const cancel = [...modal.querySelectorAll('button')].find(b=>b.textContent.trim()==='Cancel')
      cancel.click(); await wait(200)
      document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',code:'Escape',keyCode:27,bubbles:true}))
      return {overflow, footer, viewport:modal.ownerDocument.defaultView.innerHeight, shots:paths}
    })()`)
      )
      console.info('connection phone pictures', result.shots)
      expect(result.overflow).toBeLessThanOrEqual(1)
      expect(result.footer).toBeLessThanOrEqual(result.viewport)
      expect(result.shots.every((path) => path.endsWith('.png'))).toBe(true)
    })
  }
)
