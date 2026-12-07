import { afterAll, expect, it } from 'vitest'
import { boundedCapture } from './helpers/boundedCapture'
import {
  evalJson,
  evalLong,
  evalRaw,
  hasTestApi,
  isObsidianRunning,
  reloadApp,
  waitForLiveWindow,
} from './helpers/obsidianCli'
import { shotDir } from './helpers/shots'
import { targets } from './helpers/target'

targets('desktop')
const available = isObsidianRunning() && hasTestApi()
const shots = shotDir('abele-auto-retry')

afterAll(async () => {
  if (available && evalJson<boolean>('!!app.isMobile')) await reloadApp('app.emulateMobile(false)')
})

it.skipIf(!available).each([
  { name: 'desktop', width: 1280, height: 900, mobile: false },
  { name: 'phone', width: 390, height: 844, mobile: true },
])('shows auto retry settings and chat notices on $name', async (size) => {
  if (size.mobile) await reloadApp('app.emulateMobile(true)')
  evalRaw(
    `require('@electron/remote').getCurrentWindow().setContentSize(${size.width}, ${size.height})`
  )
  await evalLong(
    `(() => { window.__abeleAutoRetryProbe = (async function* () {
    const api = window.__abeleTest
    const config = api.AbeleConfig.getInstance()
    const chats = api.ChatService.getInstance()
    const previous = JSON.parse(JSON.stringify(config.ai))
    const oldTab = chats.activeTabId.value
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
    const until = async fn => {
      const end = Date.now() + 8000
      while (Date.now() < end) { const value = fn(); if (value) return value; await wait(50) }
      throw Error('Auto retry state did not render')
    }
    const report = { shots: [], labels: [], invalid: false }
    let tab = null
    const remote = require('@electron/remote')
    const capture = async (name, win) => {
      await wait(250)
      console.log('Auto retry capture', JSON.stringify({
        name, windowId: win.id, title: win.getTitle(),
        visible: win.isVisible(), minimized: win.isMinimized(),
        current: win.id === remote.getCurrentWindow().id,
      }))
      // Give a busy compositor time to finish; retrying leaves the first capture pending.
      const image = await (${boundedCapture.toString()})(() => win.webContents.capturePage(), 30_000)
      const path = ${JSON.stringify(shots + '/' + size.name + '-')} + name + '.png'
      require('fs').writeFileSync(path, image.toPNG())
      report.shots.push(name)
    }
    try {
      config.editSettings(() => { config.ai.enabled = true; config.ai.autoRetry = { attempts: 0, firstDelayMs: 2000, increaseWait: true, patterns: '' } })
      app.setting.open()
      app.setting.openTabById('abele')
      if (app.setting.activeTab?.id === 'abele') app.setting.activeTab.display()
      await until(() => app.setting.activeTab?.id === 'abele' && app.setting.activeTab.containerEl.querySelector('.abele-settings__nav .abele-tabs__tab'))
      const doc = app.setting.activeTab.containerEl.ownerDocument
      const settingsWindow = await (${waitForLiveWindow.toString()})(
        () => remote.BrowserWindow.getAllWindows(), app.vault.getName(), 5000, wait,
        () => doc === document ? remote.getCurrentWindow() : undefined
      )
      settingsWindow.setContentSize(${size.mobile ? 390 : 900}, ${size.mobile ? 844 : 800})
      const press = async (selector, label) => {
        const el = await until(() => [...doc.querySelectorAll(selector)].find(node => node.textContent.trim() === label))
        el.click()
        await wait(250)
      }
      await press('.abele-settings__nav .abele-tabs__tab', 'AI Agent')
      await press('.abele-ai-settings__tabs .abele-tabs__tab', 'General')
      const section = () => doc.querySelector('[data-testid="settings-auto-retry"]')
      await until(section)
      const row = label => [...section().querySelectorAll('.setting-item')].find(item => item.querySelector('.setting-item-name')?.textContent.trim() === label)
      const enter = (field, value) => {
        field.value = value
        field.dispatchEvent(new Event('input', { bubbles: true }))
      }
      report.labels.push(section().textContent)
      if (!section().textContent.includes('Try again automatically')) throw Error('Retry section missing from General')
      row('Try again automatically').scrollIntoView({ block: 'center' })
      await capture('settings-off', settingsWindow)
      yield 'settings-off'

      enter(row('Try again automatically').querySelector('input'), '3')
      await until(() => row('Error text patterns') && config.ai.autoRetry.attempts === 3)
      row('Error text patterns').scrollIntoView({ block: 'center' })
      await capture('settings-defaults', settingsWindow)
      yield 'settings-defaults'
      const pattern = row('Error text patterns').querySelector('textarea')
      if (!pattern) throw Error('Pattern field missing')
      enter(pattern, '(unclosed\\nquota|busy')
      await until(() => section().textContent.includes('Line 1') && config.ai.autoRetry.patterns === 'quota|busy')
      report.invalid = section().textContent.includes('Line 1')
      await capture('settings-invalid', settingsWindow)
      yield 'settings-invalid'
      row('No limit').querySelector('[role="checkbox"]').click()
      await until(() => config.ai.autoRetry.attempts === -1 && row('No limit').querySelector('[role="checkbox"]').getAttribute('aria-checked') === 'true')
      enter(row('First wait').querySelector('input'), '0')
      row('Increase the wait each time').querySelector('[role="checkbox"]').click()
      enter(row('Error text patterns').querySelector('textarea'), 'quota|busy')
      await until(() => config.ai.autoRetry.firstDelayMs === 0 && config.ai.autoRetry.increaseWait === false && config.ai.autoRetry.patterns === 'quota|busy')
      await capture('settings-unlimited', settingsWindow)
      yield 'settings-unlimited'
      app.setting.close()

      tab = chats.createTab()
      const session = chats.getSession(tab)
      session.save = async () => {}
      chats.switchTab(tab)
      await chats.revealSidebar({ focus: false })
      const pane = () => [...document.querySelectorAll('.abele-ai-chat')].find(el => el.getBoundingClientRect().width)
      session.allChatMessages = [{ id: 'sample-question', role: 'user', content: 'Sample question', timestamp: Date.UTC(2034, 0, 1) }]
      session.activeLeafId = 'sample-question'
      session.updateVisibleMessages()
      session.error.value = 'Sample provider quota reached'
      const notice = () => pane()?.querySelector('.abele-ai-chat__error-retry')
      const chatShot = async (name, state, expected) => {
        session.retrying.value = state
        await until(() => notice()?.textContent.includes(expected))
        await capture(name, remote.getCurrentWindow())
      }
      await chatShot('chat-counting', { attempt: 2, of: 3, secondsLeft: 3 }, '2 of 3')
      yield 'chat-counting'
      await chatShot('chat-unlimited', { attempt: 7, of: -1, secondsLeft: 3 }, 'attempt 7')
      yield 'chat-unlimited'
      await chatShot('chat-immediate', { attempt: 7, of: -1, secondsLeft: 0 }, 'attempt 7')
      yield 'chat-immediate'
      session.retrying.value = null
      await until(() => !notice())
      await capture('chat-exhausted', remote.getCurrentWindow())
      yield 'chat-exhausted'
      return report
    } finally {
      app.setting.close()
      if (tab) chats.dropTab(tab)
      if (oldTab) chats.switchTab(oldTab)
      config.editSettings(() => { config.ai = previous })
      await config.saveSettings()
    }
  })(); return 'ready' })()`,
    10_000
  )
  const expectedShots = [
    'settings-off',
    'settings-defaults',
    'settings-invalid',
    'settings-unlimited',
    'chat-counting',
    'chat-unlimited',
    'chat-immediate',
    'chat-exhausted',
  ]
  let report: { invalid: boolean; shots: string[] } | undefined
  try {
    for (const name of expectedShots) {
      try {
        const result = JSON.parse(
          await evalLong('window.__abeleAutoRetryProbe.next()', 45_000)
        ) as {
          value: string
          done: boolean
        }
        expect(result).toEqual({ value: name, done: false })
      } catch (error) {
        throw new Error(`Auto retry ${size.name} ${name}: ${String(error)}`)
      }
    }
    const result = JSON.parse(await evalLong('window.__abeleAutoRetryProbe.next()', 15_000)) as {
      value: { invalid: boolean; shots: string[] }
      done: boolean
    }
    expect(result.done).toBe(true)
    report = result.value
  } finally {
    // Closing a suspended generator runs its page-side finally block.
    await evalLong('window.__abeleAutoRetryProbe.return()', 15_000)
    evalRaw('delete window.__abeleAutoRetryProbe')
  }
  expect(report).toBeDefined()
  expect(report!.invalid).toBe(true)
  expect(report!.shots).toEqual(expectedShots)
})
