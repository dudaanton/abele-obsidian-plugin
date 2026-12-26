import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import legacy from '../fixtures/circuitExamples.json'
import textbook from '../fixtures/circuitTextbook.json'
import { evalAsync } from './helpers/githubLive'
import { createFixtureTab } from './helpers/phoneFixtureWorkspace'
import { hasTestApi, isObsidianRunning, phoneEntry, reloadApp } from './helpers/obsidianCli'
import { shotDir } from './helpers/shots'
import { onPhone, targets } from './helpers/target'

targets('desktop', 'phone')

const examples = { ...legacy, ...textbook }
const shots = shotDir('abele-circuit')
const runId = randomUUID().slice(0, 8)
const available = isObsidianRunning() && hasTestApi()

function capture(example: string, source: string, layout: string) {
  const language = ['a', 'c', 'e'].includes(example) ? 'pele' : 'mermaid'
  const markdown = '```' + language + '\n' + source + '\n```\n'
  const prefix = 'Sample-circuit-' + runId + '-' + example
  return evalAsync<string[]>(
    `(async () => {
    const markdown = ${JSON.stringify(markdown)}
    const prefix = ${JSON.stringify(prefix)}
    const directory = ${JSON.stringify(shots)}
    const layout = ${JSON.stringify(layout)}
    const api = window.__abeleTest
    const config = api.AbeleConfig.getInstance()
    const chats = api.ChatService.getInstance()
    const previousTab = chats.activeTabId.value
    const previousViewer = config.mermaidViewer
    const previousLight = document.body.classList.contains('theme-light')
    const previousDark = document.body.classList.contains('theme-dark')
    const files = [], pictures = []
    let leaf, tab
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
    const until = async find => {
      for (let attempt = 0; attempt < 160; attempt++) {
        const element = find()
        if (element?.getBoundingClientRect().width) return element
        await wait(100)
      }
      throw Error('Circuit drawing did not appear')
    }
    const take = async (container, name) => {
      const element = await until(() => container()?.querySelector('.abele-mermaid__canvas svg[role="img"]'))
        .catch(error => {
          const box = container(), split = app.workspace.rightSplit
          const rect = box?.getBoundingClientRect()
          throw Error(error.message + ' in ' + name + ': ' + JSON.stringify({
            found: !!box, width: rect?.width, left: rect?.left, collapsed: split?.collapsed,
            visible: document.visibilityState, messages: document.querySelectorAll('[data-message-id]').length,
            html: box?.outerHTML.slice(0, 700),
          }))
        })
      element.scrollIntoView({ block: 'center' })
      await wait(250)
      const path = directory + '/' + prefix + '-' + layout + '-' + name + '.png'
      if (window.__e2eHost) await window.__e2eHost.shot(path)
      else {
        const image = await require('@electron/remote').getCurrentWebContents().capturePage()
        require('fs').writeFileSync(path, image.toPNG())
      }
      pictures.push(path)
    }
    try {
      config.mermaidViewer = true
      const note = await app.vault.create(prefix + '.md', 'Sample circuit schematic.\\n\\n' + markdown)
      files.push(note)
      leaf = (${createFixtureTab.toString()})(app.workspace)
      await leaf.openFile(note)
      const view = mode => leaf.setViewState({ type: 'markdown', state: { file: note.path, mode, source: false }, active: true })
      await view('preview')
      for (const theme of ['light', 'dark']) {
        document.body.classList.toggle('theme-light', theme === 'light')
        document.body.classList.toggle('theme-dark', theme === 'dark')
        await leaf.view.previewMode.rerender(true)
        await take(() => leaf.view.containerEl, 'reading-' + theme)
      }

      await view('source')
      leaf.view.editor.setCursor({ line: 0, ch: 0 })
      await take(() => leaf.view.containerEl.querySelector('.cm-content'), 'editor')

      const meta = { v: 2, k: 'meta', type: 'abele-chat', title: 'Sample circuit chat',
        created: '2034-01-01', agentId: '', providerId: '', modelId: '', activeLeafId: 'sample-answer' }
      const rows = [
        meta,
        { k: 'msg', id: 'sample-question', role: 'user', content: 'Show a sample schematic.', timestamp: 1 },
        { k: 'msg', id: 'sample-answer', parentId: 'sample-question', role: 'assistant', content: markdown, timestamp: 2 },
      ]
      const chat = await app.vault.create(prefix + '.abchat', rows.map(row => JSON.stringify(row)).join('\\n') + '\\n')
      files.push(chat)
      tab = chats.createTab()
      const session = chats.getSession(tab)
      await session.load(chat)
      session.save = async () => {}
      await chats.revealSidebar({ focus: false })
      // The phone's drawer can be a document of its own.
      const answer = () => app.workspace.getLeavesOfType('abele-ai-sidebar-view')
        .map(item => item.view.containerEl.querySelector('[data-message-id="sample-answer"]'))
        .find(Boolean)
      await take(answer, 'chat')
      return pictures
    } finally {
      if (tab) await chats.deleteChat(tab)
      if (previousTab) chats.switchTab(previousTab)
      leaf?.detach()
      for (const file of files.reverse()) {
        if (app.vault.getAbstractFileByPath(file.path)) await app.vault.delete(file)
      }
      config.mermaidViewer = previousViewer
      document.body.classList.toggle('theme-light', previousLight)
      document.body.classList.toggle('theme-dark', previousDark)
    }
  })()`,
    120_000
  )
}

describe.skipIf(!available)('circuit diagrams in the note and chat', () => {
  it.skipIf(onPhone())(
    'captures legacy and Norton textbook desktop schematics',
    async () => {
      for (const [name, source] of Object.entries(examples)) {
        expect(await capture(name, source, 'desktop')).toHaveLength(4)
      }
    },
    1_200_000
  )

  it('captures legacy and Norton textbook phone schematics', async () => {
    try {
      if (!onPhone()) await reloadApp(phoneEntry(390, 844))
      for (const [name, source] of Object.entries(examples)) {
        expect(await capture(name, source, 'phone-layout')).toHaveLength(4)
      }
    } finally {
      if (!onPhone()) await reloadApp('app.emulateMobile(false)')
    }
  }, 1_200_000)
})
