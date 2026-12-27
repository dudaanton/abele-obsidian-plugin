/**
 * The messages a chat holds back above the page it mounts, reached in the running app.
 *
 * A chat mounts the end of a conversation and reveals the rest a page at a time. Revealing used
 * to wait for a scroll near the top and nothing else, and a page of an agent's work, folded into
 * a few runs, can be shorter than the box: nothing to scroll, so nothing was ever revealed, and
 * the marker saying how many were held back could not be pressed. Here every way back is driven
 * to the start of the conversation: scrolling to the top again and again, pressing the marker,
 * and a page too short to scroll, in a chat opened the way history opens one and with a branch
 * that must stay hidden.
 */
import { describe, expect, it } from 'vitest'
import { evalLong, hasTestApi, isObsidianRunning } from './helpers/obsidianCli'
import { onPhone, targets } from './helpers/target'
import { shotDir } from './helpers/shots'
import { withEmulatedPhone } from './helpers/emulatedPhone'

targets('desktop', 'phone')
const available = isObsidianRunning() && hasTestApi()
const SHOTS = shotDir('abele-phone')

interface EarlierReport {
  error?: string
  markerButton: boolean
  markerFocusable: boolean
  scrollSteps: number
  scrollMaxDrift: number
  scrollReachedStart: boolean
  hiddenBranch: boolean
  clickGrew: boolean
  clickDrift: number
  openTookCursor: boolean
  clickBoxChange: number
  clickLog: string[]
  clickSteps: number
  clickReachedStart: boolean
  shortFits: boolean
  shortReachedStart: boolean
  shortMarkerGone: boolean
  shortTailPresent: boolean
}

const script = (layout: string) => `(async () => {
  const wait = ms => new Promise(r => setTimeout(r, ms))
  const chats = window.__abeleTest.ChatService.getInstance()
  const box = () => [...(window.__e2eHost?.surfaces ?? document).querySelectorAll('.abele-ai-chat__messages')].find(el => el.getClientRects().length)
  const marker = () => box()?.querySelector('.abele-ai-chat__older button')
  const item = id => box()?.querySelector('[data-message-id="' + id + '"]')
  const mounted = () => box()?.querySelectorAll('[data-message-id]').length ?? 0
  const firstId = () => box()?.querySelector('[data-message-id]')?.getAttribute('data-message-id')
  const offset = el => el.getBoundingClientRect().top - box().getBoundingClientRect().top
  const until = async (fn, ms = 6000) => { for (const end = Date.now() + ms; Date.now() < end; await wait(30)) { try { if (fn()) return true } catch {} } return false }
  // The first message in view, the one the reader is looking at.
  const firstInView = () => [...box().querySelectorAll('.abele-chat-msg[data-message-id]')].find(el => el.getBoundingClientRect().bottom > box().getBoundingClientRect().top + 1)
  // Settled: the list holding still for a few polls in a row.
  const settle = async (ms = 3000) => {
    let last = null, count = 0
    for (const end = Date.now() + ms; Date.now() < end; await wait(60)) {
      const key = box() ? box().scrollTop + ':' + box().scrollHeight + ':' + box().clientHeight + ':' + mounted() : ''
      count = key === last ? count + 1 : 0
      last = key
      if (count >= 4) return
    }
  }
  const capture = async name => {
    await wait(300)
    const path = ${JSON.stringify(SHOTS + '/')} + 'earlier-' + ${JSON.stringify(layout.replace(/ /g, '-'))} + '-' + name + '.png'
    if (window.__e2eHost) return window.__e2eHost.shot(path)
    const image = await require('@electron/remote').getCurrentWebContents().capturePage()
    require('fs').writeFileSync(path, image.toPNG())
  }
  // The current leaf is explicit: the branch must not become the conversation on screen.
  const meta = (title, activeLeafId) => ({ v: 2, k: 'meta', type: 'abele-chat', title, created: '2023-11-14', activeLeafId })
  const long = () => {
    const records = []
    for (let i = 0; i < 150; i++) {
      records.push({ k: 'msg', id: 'q' + i, parentId: i ? 'a' + (i - 1) : undefined, role: 'user', content: 'Sample question ' + i, timestamp: 1700000000000 + i * 3600000 })
      records.push({ k: 'msg', id: 'a' + i, parentId: 'q' + i, role: 'assistant', content: 'A sample answer about a garden, number ' + i + '.\\n\\n' + 'The beds beside the path need room for the herbs. '.repeat(4), timestamp: 1700000001000 + i * 3600000 })
    }
    // Another answer to the first question: a branch the conversation on screen is not on.
    records.push({ k: 'msg', id: 'other', parentId: 'q0', role: 'assistant', content: 'Hidden alternate answer', timestamp: 1700000002000 })
    return records
  }
  const short = () => {
    // Repeated reads keep the folded run compact, including its deduplicated file link.
    const records = [{ k: 'msg', id: 's0', role: 'user', content: 'Sort the sample notes', timestamp: 1700000000000 }]
    for (let i = 1; i <= 120; i++)
      records.push({ k: 'msg', id: 's' + i, parentId: 's' + (i - 1), role: 'tool-call', content: '', toolName: 'read', toolParams: { path: 'Samples/sample.md' }, toolResult: 'Sample note ' + i, toolStatus: 'approved', timestamp: 1700000000000 + i * 1000 })
    records.push({ k: 'msg', id: 's121', parentId: 's120', role: 'assistant', content: 'The sample notes are sorted.', timestamp: 1700000200000 })
    return records
  }
  const fixtures = [
    { path: 'sample-earlier-scroll.abchat', title: 'Sample earlier scroll', leaf: 'a149', records: long() },
    { path: 'sample-earlier-click.abchat', title: 'Sample earlier click', leaf: 'a149', records: long() },
    { path: 'sample-earlier-short.abchat', title: 'Sample earlier short', leaf: 's121', records: short() },
  ]
  const tabs = [...chats.tabOrder.value]
  const active = chats.activeTabId.value
  const files = []
  const report = {}
  // Opened the way the history list opens a chat: into a tab of its own.
  // In the chat's own field: on a phone, the keyboard is up.
  const composerFocused = () => !!(box()?.ownerDocument ?? document).activeElement?.closest('.abele-chat-input')
  const openAsHistory = async fixture => {
    const file = files.find(f => f.path === fixture.path)
    if (!chats.canCreateTab) throw Error('no room for a scratch chat tab')
    const tab = chats.createTab()
    await chats.openChatInTab(tab, file)
    await chats.revealSidebar({ focus: false })
  }
  try {
    for (const fixture of fixtures) {
      if (app.vault.getAbstractFileByPath(fixture.path)) throw Error('Sample path is occupied: ' + fixture.path)
      files.push(await app.vault.create(fixture.path, [meta(fixture.title, fixture.leaf), ...fixture.records].map(JSON.stringify).join('\\n') + '\\n'))
    }

    // Opened from history into a closed panel, which mounts the chat afresh: a conversation to
    // read leaves the field alone, so a phone's keyboard does not come up over it.
    (box()?.ownerDocument ?? document).activeElement?.blur()
    app.workspace.detachLeavesOfType('abele-ai-sidebar-view')
    await wait(300)
    await openAsHistory(fixtures[0])
    if (!(await until(() => item('a149')))) throw Error('The long sample chat did not open')
    // The panel tries for a second to put the cursor in; a moment past that.
    await wait(1500)
    report.openTookCursor = composerFocused()
    await settle()
    report.markerButton = marker()?.tagName === 'BUTTON'
    await capture('opened')
    let steps = 0, maxDrift = 0
    while (marker() && steps < 20) {
      steps++
      const before = firstId()
      box().scrollTop = 0
      const anchor = firstInView()
      const at = offset(anchor)
      if (!(await until(() => firstId() !== before, 3000))) throw Error('Scrolling to the top revealed nothing at step ' + steps)
      await settle()
      if (anchor.isConnected) maxDrift = Math.max(maxDrift, Math.abs(offset(anchor) - at))
      if (steps === 1) await capture('scrolled-once')
    }
    report.scrollSteps = steps
    report.scrollMaxDrift = maxDrift
    report.scrollReachedStart = !!item('q0') && !marker()
    report.hiddenBranch = !item('other')
    box().scrollTop = 0
    await capture('start')

    // Pressing the marker, which is a button a key can reach.
    await openAsHistory(fixtures[1])
    if (!(await until(() => item('a149')))) throw Error('The click sample chat did not open')
    await settle()
    const button = marker()
    button.focus({ preventScroll: true })
    report.markerFocusable = (box()?.ownerDocument ?? document).activeElement === button
    button.blur()
    // The chat opens with the cursor in its field, and on a phone that brings the keyboard up.
    // Taking the focus away above sends it down again, and the box grows by its height while the
    // reader at the end stays at the end: not the reveal moving anything. Settled before measuring.
    await until(() => !box().ownerDocument.body.classList.contains('keyboard-animating'), 2000)
    await wait(400)
    await settle()
    let clicks = 0, clickDrift = 0, boxChange = 0
    report.clickLog = []
    while (marker() && clicks < 20) {
      clicks++
      const before = firstId()
      const anchor = firstInView()
      const at = offset(anchor)
      const height = box().clientHeight
      const focused = (box()?.ownerDocument ?? document).activeElement?.className || (box()?.ownerDocument ?? document).activeElement?.tagName
      marker().click()
      if (!(await until(() => firstId() !== before, 3000))) break
      await settle()
      boxChange = Math.max(boxChange, Math.abs(box().clientHeight - height))
      report.clickLog.push(clicks + ': ' + anchor.dataset.messageId + ' at ' + Math.round(at) + ' -> ' + Math.round(offset(anchor)) + ', box ' + height + ' -> ' + box().clientHeight + ', focus ' + focused)
      if (anchor.isConnected) clickDrift = Math.max(clickDrift, Math.abs(offset(anchor) - at))
      if (clicks === 1) report.clickGrew = true
    }
    report.clickGrew = !!report.clickGrew
    report.clickSteps = clicks
    report.clickDrift = clickDrift
    report.clickBoxChange = boxChange
    report.clickReachedStart = !!item('q0') && !marker()

    // A page too short to scroll: the earlier pages come by themselves.
    await openAsHistory(fixtures[2])
    // Observe the fixture while automatic paging settles, then require both ends of
    // this physically short conversation to remain mounted.
    const shortIsOpen = () => chats.activeSession.value?.currentChatFile.value?.path === fixtures[2].path && box()?.querySelector('[data-message-id^="s"]')
    if (!(await until(shortIsOpen))) throw Error('The short sample chat did not open')
    await settle()
    // Establish the unscrollable precondition before checking automatic paging.
    report.shortFits = box().clientHeight > 0 && box().scrollHeight <= box().clientHeight + 1
    if (!report.shortFits) throw Error('Short fixture is scrollable: ' + box().scrollHeight + ' > ' + box().clientHeight)
    report.shortMarkerGone = await until(() => !marker(), 6000)
    await settle()
    report.shortReachedStart = !!item('s0')
    report.shortTailPresent = !!item('s121')
    await capture('short')
  } catch (e) { report.error = String(e?.message || e) }
  finally {
    for (const id of [...chats.tabOrder.value]) if (!tabs.includes(id)) await chats.closeTab(id)
    if (active) chats.activeTabId.value = active
    chats.saveTabs()
    for (const file of files) {
      const left = app.vault.getAbstractFileByPath(file.path)
      if (left) await app.vault.delete(left)
    }
  }
  return JSON.stringify(report)
})()`

describe.skipIf(!available)('earlier messages of a chat', () => {
  it.each(onPhone() ? ['phone'] : ['desktop', 'emulated phone'])(
    'returns to the real end after traversing a bounded long chat on %s',
    async (layout) => {
      const run = async () =>
        JSON.parse(
          await evalLong(
            `(async () => {
        const wait = ms => new Promise(r => setTimeout(r, ms))
        const chats = window.__abeleTest.ChatService.getInstance()
        const path = 'sample-bidirectional-scroll-' + crypto.randomUUID() + '.abchat'
        const tabs = [...chats.tabOrder.value], active = chats.activeTabId.value
        let file, session
        try {
          if (app.vault.getAbstractFileByPath(path)) throw Error('Sample path occupied')
          const records = [{ v: 2, k: 'meta', type: 'abele-chat', title: 'Sample bounded scroll', created: '2023-11-14', activeLeafId: 'm1799' }]
          for (let i = 0; i < 1800; i++) records.push({ k: 'msg', id: 'm' + i, parentId: i ? 'm' + (i - 1) : undefined, role: i % 3 === 1 ? 'tool-call' : i % 2 ? 'assistant' : 'user', content: 'Sample garden message ' + i + '. ' + 'Leave space along the path. '.repeat(8), ...(i % 3 === 1 ? { toolName: 'read', toolParams: { path: 'Samples/sample.md' }, toolResult: 'Sample result', toolStatus: 'approved' } : {}), timestamp: 1700000000000 + i * 1000 })
          file = await app.vault.create(path, records.map(JSON.stringify).join('\\n') + '\\n')
          window.__abelePhoneLifecycle?.mark('chat history open fixture')
          if (!chats.canCreateTab) throw Error('No scratch tab available')
          await chats.openChatInTab(chats.createTab(), file)
          session = chats.getSessionByFile(path)
          await chats.revealSidebar({ focus: false })
          const box = () => [...(window.__e2eHost?.surfaces ?? document).querySelectorAll('.abele-ai-chat__messages')].find(el => el.getClientRects().length)
          const item = id => box()?.querySelector('[data-message-id="' + id + '"]')
          for (let n = 0; n < 100 && !item('m1799'); n++) await wait(50)
          if (!item('m1799')) throw Error('Chat did not open at its end')
          await wait(1800)
          session.isStreaming.value = true
          window.__abelePhoneLifecycle?.mark('chat history stream at tail')
          for (let n = 0; n < 30; n++) {
            session.streamingContent.value = ('Sample streamed paragraph ' + n + '. ').repeat(20 + n)
            session.updateChatMessage(m => m.id === 'm1798', m => ({ ...m, toolResult: 'Sample updated output. '.repeat(10 + n) }))
            for (const details of box().querySelectorAll('details')) details.open = n % 2 === 0
            await wait(120)
            const gap = box().scrollHeight - box().scrollTop - box().clientHeight
            if (gap > 60) throw Error('Following left the bottom during tool layout: ' + gap)
          }
          session.streamingContent.value = ''
          session.isStreaming.value = false
          window.__abelePhoneLifecycle?.mark('chat history scroll away')
          await wait(1800)
          for (let n = 0; n < 25; n++) {
            const el = box()
            el.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: -100 }))
            el.scrollTop = 0
            el.dispatchEvent(new Event('scroll'))
            await wait(120)
          }
          if (item('m1799')) throw Error('Did not leave the tail window')
          window.__abelePhoneLifecycle?.mark('chat history return to tail')
          for (let n = 0; n < 300 && !item('m1799'); n++) {
            const el = box()
            el.scrollTop = el.scrollHeight
            el.dispatchEvent(new Event('scroll'))
            el.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: 100 }))
            await wait(100)
          }
          if (!item('m1799')) throw Error('Last message was not mounted again')
          box().scrollTop = box().scrollHeight
          box().dispatchEvent(new Event('scroll'))
          await wait(1800)
          const last = item('m1799').getBoundingClientRect()
          const viewport = box().getBoundingClientRect()
          return JSON.stringify({ reachedEnd: last.bottom > viewport.top && last.top < viewport.bottom && box().scrollHeight - box().scrollTop - box().clientHeight < 2 })
        } finally {
          if (session) { session.streamingContent.value = ''; session.isStreaming.value = false }
          for (const id of [...chats.tabOrder.value]) if (!tabs.includes(id)) await chats.closeTab(id)
          if (active) chats.activeTabId.value = active
          chats.saveTabs()
          if (file && app.vault.getAbstractFileByPath(path)) await app.vault.delete(file)
        }
      })()`,
            90_000
          )
        ) as { reachedEnd: boolean }
      const result = layout === 'emulated phone' ? await withEmulatedPhone(run) : await run()
      expect(result.reachedEnd).toBe(true)
    },
    180_000
  )

  it.each(onPhone() ? ['phone'] : ['desktop', 'emulated phone'])(
    'are reached by scrolling, by the marker and by themselves on a short page, on %s',
    async (layout) => {
      const run = async () => JSON.parse(await evalLong(script(layout), 120_000)) as EarlierReport
      const result = layout === 'emulated phone' ? await withEmulatedPhone(run) : await run()
      console.warn(`Earlier messages on ${layout}: ${JSON.stringify(result)}`)
      expect(result.error).toBeUndefined()
      // A computer gets the cursor in the field on opening; a phone would get the keyboard.
      if (layout === 'phone') expect(result.openTookCursor).toBe(false)
      expect(result.markerButton).toBe(true)
      // 300 messages, 30 mounted: nine more pages to the start.
      expect(result.scrollSteps).toBe(9)
      expect(result.scrollMaxDrift).toBeLessThan(2)
      expect(result.scrollReachedStart).toBe(true)
      expect(result.hiddenBranch).toBe(true)
      expect(result.markerFocusable).toBe(true)
      expect(result.clickGrew).toBe(true)
      // A box that changed height under a press would move the reader for another reason.
      expect(result.clickBoxChange, result.clickLog.join('\n')).toBe(0)
      expect(result.clickDrift).toBeLessThan(2)
      expect(result.clickReachedStart).toBe(true)
      expect(result.shortFits).toBe(true)
      expect(result.shortMarkerGone).toBe(true)
      expect(result.shortReachedStart).toBe(true)
      expect(result.shortTailPresent).toBe(true)
    },
    240_000
  )
})
