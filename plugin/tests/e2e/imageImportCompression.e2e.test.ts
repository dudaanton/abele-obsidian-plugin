import { describe, expect, it } from 'vitest'
import { evalLong, hasTestApi, isObsidianRunning } from './helpers/obsidianCli'
import { withEmulatedPhone } from './helpers/emulatedPhone'
import { createFixtureTab, hasFixtureLeaf } from './helpers/phoneFixtureWorkspace'
import { targets } from './helpers/target'
import { shotDir } from './helpers/shots'

targets('desktop')
const available = isObsidianRunning() && hasTestApi()
const shots = shotDir('image-import-compression')

function probe(shot: string) {
  return `(async () => {
    const until = async (fn) => {
      for (let i = 0; i < 200; i++) {
        const value = fn()
        if (value) return value
        await new Promise(resolve => setTimeout(resolve, 50))
      }
      throw Error('Attachment fixture timed out')
    }
    const root = 'Sample Image Import ' + Date.now()
    const { AbeleConfig, ChatService } = window.__abeleTest
    const config = AbeleConfig.getInstance()
    const previous = [config.compressPastedImages, config.pastedImageLargestSide, config.attachmentRules]
    const chats = ChatService.getInstance()
    const prior = chats.activeTabId.value
    const previousLeaf = app.workspace.activeLeaf
    const tab = chats.createTab()
    let noteLeaf, chatLeaf
    const chatNames = new Set()
    const paste = (element, files) => {
      const transfer = new DataTransfer()
      for (const file of files) transfer.items.add(file)
      element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }))
    }
    try {
      await app.vault.createFolder(root)
      await app.vault.createFolder(root + '/notes')
      const note = await app.vault.create(root + '/notes/sample.md', 'Before after')
      config.attachmentRules = [{ notesFolder: root + '/notes', location: 'folder', attachmentsFolder: root + '/pictures', subfolder: '' }]
      config.pastedImageLargestSide = 2000
      const canvas = document.createElement('canvas')
      canvas.width = 2400
      canvas.height = 1400
      const context = canvas.getContext('2d')
      const gradient = context.createLinearGradient(0, 0, canvas.width, canvas.height)
      gradient.addColorStop(0, '#fff')
      gradient.addColorStop(1, '#a3c4d2')
      context.fillStyle = gradient
      context.fillRect(0, 0, canvas.width, canvas.height)
      context.fillStyle = '#222'
      context.font = '12px sans-serif'
      for (let y = 16; y < canvas.height; y += 16) {
        for (let x = 10; x < canvas.width; x += 220) context.fillText('Sample screenshot text ' + y, x, y)
      }
      const png = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'))
      noteLeaf = (${createFixtureTab})(app.workspace, 'split')
      await noteLeaf.openFile(note, { active: true })
      const view = await until(() => noteLeaf.view?.editor && noteLeaf.view)
      chatLeaf = (${createFixtureTab})(app.workspace, 'split')
      await chatLeaf.setViewState({ type: 'abele-ai-sidebar-view', active: true })
      const host = await until(() => chatLeaf.view.containerEl.querySelector('.abele-chat-input'))
      const results = []
      for (const enabled of [false, true]) {
        config.compressPastedImages = enabled
        const tag = 'sample-import-' + Date.now()
        const file = new File([png], tag + '.png', { type: 'image/png' })
        app.workspace.setActiveLeaf(noteLeaf, { focus: true })
        const known = new Set(app.vault.getFiles().map(f => f.path))
        view.editor.setValue('Before after')
        view.editor.setCursor({ line: 0, ch: 7 })
        paste(view.contentEl.querySelector('.cm-content'), enabled
          ? [file, new File([png], tag + '-second.png', { type: 'image/png' })] : [file])
        const noteFiles = await until(() => {
          const files = app.vault.getFiles().filter(f => f.path.startsWith(root + '/pictures/') && !known.has(f.path))
          return files.length === (enabled ? 2 : 1) && files.every(f => view.editor.getValue().includes(f.basename)) && files
        })
        const embedded = view.editor.getValue()
        let undone, longestSide
        if (enabled) {
          const picture = await createImageBitmap(new Blob([await app.vault.readBinary(noteFiles[0])]))
          try {
            longestSide = Math.max(picture.width, picture.height)
            const crop = document.createElement('canvas')
            crop.width = 450
            crop.height = 110
            crop.getContext('2d').drawImage(picture, 0, 0)
            const pixels = await new Promise(resolve => crop.toBlob(resolve, 'image/png'))
            require('fs').writeFileSync(${JSON.stringify(shot.replace(/\.png$/, '-text.png'))}, Buffer.from(await pixels.arrayBuffer()))
          } finally {
            picture.close()
          }
          view.editor.undo()
          undone = view.editor.getValue()
        }
        app.workspace.setActiveLeaf(chatLeaf, { focus: true })
        const chatTag = tag + '-chat'
        chatNames.add(chatTag)
        const composer = await until(() => host.querySelector('[contenteditable="true"], textarea'))
        paste(composer, [new File([png], chatTag + '.png', { type: 'image/png' })])
        const chatFile = await until(() => app.vault.getFiles().find(f => f.basename === chatTag))
        await until(() => host.querySelector('.abele-chat-input__attachments img'))
        results.push({ note: noteFiles.map(f => f.stat.size), chat: chatFile.stat.size, embedded, undone, longestSide })
      }
      config.version.value++
      app.setting.open()
      app.setting.openTabById('abele')
      const doc = app.setting.modalEl.ownerDocument
      const shown = await until(() => doc.querySelector('.abele-attachment-rules')
        || [...doc.querySelectorAll('.abele-settings__nav .abele-tabs__tab')].find(t => t.textContent.trim() === 'Other'))
      if (!shown.classList.contains('abele-attachment-rules')) shown.click()
      const dropdown = await until(() => [...doc.querySelectorAll('.abele-attachment-rules select')].find(el => el.value === '2000'))
      dropdown.scrollIntoView({ block: 'center' })
      await new Promise(resolve => setTimeout(resolve, 300))
      const remote = require('@electron/remote')
      const win = app.setting.popout?.win.electronWindow || remote.getCurrentWindow()
      const image = await win.webContents.capturePage()
      const fs = require('fs')
      fs.writeFileSync(${JSON.stringify(shot)}, image.toPNG())
      return { results, bytes: png.size }
    } finally {
      app.setting.close()
      ;[config.compressPastedImages, config.pastedImageLargestSide, config.attachmentRules] = previous
      config.version.value++
      if ((${hasFixtureLeaf.toString()})(app.workspace, noteLeaf)) noteLeaf.detach()
      if ((${hasFixtureLeaf.toString()})(app.workspace, chatLeaf)) chatLeaf.detach()
      if ((${hasFixtureLeaf.toString()})(app.workspace, previousLeaf)) app.workspace.setActiveLeaf(previousLeaf)
      await chats.closeTab(tab)
      if (prior) chats.activeTabId.value = prior
      for (const file of app.vault.getFiles().filter(f => chatNames.has(f.basename))) await app.vault.delete(file)
      const folder = app.vault.getAbstractFileByPath(root)
      if (folder) await app.vault.delete(folder, true)
    }
  })()`
}

describe.skipIf(!available)('compression of pasted note and chat images', () => {
  it.each(['desktop', 'emulated phone'])(
    'writes the expected attachments on %s',
    async (layout) => {
      const run = async () => {
        const {
          results: [off, on],
          bytes,
        } = JSON.parse(await evalLong(probe(`${shots}/${layout}.png`)))
        expect(off.note).toEqual([bytes])
        expect(off.chat).toBe(bytes)
        expect(on.note).toHaveLength(2)
        expect(on.longestSide).toBe(2000)
        for (const size of [...on.note, on.chat]) expect(size).toBeLessThanOrEqual(bytes * 0.9)
        expect(on.embedded).toMatch(/^Before !/)
        expect(on.embedded).toMatch(/after$/)
        expect(on.undone).toBe('Before after')
      }
      if (layout === 'emulated phone') await withEmulatedPhone(run)
      else await run()
    },
    120_000
  )
})
