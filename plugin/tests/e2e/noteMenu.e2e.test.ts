import { createFixtureTab } from './helpers/phoneFixtureWorkspace'
/** Ordered note actions in the live workspace and in the mobile quick-menu sheet. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { evalLong, evalRaw, hasTestApi, isObsidianRunning, reloadApp } from './helpers/obsidianCli'
import { shotDir } from './helpers/shots'

const TITLES = [
  'Add to agent context',
  'Chat about this',
  'Attach to a chat',
  'Attach a chat to note',
  'Copy wikilink',
]
const shots = shotDir('note-menu')
const script = `(async () => {
  const T = window.__abeleTest
  const svc = T.ChatService.getInstance()
  const storage = T.ChatStorage.getInstance()
  const cfg = T.AbeleConfig.getInstance().ai
  const enabled = cfg.enabled
  const layout = app.workspace.getLayout()
  const activeTab = svc.activeTabId.value
  const wait = ms => new Promise(r => setTimeout(r, ms))
  const until = async (fn, stage) => {
    for (let i = 0; i < 80; i++) { if (fn()) return; await wait(100) }
    throw new Error('Timed out waiting for the note menu probe: ' + stage)
  }
  const report = { menus: [] }
  const folder = 'sample-menu-fixture'
  const notePath = folder + '/sample-note.md'
  const chatPath = folder + '/sample-chat.abchat'
  let leaf
  let mainChat
  let created = false
  let temporaryTab = null
  const escape = () => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, bubbles: true }))
  const menuTitles = () => [...document.querySelectorAll('.menu .menu-item-title')].map(e => e.textContent.trim())
  const inputText = () => T.noteFieldView(document.querySelector('.abele-chat-input__editor'))?.state.doc.toString() || document.querySelector('textarea.abele-chat-input__textarea')?.value || ''
  const capture = () => {
    const items = []
    return { items, addSeparator() { return this }, addItem(build) {
      const item = new Proxy({}, { get: (_, key) => value => { if (key === 'setTitle') items.push(value); return item } })
      build(item)
      return this
    } }
  }
  try {
    mainChat = (${createFixtureTab})(app.workspace)
    await mainChat.setViewState({ type: 'abele-ai-sidebar-view', active: true })
    if (app.vault.getAbstractFileByPath(folder)) throw new Error('Fixture folder already exists')
    cfg.enabled = true
    await app.vault.createFolder(folder)
    created = true
    const note = await app.vault.create(notePath, 'A fabricated sample paragraph.\\n')
    const meta = { v: 2, k: 'meta', type: 'abele-chat', created: '2026-01-01', title: 'Sample menu chat' }
    const msg = { k: 'msg', id: 'sample-message', role: 'user', content: 'A sample conversation', timestamp: 1 }
    const chat = await app.vault.create(chatPath, JSON.stringify(meta) + '\\n' + JSON.stringify(msg) + '\\n')
    await storage.refreshHistory()
    // The fixture lives outside the configured chat folder; register it like a saved chat.
    storage.addHistoryEntry({ path: chatPath, title: 'Sample menu chat', created: '2026-01-01' })
    try { leaf = (${createFixtureTab})(app.workspace) } catch { leaf = app.workspace.createLeafInParent(app.workspace.rootSplit, 0) }
    await leaf.openFile(note)
    await leaf.setViewState({ type: 'markdown', state: { file: notePath, mode: 'source', source: false } })
    app.workspace.setActiveLeaf(leaf, { focus: true })
    app.workspace.leftSplit.collapse()
    app.workspace.rightSplit.collapse()
    await wait(500)
    for (const source of ['file-explorer-context-menu', 'tab-header', 'more-options']) {
      const menu = capture()
      app.workspace.trigger('file-menu', menu, note, source, leaf)
      report.menus.push(menu.items.filter(t => ${JSON.stringify(TITLES)}.includes(t)))
    }
    const editorMenu = capture()
    app.workspace.trigger('editor-menu', editorMenu, leaf.view.editor, leaf.view)
    report.menus.push(editorMenu.items.filter(t => ${JSON.stringify(TITLES)}.includes(t)))

    if (!svc.canCreateTab) throw new Error('The probe needs one free chat tab')
    temporaryTab = svc.createTab()
    await svc.openChatFile(chat)
    await svc.revealSidebar()
    const session = svc.getSessionByFile(chatPath)
    svc.pendingInput.value = { text: 'Existing draft', tabId: session.id }
    await until(() => inputText().includes('Existing draft'), 'initial draft')
    app.workspace.rightSplit.collapse()
    await app.workspace.revealLeaf(leaf)
    app.workspace.setActiveLeaf(leaf, { focus: true })
    await until(() => app.workspace.leftSplit.collapsed && app.workspace.rightSplit.collapsed &&
      app.workspace.getMostRecentLeaf(app.workspace.rootSplit) === leaf, 'note context after drawer dismissal')
    app.commands.executeCommandById('abele:open-quick-menu')
    await until(() => menuTitles().includes('Attach to a chat'), 'quick menu')
    report.quick = menuTitles().filter(t => ${JSON.stringify(TITLES)}.includes(t))
    await wait(300)
    const remote = require('@electron/remote')
    const image = await remote.getCurrentWindow().webContents.capturePage()
    require('fs').writeFileSync(${JSON.stringify(shots)} + (app.isMobile ? '/mobile.png' : '/desktop.png'), image.toPNG())
    const item = [...document.querySelectorAll('.menu-item')].find(e => e.querySelector('.menu-item-title')?.textContent.trim() === 'Attach to a chat')
    item.click()
    // No chat is picked: the link goes into the chat in front, which the probe made the sample one.
    // The link is the one Obsidian writes for the note: its shortest unique form, which depends
    // on what else the vault holds, so it is checked by where it leads rather than its spelling.
    const linktext = app.metadataCache.fileToLinktext(note, '')
    report.link = '[[' + linktext + ']]'
    report.linkTarget = app.metadataCache.getFirstLinkpathDest(linktext, '')?.path ?? ''
    await until(() => inputText().includes(report.link), 'inserted note link')
    report.draft = inputText()
    report.picker = !!document.querySelector('.prompt')
    report.chat = svc.activeSession.value?.currentChatFile.value?.path ?? ''
    await wait(400)
    const result = await remote.getCurrentWindow().webContents.capturePage()
    require('fs').writeFileSync(${JSON.stringify(shots)} + (app.isMobile ? '/mobile-result.png' : '/desktop-result.png'), result.toPNG())
    report.scope = session.scopeResolver.isInScope(notePath)
    report.attached = session.touched.value.map(n => n.path)
    // On mobile the most-recent leaf can be the drawer just revealed. The guarantee is
    // the originating main tab remaining selected, not which pane received the last focus.
    report.activeNote = leaf.view.file?.path
    report.noteInFront = leaf.getRoot() === app.workspace.rootSplit && leaf.parent?.children[leaf.parent.currentTab] === leaf
    leaf.view.editor.setValue('First sample line.\\nSelected sample passage.\\nLast sample line.')
    leaf.view.editor.setSelection({ line: 1, ch: 0 }, { line: 2, ch: 0 })
    await app.workspace.revealLeaf(leaf)
    app.workspace.setActiveLeaf(leaf, { focus: true })
    const selectedLink = app.fileManager.generateMarkdownLink(note, '', '#L2')
    app.commands.executeCommandById('abele:attach-note-to-chat')
    await until(() => inputText().includes(selectedLink), 'inserted selection link')
    report.selectionLink = selectedLink
    report.selectionDraft = inputText()
  } catch (e) {
    report.error = String(e?.message || e)
    report.inputAtError = inputText()
    report.promptAtError = document.querySelector('.prompt')?.textContent
    report.pendingAtError = svc.pendingInput.value
    report.chatAtError = svc.activeSession.value?.currentChatFile.value?.path
    report.menuAtError = menuTitles()
    report.activeAtError = app.workspace.activeLeaf?.view?.getViewType()
    report.drawersAtError = { left: app.workspace.leftSplit.collapsed, right: app.workspace.rightSplit.collapsed }
    report.noteAtError = { root: leaf?.getRoot() === app.workspace.rootSplit, file: leaf?.view?.file?.path }
  }
  finally {
    escape()
    if (temporaryTab && svc.tabOrder.value.includes(temporaryTab)) await svc.closeTab(temporaryTab)
    if (activeTab && svc.tabOrder.value.includes(activeTab)) svc.switchTab(activeTab)
    if (leaf) leaf.detach()
    mainChat?.detach()
    const fixture = app.vault.getAbstractFileByPath(folder)
    if (created && fixture) await app.vault.delete(fixture, true)
    cfg.enabled = enabled
    await storage.refreshHistory()
    await app.workspace.changeLayout(layout)
  }
  return JSON.stringify(report)
})()`

interface Report {
  error?: string
  menus: string[][]
  quick: string[]
  draft: string
  picker: boolean
  chat: string
  link: string
  linkTarget: string
  scope: boolean
  attached: string[]
  activeNote: string
  noteInFront: boolean
  selectionLink: string
  selectionDraft: string
}
const available = isObsidianRunning() && hasTestApi()

describe.skipIf(!available)('note actions in the app', () => {
  let originalSize: [number, number]
  let originalMobile = false
  const reports: Report[] = []
  beforeAll(async () => {
    originalSize = JSON.parse(
      evalRaw(`JSON.stringify(require('@electron/remote').getCurrentWindow().getContentSize())`)
    )
    originalMobile = evalRaw('app.isMobile') === 'true'
    for (const mobile of [false, true]) {
      await reloadApp('app.emulateMobile(' + mobile + ')')
      evalRaw(
        `require('@electron/remote').getCurrentWindow().setContentSize(${mobile ? '390, 844' : '1100, 800'})`
      )
      await reloadApp('window.location.reload()')
      const report = JSON.parse(await evalLong(script, 90_000)) as Report
      console.info(JSON.stringify({ mobile, ...report }, null, 2))
      reports.push(report)
    }
  }, 300_000)
  afterAll(async () => {
    if (originalSize)
      evalRaw(
        `require('@electron/remote').getCurrentWindow().setContentSize(${originalSize.join(',')})`
      )
    await reloadApp('app.emulateMobile(' + originalMobile + ')')
  }, 120_000)

  it('reaches desktop and phone layouts without an error', () => {
    expect(reports).toHaveLength(2)
    expect(reports.map((r) => r.error ?? '')).toEqual(['', ''])
  })
  it('keeps file, editor, tab-header and quick menus in the same order', () => {
    for (const report of reports) {
      expect(report.menus).toEqual([TITLES, TITLES, TITLES, TITLES])
      expect(report.quick).toEqual(TITLES)
    }
  })
  it('inserts into the chat in front beside its draft, with no picker, without attaching a card or moving the note', () => {
    for (const report of reports) {
      expect(report.picker).toBe(false)
      expect(report.chat).toBe('sample-menu-fixture/sample-chat.abchat')
      expect(report.draft).toContain('Existing draft')
      expect(report.link).toMatch(/^\[\[(sample-menu-fixture\/)?sample-note\]\]$/)
      expect(report.linkTarget).toBe('sample-menu-fixture/sample-note.md')
      expect(report.draft).toContain(report.link)
      expect(report.scope).toBe(true)
      expect(report.attached).toEqual([])
      expect(report.activeNote).toBe('sample-menu-fixture/sample-note.md')
      expect(report.noteInFront).toBe(true)
    }
  })
  it('attaches the selected lines and preserves the existing draft', () => {
    for (const report of reports) {
      expect(report.selectionLink).toContain('#L2')
      expect(report.selectionDraft).toContain(report.selectionLink)
      expect(report.selectionDraft).toContain('Existing draft')
    }
  })
})
