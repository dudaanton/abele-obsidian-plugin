import { modalDismiss } from './helpers/modalDismiss'
import { expect, it } from 'vitest'
import { evalLong, hasTestApi, isObsidianRunning } from './helpers/obsidianCli'
import { targets } from './helpers/target'

targets('phone')

// Use the drawer's own coordinates. A native bar isn't in elementFromPoint,
// so also measure the buttons against the space reserved by the host.
const script = `(async () => {
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
  const until = async (label, read) => {
    for (let n = 0; n < 100; n++) {
      const result = read()
      if (result) return result
      await wait(80)
    }
    throw Error('Timed out waiting for ' + label)
  }
  const api = window.__abeleTest
  const chats = api.ChatService.getInstance()
  chats.ensureInitialized()
  const prior = chats.activeTabId.value
  const priorLeaves = app.workspace.getLeavesOfType('abele-ai-sidebar-view')
  const collapsed = app.workspace.rightSplit.collapsed
  const tab = chats.createTab()
  if (!tab || tab === prior) throw Error('No temporary tab')
  const session = chats.getSession(tab)
  const send = session.sendMessage
  const sent = []
  session.sendMessage = async text => { sent.push(text) }
  let menu, dialog, settings = false
  try {
    await chats.revealSidebar({focus:false})
    const leaf = await until('chat drawer', () => app.workspace.getLeavesOfType('abele-ai-sidebar-view')
      .find(l => l.view.containerEl.closest('.workspace-drawer') && l.view.containerEl.offsetWidth))
    const panel = leaf.view.containerEl
    const doc = panel.ownerDocument, win = doc.defaultView
    const composer = await until('composer', () => api.composer(panel))
    const css = name => parseFloat(win.getComputedStyle(doc.body).getPropertyValue(name)) || 0
    const keyboard = () => css('--keyboard-height')
    const native = doc.body.matches('.is-sidebar-web-view.has-native-chrome')
    const visible = () => panel.isConnected && panel.offsetWidth && !leaf.getRoot().collapsed
    const point = (el, pending = false) => {
      if (!el) throw Error('Missing chat control')
      const box = el.getBoundingClientRect()
      const x = Math.round(box.left + box.width / 2), y = Math.round(box.top + box.height / 2)
      // An empty composer disables Send through pointer-events, so its row takes the hit there.
      const target = win.getComputedStyle(el).pointerEvents === 'none' ? el.parentElement : el
      const hit = doc.elementFromPoint(x,y)
      if (!box.width || !box.height || !target.contains(hit)) {
        if (pending) return null
        throw Error('Covered chat control ' + el.className + ': ' + JSON.stringify({
          x,y,keyboard:keyboard(),hit:hit?.tagName,hitClass:hit?.getAttribute('class')
        }))
      }
      return {x,y,bottom:box.bottom}
    }
    const tap = async el => {
      const {x,y} = point(el)
      const right = leaf.getRoot() === app.workspace.rightSplit
      await window.__e2eHost.tap(x + (right ? window.innerWidth - win.innerWidth : 0), y)
    }
    const sendButton = () => panel.querySelector('.abele-chat-input__send')
    const check = () => {
      const bar = !native ? 0 : doc.body.matches('.is-android')
        ? (panel.closest('.has-native-bottom-bar') ? 72 + css('--safe-area-inset-bottom') : 0)
        : css('--native-toolbar-clearance') || 76
      const limit = win.innerHeight - Math.max(bar, keyboard())
      const controls = [panel.querySelector('.abele-chat-input__toolbar-left button'),
        panel.querySelector('.abele-chat-input__scope'), panel.querySelector('.abele-agent-selector'), sendButton()]
      for (const control of controls) if (point(control).bottom > limit+1) throw Error('Below usable edge: ' + control.className)
      const gap = limit - point(sendButton()).bottom
      if (native && keyboard() && gap > 40) throw Error('Extra keyboard gap: ' + gap)
      return gap
    }
    composer.keyTarget.blur()
    await until('closed keyboard', () => !keyboard())
    await wait(600)
    const down = check()
    await tap(composer.keyTarget)
    await until('keyboard', () => keyboard() > 0 && composer.hasFocus())
    composer.set('Sample message')
    await wait(600)
    const up = check()
    if (chats.activeSession.value !== session || chats.activeTabId.value !== tab) throw Error('Chat changed')
    await tap(sendButton())
    await until('send', () => sent.length)
    composer.keyTarget.blur()
    await until('keyboard dismissal', () => !keyboard())
    await wait(500)
    check()
    await tap(panel.querySelector('.abele-ai-chat__overflow button'))
    menu = await until('sidebar menu', () => {
      const entries = app.nativeChrome?.menus?.menus
      const entry = entries && [...entries.values()].find(item => item.doc === doc && item.menu.nativeHandle)
      return entry?.menu || (!native && doc.querySelector('.menu'))
    })
    await wait(400)
    if (!visible()) throw Error('Chat closed under menu')
    await window.__e2eHost.surfaces.hideMenus()
    menu = null
    const access = await until('access control after menu', () => {
      const control = panel.querySelector('.abele-chat-input__scope')
      return visible() && control && point(control, true) && control
    })
    await tap(access)
    dialog = await until('access dialog', () => [doc, window.activeDocument, document]
      .map(d => d?.querySelector('.abele-chat-setup')?.closest('.modal')).find(Boolean))
    const dismiss = await until('visible access dismiss control', () => (${modalDismiss})(dialog))
    dismiss.click()
    await until('return to chat', () => !dialog.isConnected && visible())
    dialog = null
    settings = true
    app.setting.open()
    app.setting.openTabById('abele')
    const root = await until('settings', () => app.setting.activeTab?.containerEl.querySelector('.abele-settings'))
    root.querySelector('.abele-tabs__tab').click()
    await until('settings page', () => root.querySelector('.abele-settings__docs')?.offsetWidth)
    const back = root.querySelector('.abele-settings__back') || root.closest('.mod-settings').querySelector('.modal-setting-back-button')
    back.click()
    await until('settings list', () => root.querySelector('.abele-settings__nav')?.offsetWidth)
    return JSON.stringify({down,up,native,sent})
  } finally {
    if (settings) app.setting.close()
    ;(${modalDismiss})(dialog)?.click()
    if (menu) await window.__e2eHost.surfaces.hideMenus().catch(console.warn)
    session.sendMessage = send
    await chats.closeTab(tab)
    if (prior) chats.switchTab(prior)
    for (const leaf of app.workspace.getLeavesOfType('abele-ai-sidebar-view'))
      if (!priorLeaves.includes(leaf)) leaf.detach()
    if (collapsed) app.workspace.rightSplit.collapse()
  }
})()`

it.skipIf(!isObsidianRunning() || !hasTestApi())(
  'keeps chat actions available in the phone drawer',
  async () => {
    const report = JSON.parse(await evalLong(script, 100000))
    expect(report.sent).toEqual(['Sample message'])
    expect(report.down).toBeGreaterThanOrEqual(-1)
    expect(report.up).toBeGreaterThanOrEqual(-1)
  },
  120000
)
