import { modalDismiss } from './helpers/modalDismiss'
import { it } from 'vitest'
import { withEmulatedPhone } from './helpers/emulatedPhone'
import { evalLong } from './helpers/obsidianCli'
import { createFixtureTab } from './helpers/phoneFixtureWorkspace'
import { shotDir } from './helpers/shots'
import { targets } from './helpers/target'

targets('desktop')

it.each([false, true])(
  'wakes a chat and removes its file watch, phone emulation: %s',
  async (phone) => {
    const run = async () => {
      await evalLong(`(async () => {
      const chats = window.__abeleTest.ChatService.getInstance()
      const prior = chats.activeTabId.value
      const leaf = (${createFixtureTab})(app.workspace, 'split')
      const chat = chats.getSession(chats.createTab())
      const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
      const until = async (probe, state) => {
        for (let i = 0; i < 120; i++) {
          const value = probe()
          if (value) return value
          await pause(50)
        }
        throw Error('File trigger check timed out: ' + state)
      }
      const root = () => leaf.view.containerEl
      const button = () => root().querySelector('.abele-file-trigger-indicator .clickable-icon')
      const rows = () => document.querySelectorAll('.abele-file-trigger-paths')
      const dialog = () => document.querySelector('.abele-file-trigger-modal')
      const closeDialog = () => (${modalDismiss})(dialog()?.closest('.modal-container'))?.click()
      const shot = async state => {
        await pause(150)
        const path = ${JSON.stringify(shotDir('file-triggers') + '/' + (phone ? 'phone-' : 'desktop-'))} + state + '.png'
        if (window.__e2eHost) await window.__e2eHost.shot(path)
        else require('fs').writeFileSync(path, (await require('@electron/remote').getCurrentWebContents().capturePage()).toPNG())
      }
      const wakeLabels = () => [...root().querySelectorAll('.abele-session-mark_file-wake .abele-session-mark__text')]
      let file, other, transcript
      const path = 'sample-file-trigger-' + Date.now() + '.md'
      const otherPath = 'sample-companion-' + Date.now() + '.md'
      try {
        file = await app.vault.create(path, 'Sample content')
        other = await app.vault.create(otherPath, 'Sample companion')
        await chat.addUserNote('Sample file watcher')
        transcript = chat.currentChatFile.value
        chat.scopeResolver.addFile(path)
        chat.scopeResolver.addFile(otherPath)
        chat.toolModes.value = { ...chat.toolModes.value, set_file_trigger: 'auto', manage_file_triggers: 'auto' }
        chat.inheritToolSections(['delegation'])
        const set = chat.getTools().find(tool => tool.name === 'set_file_trigger')
        const manage = chat.getTools().find(tool => tool.name === 'manage_file_triggers')
        if (!set || !manage) throw Error('File trigger tools missing')
        const list = async () => JSON.parse((await manage.execute('list', {})).content[0].text)
        chat.resolveModel = () => ({ id: 'fake', name: 'Fake', baseUrl: 'https://example.invalid/v1', apiKey: 'none' })
        let turns = 0
        chat.runAgentLoop = async () => { turns++ }
        chat.afterTurn = async () => {}
        chat.checkAnswer = async () => {}
        for (const key of ['generateTitle', 'generateSummary', 'generateRecap', 'autoCompactIfNeeded'])
          chat.summarizer[key] = async () => undefined
        chats.switchTab(chat.id)
        await leaf.setViewState({ type: 'abele-ai-sidebar-view', active: true })
        await app.workspace.revealLeaf(leaf)
        document.activeElement?.blur()
        await until(() => root().querySelector('.abele-ai-chat__header-actions'), 'chat header')
        if (button()) throw Error('Empty trigger indicator is visible')
        await set.execute('one', { paths: [path, otherPath] })
        await until(() => button()?.textContent.trim() === '1', 'one trigger in indicator')
        await shot('indicator')
        button().click()
        await until(() => rows().length === 1, 'one trigger in list')
        await shot('one')
        await set.execute('many', { paths: ['Sample/', 'Sample/' + 'long-example-'.repeat(20) + '*.md'] })
        await until(() => rows().length === 2, 'two triggers in list')
        await shot('many-long-path')
        closeDialog()
        await until(() => !dialog(), 'close populated list')
        await app.vault.modify(file, 'Sample edit')
        await until(() => turns === 1, 'vault change wakes the chat')
        const updated = await list()
        if (!updated[0].lastFired) throw Error('Trigger did not record its wake')
        if (!chat.allMessages.value.some(message => message.content.includes(path) && message.content.includes('modified')))
          throw Error('Changed path and kind are missing from the wake')
        await until(() => wakeLabels().some(label => label.textContent.trim() === path), 'single wake divider')
        await shot('wake-single')
        await app.vault.modify(file, 'Sample edit 2')
        await app.vault.modify(other, 'Sample companion edit')
        await until(() => turns === 2, 'two files wake together')
        await until(() => wakeLabels().some(label =>
          label.textContent.trim() === path + ' and 1 more' ||
          label.textContent.trim() === otherPath + ' and 1 more'
        ), 'batched wake divider')
        await shot('wake-several')
        button().click()
        await until(dialog, 'reopen trigger list')
        for (let count = 3; count <= 21; count++) {
          await app.vault.modify(file, 'Sample edit ' + count)
          await until(() => turns === count, 'wake ' + count)
        }
        const resume = await until(
          () => dialog()?.querySelector('.abele-file-trigger-resume'),
          'repeated wakes pause the trigger'
        )
        await shot('paused')
        await app.vault.modify(file, 'Sample edit while paused')
        await pause(800)
        if (turns !== 21) throw Error('Paused trigger still fired')
        resume.click()
        await until(() => !dialog()?.querySelector('.abele-file-trigger-resume'), 'resume clears pause')
        const remove = document.querySelectorAll('.abele-file-trigger-modal .setting-item .clickable-icon')
        remove.forEach(icon => icon.click())
        await until(
          () => dialog()?.textContent.includes('No file triggers') && !button(),
          'removal leaves the empty list open and hides the indicator'
        )
        await shot('empty')
        if ((await list()).length) throw Error('UI did not remove the triggers')
        await app.vault.modify(file, 'Sample edit after removal')
        await pause(800)
        if (turns !== 21) throw Error('Removed trigger still fired')
        closeDialog()
        await until(() => !dialog(), 'close empty list')
        if (button()) throw Error('Empty trigger indicator is visible after closing the list')
        await shot('indicator-empty')
      } finally {
        closeDialog()
        await chats.closeTab(chat.id)
        if (file) await app.vault.delete(file)
        if (other) await app.vault.delete(other)
        if (transcript) await app.vault.delete(transcript)
        chats.activeTabId.value = prior
        await leaf.detach()
      }
    })()`)
    }
    if (phone) await withEmulatedPhone(run)
    else await run()
  }
)
