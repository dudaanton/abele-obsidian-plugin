import { expect, it } from 'vitest'
import { evalLong, hasTestApi, isObsidianRunning } from './helpers/obsidianCli'
import { createFixtureTab } from './helpers/phoneFixtureWorkspace'
import { visibleChatAnchor } from './helpers/visibleChatAnchor'
import { shotDir } from './helpers/shots'
import { onPhone, targets } from './helpers/target'

targets('desktop', 'phone')
const shots = shotDir('chat-scroll-down')

it.runIf(isObsidianRunning() && hasTestApi())(
  'returns to the live tail from earlier messages',
  async () => {
    const layouts = onPhone() ? ['phone'] : ['sidebar', 'wide-tab', 'node']
    for (const layout of onPhone() ? [...layouts, 'node'] : layouts) {
      const result = await evalLong(
        `(async () => {
      const layout = ${JSON.stringify(layout)}
      const shotRoot = ${JSON.stringify(shots)}
      const api = window.__abeleTest
      const chats = api.ChatService.getInstance()
      const current = chats.activeTabId.value
      const workspace = app.workspace
      const originalLeaf = workspace.activeLeaf
      const sidebarWidth = !${onPhone()} && workspace.rightSplit.containerEl.getBoundingClientRect().width
      const collapsed = workspace.rightSplit.collapsed
      const dark = document.body.classList.contains('theme-dark')
      const light = document.body.classList.contains('theme-light')
      const path = 'sample-scroll-down-' + crypto.randomUUID() + '.abchat'
      let scrollState = () => ({ layout })
      const wait = predicate => new Promise((resolve, reject) => {
        const deadline = performance.now() + 15000
        const check = () => {
          const value = predicate()
          if (value) resolve(value)
          else if (performance.now() > deadline) {
            reject(Error('Chat did not settle: ' + predicate + ' ' + JSON.stringify(scrollState())))
          } else requestAnimationFrame(check)
        }
        check()
      })
      const frames = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      const setTheme = enabled => {
        document.body.classList.toggle('theme-dark', enabled)
        document.body.classList.toggle('theme-light', !enabled)
        workspace.trigger('css-change')
      }
      const capture = async (theme, button) => {
        await frames()
        if (!button()) throw Error('Jump missing in ' + theme + ' ' + JSON.stringify(scrollState()))
        const name = shotRoot + '/' + layout + '-' + theme + '.png'
        if (window.__e2eHost) {
          const path = await window.__e2eHost.shot(name)
          if (path.startsWith('no picture:')) throw Error(path)
        } else {
          const image = await require('@electron/remote').getCurrentWebContents().capturePage()
          if (image.isEmpty()) throw Error('Could not capture ' + layout)
          require('fs').writeFileSync(name, image.toPNG())
        }
      }
      let file, tab, leaf, session, presenter, previousProjection
      try {
        const messages = Array.from({ length: 240 }, (_, index) => {
          const tool = index % 4 === 2
          return {
            k: 'msg', id: 'sample-' + index, parentId: index ? 'sample-' + (index - 1) : undefined,
            role: tool ? 'tool-call' : index % 2 ? 'assistant' : 'user',
            content: tool ? '' : ('Sample garden message ' + index + '. ').repeat(8),
            ...(tool ? { toolName: 'read', toolParams: { path: 'Sample.md' },
              toolResult: 'Sample output.', toolStatus: 'approved' } : {}),
            timestamp: 1700000000000 + index * 1000
          }
        })
        if (layout === 'node') {
          await api.openNodeSessionFixture('empty')
          presenter = chats.getNodeSession(chats.activeTabId.value)
          previousProjection = presenter.projection.value
          presenter.projection.value = { ...previousProjection, messages: messages.filter(row => row.role !== 'tool-call').slice(-48) }
        } else {
          file = await app.vault.create(path, [
            { v: 2, k: 'meta', type: 'abele-chat', title: 'Sample jump to latest',
              created: '2023-11-14', activeLeafId: messages.at(-1).id }, ...messages
          ].map(JSON.stringify).join(String.fromCharCode(10)) + String.fromCharCode(10))
          tab = chats.createTab()
          await chats.openChatInTab(tab, file)
          session = chats.getSessionByFile(path)
          if (layout === 'wide-tab') {
            leaf = (${createFixtureTab.toString()})(workspace)
            await leaf.setViewState({ type: 'abele-ai-sidebar-view', active: true })
            await workspace.revealLeaf(leaf)
            workspace.rightSplit.collapse()
          } else {
            await chats.revealSidebar({ focus: false })
            if (layout === 'sidebar') workspace.rightSplit.setSize(340)
          }
        }
      const scope = leaf?.view.containerEl ??
        workspace.getLeavesOfType('abele-ai-sidebar-view').find(one => one.view.containerEl.isShown())?.view.containerEl ??
        document
        const selector = layout === 'node'
          ? '.abele-node-chat .abele-ai-chat__messages'
          : '.abele-ai-chat__messages'
        const box = await wait(() => [...scope.querySelectorAll(selector)].find(el =>
          el.clientHeight > 0 && el.scrollHeight > el.clientHeight * 4))
        const button = () => box.parentElement.querySelector('.abele-chat-scroll-down button')
        const gap = () => box.scrollHeight - box.scrollTop - box.clientHeight
        // The last fixture message is mounted exactly when the ordinary chat window includes its tail.
        const hasNewer = () => layout !== 'node' && !box.querySelector('[data-message-id="sample-239"]')
        const visibleAnchor = () => (${visibleChatAnchor.toString()})(box, layout !== 'node')
        let parked
        scrollState = () => {
          const anchor = visibleAnchor()
          return {
            layout, gap: gap(), clientHeight: box.clientHeight, scrollHeight: box.scrollHeight,
            scrollTop: box.scrollTop, hasNewer: hasNewer(), parked,
            firstVisible: anchor?.textContent?.slice(0, 60),
            firstVisibleOffset: anchor && anchor.getBoundingClientRect().top - box.getBoundingClientRect().top
          }
        }
        const add = n => {
          const text = ('Sample streamed garden line ' + n + '. ').repeat(9)
          if (session) {
            session.isStreaming.value = true
            session.streamingContent.value += String.fromCharCode(10, 10) + text
          } else {
            const projection = presenter.projection.value
            const messages = [...projection.messages]
            messages[messages.length - 1] = { ...messages.at(-1), content: messages.at(-1).content + String.fromCharCode(10, 10) + text }
            presenter.projection.value = { ...projection, messages }
          }
        }
        const readUp = async () => {
          parked = undefined
          box.scrollTop -= box.clientHeight * 3
          await frames()
          await wait(() => button() && (hasNewer() || gap() > box.clientHeight * 1.5))
          parked = scrollState()
        }
        await wait(() => gap() < 2)
        add(1)
        await wait(() => box.textContent.includes('Sample streamed garden line 1.') && gap() < 2)
        await readUp()
        const anchor = visibleAnchor() ?? box.querySelector('[data-node-message]')
        if (!anchor) throw Error('No reading anchor ' + JSON.stringify(scrollState()))
        const offset = () => anchor.getBoundingClientRect().top - box.getBoundingClientRect().top
        const before = offset()
        const tailMounted = box.textContent.includes('Sample streamed garden line 1.')
        add(2)
        if (tailMounted) await wait(() => box.textContent.includes('Sample streamed garden line 2.'))
        await frames()
        let drift = anchor.isConnected ? Math.abs(offset() - before) : Infinity
        setTheme(false)
        await capture('light', button)
        drift = Math.max(drift, anchor.isConnected ? Math.abs(offset() - before) : Infinity)
        setTheme(true)
        await capture('dark', button)
        drift = Math.max(drift, anchor.isConnected ? Math.abs(offset() - before) : Infinity)
        const afterCapture = scrollState()
        const control = await wait(button)
        const rect = control.getBoundingClientRect()
        const focused = document.activeElement
        if (window.__e2eHost) await window.__e2eHost.tap(rect.left + rect.width / 2, rect.top + rect.height / 2)
        else control.click()
        const lastLine = n => {
          const marker = 'Sample streamed garden line ' + n + '.'
          const paragraphs = [...box.querySelectorAll('.abele-markdown p, .abele-ai-chat__streaming-content p')]
          const last = paragraphs.findLast(el => el.textContent.includes(marker))
          const viewport = box.getBoundingClientRect()
          const end = last?.getBoundingClientRect().bottom
          return end > viewport.top && end <= viewport.bottom + 2
        }
        await wait(() => !button() && gap() < 2 && lastLine(2))
        const focusKept = document.activeElement === focused
        const beforeGrowth = box.scrollHeight
        add(3)
        await wait(() => box.scrollHeight > beforeGrowth && gap() < 2 && lastLine(3))
        await readUp()
        return JSON.stringify({ drift, focusKept, shownAgain: !!button(), width: rect.width, height: rect.height,
          afterCapture, finalScroll: scrollState() })
      } finally {
        if (session) {
          session.isStreaming.value = false
          session.streamingContent.value = ''
        }
        if (presenter && previousProjection) presenter.projection.value = previousProjection
        if (layout === 'node') await api.closeNodeSessionFixture()
        if (leaf) leaf.detach()
        if (tab && chats.tabOrder.value.includes(tab)) await chats.closeTab(tab)
        if (current) chats.activeTabId.value = current
        if (file && app.vault.getAbstractFileByPath(path) === file) await app.vault.delete(file)
        if (sidebarWidth) workspace.rightSplit.setSize(sidebarWidth)
        if (collapsed) workspace.rightSplit.collapse()
        else if (!${onPhone()}) workspace.rightSplit.expand()
        if (originalLeaf) workspace.setActiveLeaf(originalLeaf, { focus: false })
        document.body.classList.toggle('theme-dark', dark)
        document.body.classList.toggle('theme-light', light)
        workspace.trigger('css-change')
      }
    })()`,
        90_000
      )
      const report = JSON.parse(result)
      const diagnostic = JSON.stringify(report)
      expect(report.drift, diagnostic).toBeLessThan(2)
      expect(report.focusKept, diagnostic).toBe(true)
      expect(report.shownAgain, diagnostic).toBe(true)
      expect(Math.abs(report.width - report.height), diagnostic).toBeLessThan(1)
      if (onPhone()) {
        expect(report.width, diagnostic).toBeGreaterThanOrEqual(44)
        expect(report.height, diagnostic).toBeGreaterThanOrEqual(44)
      }
    }
  },
  330_000
)
