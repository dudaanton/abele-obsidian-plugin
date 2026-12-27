import { expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import { evalAsync } from './helpers/githubLive'
import { createFixtureTab } from './helpers/phoneFixtureWorkspace'
import { targets } from './helpers/target'

targets('phone')

interface Pasted {
  extension: string
  size: number
  original: number
  longest: number
  text: string
}

it('compresses pictures pasted into a note and a chat on the iPhone', () => {
  const root = 'Sample iPhone import ' + randomUUID()
  const result = evalAsync<{ off: Pasted; on: Pasted; chat: Pasted }>(`(async () => {
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
    const until = async (label, check) => {
      for (let attempt = 0; attempt < 200; attempt++) {
        const result = await check()
        if (result) return result
        await wait(50)
      }
      throw Error(label)
    }
    const { AbeleConfig, ChatService } = window.__abeleTest
    const config = AbeleConfig.getInstance()
    const previous = [config.compressPastedImages, config.pastedImageLargestSide, config.attachmentRules]
    const chats = ChatService.getInstance()
    const prior = chats.activeTabId.value
    const saved = []
    const root = ${JSON.stringify(root)}
    let noteLeaf, chatLeaf, tab
    try {
      await app.vault.createFolder(root)
      const note = await app.vault.create(root + '/sample.md', 'Before after')
      config.attachmentRules = [{ notesFolder: root, location: 'folder', attachmentsFolder: root + '/pictures', subfolder: '' }]
      config.pastedImageLargestSide = 2000
      const canvas = document.createElement('canvas')
      canvas.width = 2400
      canvas.height = 1400
      const context = canvas.getContext('2d')
      const gradient = context.createLinearGradient(0, 0, 2400, 1400)
      gradient.addColorStop(0, '#fff')
      gradient.addColorStop(1, '#a3c4d2')
      context.fillStyle = gradient
      context.fillRect(0, 0, 2400, 1400)
      for (let index = 0; index < 400; index++) {
        context.fillStyle = 'hsl(' + index * 7 + ' 60% 60%)'
        context.beginPath()
        context.arc(index * 397 % 2400, index * 211 % 1400, 60, 0, 7)
        context.fill()
      }
      const png = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'))
      const paste = async (target, name, text) => {
        const known = new Set(app.vault.getFiles().map(file => file.path))
        const data = new DataTransfer()
        data.items.add(new File([png], name, { type: 'image/png' }))
        target.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
        const file = await until('No picture was saved: ' + name, () => {
          const made = app.vault.getFiles().find(entry => !known.has(entry.path))
          return made && text().includes(made.name) && made
        })
        saved.push(file)
        const picture = new window.Image()
        picture.src = app.vault.getResourcePath(file)
        await picture.decode()
        return {
          extension: file.extension, size: file.stat.size, original: png.size, text: text(),
          longest: Math.max(picture.naturalWidth, picture.naturalHeight),
        }
      }
      noteLeaf = (${createFixtureTab})(app.workspace)
      await noteLeaf.openFile(note, { active: true, state: { mode: 'source' } })
      const view = await until('The editor did not open', () => noteLeaf.view?.editor && noteLeaf.view)
      const inNote = async enabled => {
        config.compressPastedImages = enabled
        view.editor.setValue('Before after')
        view.editor.setCursor({ line: 0, ch: 7 })
        return paste(view.contentEl.querySelector('.cm-content'), 'sample.png', () => view.editor.getValue())
      }
      const off = await inNote(false)
      const on = await inNote(true)
      tab = chats.createTab()
      chatLeaf = (${createFixtureTab})(app.workspace)
      await chatLeaf.setViewState({ type: 'abele-ai-sidebar-view', active: true })
      const host = await until('The composer did not open', () => chatLeaf.view.containerEl.querySelector('.abele-chat-input'))
      const field = await until('The composer has no field', () => host.querySelector('[contenteditable="true"], textarea'))
      const chat = await paste(field, 'sample-chat.png', () => field.value ?? field.textContent)
      return { off, on, chat }
    } finally {
      ;[config.compressPastedImages, config.pastedImageLargestSide, config.attachmentRules] = previous
      noteLeaf?.detach()
      chatLeaf?.detach()
      if (tab) await chats.closeTab(tab)
      if (prior) chats.activeTabId.value = prior
      for (const file of saved) await app.vault.delete(file)
      const folder = app.vault.getAbstractFileByPath(root)
      if (folder) await app.vault.delete(folder, true)
    }
  })()`)
  expect(result.off).toMatchObject({ extension: 'png', size: result.off.original, longest: 2400 })
  for (const picture of [result.on, result.chat]) {
    expect(
      picture.extension,
      JSON.stringify({
        size: picture.size,
        original: picture.original,
        longest: picture.longest,
      })
    ).toMatch(/^(webp|jpg)$/)
    expect(picture.size).toBeLessThan(picture.original * 0.9)
    expect(picture.longest).toBe(2000)
  }
  expect(result.on.text).toMatch(/^Before !.*after$/)
}, 180_000)
