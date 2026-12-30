import { createFixtureTab } from './helpers/phoneFixtureWorkspace'
/**
 * A chat opened on a phone, with a tap, goes to the chat panel, and the note in front stays in
 * front.
 *
 * A phone shows one tab at a time and keeps the chat panel and the file list in drawers, so a tap
 * takes other roads than a desktop click: the drawer closes as the file opens, the chat panel
 * comes out of its drawer. Three notes are open in three tabs with the middle one in front, and
 * three taps are tried — a chat attached to a message, in the chat panel; a chat file in the file
 * list; a link to a chat in the note — each asked afterwards whether the same three tabs hold the
 * same notes, with the middle one still the tab in front.
 *
 * Under `emulateMobile` in a 390×844 window on the desktop the taps are clicks; on a real phone
 * (`E2E_TARGET=phone`) they are fingers, through the harness's host. The chat's own field has
 * the focus when the attached chat is tapped, as it does after typing: on an iPhone letting go
 * of that field on the lift cost the tap its click, and the chat did not open. Writes three notes and two
 * chats of its own and removes them.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import {
  enterPhone,
  evalLong,
  evalRaw,
  hasTestApi,
  isObsidianRunning,
  reloadApp,
} from './helpers/obsidianCli'
import { onPhone, targets } from './helpers/target'
import { phoneTapTarget } from './helpers/phoneTapTarget'

targets('desktop', 'phone')

const NOTES = ['Phone probe first', 'Phone probe note', 'Phone probe last']
const CHAT = 'Phone open probe chat'
const HOST = 'Phone message with an attachment'

interface Road {
  tabs: (string | null)[]
  inFront: string | null
  mostRecent: string | null
  tabsBefore: number
  tabsAfter: number
  inPanel: boolean
  chatLeaves: number
}

type Report = Partial<Record<'attached' | 'explorer' | 'link', Road | string>> & {
  error?: string
  mobile?: boolean
  hits?: Record<string, string>
}

const script = `(async () => {
  const T = window.__abeleTest
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const until = async (fn, ms = 5000) => {
    const deadline = Date.now() + ms
    while (Date.now() < deadline) {
      const v = fn()
      if (v) return v
      await wait(100)
    }
    return null
  }
  // A finger on a phone, a click under emulation. On a phone the request that carries the touch
  // now and then dies on the reversed port before it arrives; it is sent again only when the
  // chat has not opened, so a touch that did arrive is never made twice. What was under the
  // finger is kept for the report.
  const hits = {}
  const tapEvents = {}
  let stopTapTrace = () => {}
  const opened = () => !!svc.getSessionByFile(chatPath)
  const tap = async (name, resolve) => {
    let el
    const {x,y} = await (${phoneTapTarget.toString()})(()=>el=resolve(),wait)
    const doc = el.ownerDocument, win = doc.defaultView
    const under = doc.elementFromPoint(x, y)
    hits[name] = under === el || el.contains(under) ? 'on it' : 'covered by ' + (under ? under.className + (under.closest('.notice') ? ' "' + under.closest('.notice').textContent.trim().slice(0, 160) + '"' : '') : 'nothing')
    if (!window.__e2eHost) return el.click()
    const failures = []
    const events = tapEvents[name] = []
    const types = ['pointerdown', 'pointerup', 'pointercancel', 'touchstart', 'touchmove', 'touchend', 'touchcancel', 'mousedown', 'mouseup', 'click', 'focusin', 'focusout']
    const trace = (event) => {
      events.push({ type: event.type, at: event.timeStamp, target: event.target?.tagName,
        onChip: event.target === el || el.contains(event.target),
        prevented: event.defaultPrevented, active: doc.activeElement?.tagName,
        keyboard: win.getComputedStyle(doc.body).getPropertyValue('--keyboard-height') })
    }
    for (const type of types) doc.addEventListener(type, trace, true)
    stopTapTrace = () => {
      for (const type of types) doc.removeEventListener(type, trace, true)
    }
    for (let attempt = 0; attempt < 3; attempt++) {
      // The product handles touchend directly: receipt of a compatibility mouse
      // click is not required. The road below still requires the chat to open.
      try { await window.__e2eHost.tap(x, y); return } catch (e) {
        failures.push(String(e && e.message || e))
        if (!String(e && e.message).includes('connection was lost')) throw e
        await wait(1500)
        if (opened()) return
      }
    }
    throw new Error('Native tap exhausted: ' + name + '; ' + hits[name] + '; point=' + JSON.stringify({x,y}) + '; failures=' + JSON.stringify(failures))
  }
  const report = { mobile: !!app.isMobile }
  const created = []
  const createdDirs = []
  const svc = T.ChatService.getInstance()
  const storage = T.ChatStorage.getInstance()
  const tabs = []

  const cfg = T.AbeleConfig.getInstance().ai
  const base = cfg.chatFolder.replace(/\\/?\\{\\{.*$/, '').replace(/\\/$/, '')
  const notePaths = ${JSON.stringify(NOTES)}.map((n) => n + '.md')
  const chatPath = base + '/' + ${JSON.stringify(CHAT)} + '.abchat'
  const hostPath = base + '/' + ${JSON.stringify(HOST)} + '.abchat'

  const mainTabs = () => {
    const out = []
    app.workspace.iterateRootLeaves((l) => { out.push(l) })
    return out
  }
  const chatLeaves = () => {
    let n = 0
    app.workspace.iterateAllLeaves((l) => { if (l.view?.file?.path === chatPath) n++ })
    return n
  }
  const closeChats = async () => {
    for (const path of [chatPath, hostPath]) {
      const s = svc.getSessionByFile(path)
      if (s) await svc.closeTab(s.id)
    }
    await wait(200)
  }
  const closeDrawers = async () => {
    app.workspace.leftSplit.collapse()
    app.workspace.rightSplit.collapse()
    await wait(400)
  }
  const describeLeaf = (l) => (l ? (l.view?.file?.path ?? l.view?.getViewType() ?? null) : null)
  const openNotes = async (mode) => {
    const before = tabs.splice(0)
    for (const path of notePaths) {
      let leaf
      try { leaf = (${createFixtureTab})(app.workspace) } catch {
        leaf = app.workspace.createLeafInParent(app.workspace.rootSplit, 0)
      }
      await leaf.setViewState({ type: 'markdown', state: { file: path, mode }, active: true })
      tabs.push(leaf)
    }
    for (const l of before) l.detach()
    app.workspace.setActiveLeaf(tabs[1], { focus: true })
    await until(() => tabs.every((l, i) => l.view?.file?.path === notePaths[i]), 5000)
    await wait(400)
  }
  const middle = () => tabs[1]
  const road = async (name, mode, act) => {
    try {
      await closeChats()
      await closeDrawers()
      await openNotes(mode)
      const tabsBefore = mainTabs().length
      await act()
      if (!await until(() => !!svc.getSessionByFile(chatPath), 5000))
        throw new Error('Chat did not open after ' + name + '; hit=' + hits[name])
      await wait(1000)
      const attached = new Set(mainTabs())
      const group = middle().parent
      report[name] = {
        tabs: tabs.map((l) => (attached.has(l) ? (l.view?.file?.path ?? null) : null)),
        inFront: describeLeaf(group?.children?.[group.currentTab]),
        mostRecent: describeLeaf(app.workspace.getMostRecentLeaf(app.workspace.rootSplit)),
        tabsBefore,
        tabsAfter: attached.size,
        inPanel: !!svc.getSessionByFile(chatPath),
        chatLeaves: chatLeaves(),
      }
    } catch (e) {
      report[name] = String((e && e.message) || e)
    } finally {
      stopTapTrace()
    }
  }

  try {
    let dir = ''
    for (const part of base.split('/')) {
      dir = dir ? dir + '/' + part : part
      if (!app.vault.getAbstractFileByPath(dir)) {
        await app.vault.createFolder(dir)
        createdDirs.unshift(dir)
      }
    }
    for (const path of notePaths) {
      if (app.vault.getAbstractFileByPath(path)) await app.vault.delete(app.vault.getAbstractFileByPath(path))
      await app.vault.create(path, 'Open the chat: [[' + ${JSON.stringify(CHAT)} + '.abchat]]\\n')
      created.push(path)
    }
    const meta = (title) => JSON.stringify({ v: 2, k: 'meta', type: 'abele-chat', created: '2026-09-26', title,
      summary: 'A chat the phone probe wrote.' })
    const msg = { k: 'msg', id: 'a0', role: 'user', content: 'Hello', timestamp: 1790000000000 }
    for (const path of [chatPath, hostPath]) {
      const old = app.vault.getAbstractFileByPath(path)
      if (old) await app.vault.delete(old)
    }
    const chat = await app.vault.create(chatPath, meta(${JSON.stringify(CHAT)}) + '\\n' + JSON.stringify(msg) + '\\n')
    created.push(chatPath)
    const withChat = { ...msg, content: 'Look at this one', attachments: [chatPath] }
    const host = await app.vault.create(hostPath, meta(${JSON.stringify(HOST)}) + '\\n' + JSON.stringify(withChat) + '\\n')
    created.push(hostPath)
    await storage.refreshHistory()

    // A chat attached to a message, tapped in the chat panel's drawer.
    await road('attached', 'source', async () => {
      await svc.openChatFile(host)
      await svc.revealSidebar()
      const panel = app.workspace.getLeavesOfType('abele-ai-sidebar-view')[0]
      const chip = () => panel?.view.containerEl.querySelector('.abele-chat-msg__attachment-chip') ?? null
      if (!(await until(chip))) throw new Error('no attached chat in the message')
      // The chat's own field focused, as after typing in it.
      window.__abeleTest.composer(panel.view.containerEl)?.focus()
      await wait(600)
      await tap('attached', chip)
    })

    // A chat file tapped in the file list's drawer.
    await road('explorer', 'source', async () => {
      const explorer = app.workspace.getLeavesOfType('file-explorer')[0]
      if (!explorer) throw new Error('no file list')
      if (explorer.loadIfDeferred) await explorer.loadIfDeferred()
      // Open the Files drawer once, then let its own WebView lay out the list.
      // Reveal in this view expands ancestors and schedules a virtual-list scroll
      // on the next host frame. Reopening the drawer on each retry competes with it.
      await app.workspace.revealLeaf(explorer)
      app.workspace.leftSplit.expand()
      const rowOf = () => explorer.view.containerEl.querySelector('.nav-file-title[data-path="' + chatPath + '"]')
      const listOf = () => explorer.view.navFileContainerEl
      const laidOut = el => {
        const rect = el?.getBoundingClientRect()
        return el?.isConnected && rect?.width > 0 && rect.height > 0 ? el : null
      }
      const frame = async () => {
        const win = explorer.view.containerEl.ownerDocument.defaultView
        await Promise.race([new Promise(resolve => win.requestAnimationFrame(resolve)), wait(250)])
      }
      const describe = el => {
        if (!el) return null
        const rect = el.getBoundingClientRect()
        return { connected: el.isConnected, x: rect.left, y: rect.top, width: rect.width, height: rect.height }
      }
      const details = condition => {
        const view = explorer.view, row = rowOf(), list = listOf(), rect = row?.getBoundingClientRect()
        const hit = rect && rect.width > 0 && rect.height > 0
          ? row.ownerDocument.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
          : null
        return JSON.stringify({
          condition, file: !!app.vault.getAbstractFileByPath(chatPath),
          item: !!view.fileItems?.[chatPath], itemRect: describe(view.fileItems?.[chatPath]?.selfEl),
          leftCollapsed: app.workspace.leftSplit.collapsed, active: app.workspace.activeLeaf?.view?.getViewType(),
          drawer: describe(view.containerEl), row: describe(row), hit: hit?.tagName,
          hitClass: hit?.getAttribute('class'),
          scrollTop: list?.scrollTop, scrollHeight: list?.scrollHeight, clientHeight: list?.clientHeight,
          rows: view.containerEl.querySelectorAll('.nav-file-title').length,
        })
      }
      if (!(await until(() => !app.workspace.leftSplit.collapsed && laidOut(listOf()) && explorer.view.fileItems?.[chatPath])))
        throw new Error('Files drawer or item not ready: ' + details('drawer layout'))
      await frame()
      await frame()
      let row = null
      for (let i = 0; i < 3 && !row; i++) {
        await explorer.view.revealInFolder(chat)
        await frame()
        await frame()
        row = await until(() => laidOut(rowOf()), 2000)
      }
      if (!row) throw new Error('Files row did not render after reveal: ' + details('row layout after scroll'))
      try {
        await tap('explorer', rowOf)
      } catch (error) {
        throw new Error(String(error) + '; Files drawer: ' + details('stable row and native hit'))
      }
    })

    // A link to the chat, tapped in the note in reading mode.
    await road('link', 'preview', async () => {
      const link = () => middle().view.containerEl.querySelector('.markdown-preview-view a.internal-link')
      if (!(await until(link))) throw new Error('no link in the note')
      await tap('link', link)
    })
  } catch (e) {
    report.error = String((e && e.message) || e)
  } finally {
    await closeChats()
    await closeDrawers()
    for (const l of tabs) l.detach()
    for (const path of created) {
      const f = app.vault.getAbstractFileByPath(path)
      if (f) await app.vault.delete(f)
    }
    for (const d of createdDirs) {
      const f = app.vault.getAbstractFileByPath(d)
      if (f && f.children && !f.children.length) await app.vault.delete(f, true)
    }
    await storage.refreshHistory()
  }
  report.hits = hits
  report.tapEvents = tapEvents
  return JSON.stringify(report)
})()`

const available = isObsidianRunning() && hasTestApi()

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const windowSize = (): [number, number] =>
  JSON.parse(
    evalRaw(`JSON.stringify(require('@electron/remote').getCurrentWindow().getContentSize())`)
  ) as [number, number]

const setWindowSize = async (width: number, height: number): Promise<void> => {
  evalRaw(
    `(() => { require('@electron/remote').getCurrentWindow().setContentSize(${width}, ${height}); return 'ok' })()`,
    30_000
  )
  await pause(1500)
}

/** The same three tabs, the middle one still in front, and the chat in the panel only. */
const untouched = (road: Road | string | undefined) => {
  expect(typeof road, typeof road === 'string' ? road : JSON.stringify(road)).toBe('object')
  const r = road as Road
  expect(r.tabs).toEqual(NOTES.map((n) => `${n}.md`))
  expect(r.inFront).toBe(`${NOTES[1]}.md`)
  expect(r.mostRecent).toBe(`${NOTES[1]}.md`)
  expect(r.tabsAfter).toBe(r.tabsBefore)
  expect(r.inPanel).toBe(true)
  expect(r.chatLeaves).toBe(0)
}

describe.skipIf(!available)('opening a chat with a tap on a phone', () => {
  let report: Report = {}
  let size: [number, number] = [0, 0]

  beforeAll(async () => {
    if (!onPhone()) {
      size = windowSize()
      await enterPhone(390, 844)
    }
    report = JSON.parse(await evalLong(script, 120_000)) as Report
    console.info(`\n  ${JSON.stringify(report, null, 2)}\n`)
  }, 300_000)

  afterAll(async () => {
    if (onPhone()) return
    if (size[0]) await setWindowSize(size[0], size[1])
    await reloadApp('app.emulateMobile(false)')
  }, 180_000)

  it('runs to the end, in the phone layout', () => {
    expect(report.error ?? '').toBe('')
    expect(report.mobile).toBe(true)
  })

  it('a chat attached to a message: to the chat panel, the note left in front', () => {
    untouched(report.attached)
  })

  it('a chat file in the file list: to the chat panel, the note left in front', () => {
    untouched(report.explorer)
  })

  it('a link to a chat in the note: to the chat panel, the note left in front', () => {
    untouched(report.link)
  })
})
