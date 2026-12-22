import { describe, expect, it } from 'vitest'
import { evalLong, evalRaw, reloadApp, restoreDesktopWindow } from './helpers/obsidianCli'
import { shotDir } from './helpers/shots'
import { targets } from './helpers/target'

targets('desktop')
const shots = shotDir('abele-rename-chat')

export const renameChatScript = (screen: string) => `(async () => {
  const api = window.__abeleTest
  const chats = api.ChatService.getInstance()
  const config = api.AbeleConfig.getInstance()
  const folder = 'SampleRenameChat'
  if (app.vault.getAbstractFileByPath(folder)) throw Error('Sample folder already exists')
  const previous = config.ai.chatFolder
  const fetch = window.fetch
  const endpoint = 'https://sample-provider.invalid/v1'
  const title = 'Sample renamed conversation'
  const old = 'Sample original conversation'
  let session
  const until = async (label, predicate) => {
    const deadline = Date.now() + 5000
    while (!predicate()) {
      if (Date.now() > deadline) throw Error(label + ': ' + JSON.stringify({
        requests, active: chats.activeTabId.value === id, title: session?.chatTitle.value,
        pending: session?.pendingToolCalls.value.map(call => call.name), error: session?.error.value,
        cards: [...document.querySelectorAll('.abele-tool-approval')].map(card => card.textContent),
        lastTool: session?.messages.value.findLast(message => message.toolName === 'rename_chat')?.toolResult,
      }))
      await new Promise(resolve => setTimeout(resolve, 20))
    }
  }
  const oldTab = chats.activeTabId.value
  let requests = 0, continued = false, id
  window.fetch = async (url, init) => {
    if (typeof url !== 'string' || !url.startsWith(endpoint)) return fetch(url, init)
    requests++
    const { messages } = JSON.parse(init.body)
    const lastUser = messages.findLast(message => message.role === 'user')?.content
    const hasResult = messages.some(message =>
      message.role === 'tool' && message.tool_call_id === 'sample-rename' &&
      message.content.includes('Chat renamed.')
    )
    const initialTurn = JSON.stringify(lastUser ?? '').includes('Rename this conversation')
    const resume = initialTurn && hasResult
    if (resume) continued = true
    const choices = initialTurn && !hasResult
      ? [
          { delta: { content: 'Before rename.' } },
          { delta: { tool_calls: [{ index: 0, id: 'sample-rename', type: 'function',
            function: { name: 'rename_chat', arguments: JSON.stringify({ title }) } }] } },
          { delta: {}, finish_reason: 'tool_calls' },
        ]
      : [{ delta: { content: resume ? 'After rename.' : 'Next answer.' }, finish_reason: 'stop' }]
    return new Response(choices.map(choice => 'data: ' + JSON.stringify({ choices: [choice] }) + '\\n\\n').join('') + 'data: [DONE]\\n\\n',
      { headers: { 'Content-Type': 'text/event-stream' } })
  }
  try {
    config.ai.chatFolder = folder + '/{{name}}'
    const sampleTab = chats.createTab()
    if (sampleTab === oldTab) throw Error('Could not open a fresh sample tab')
    id = sampleTab
    session = chats.getSession(id)
    session.resolveModel = () => ({ id: 'sample', name: 'Sample', baseUrl: endpoint, apiKey: '', contextWindow: 100000, maxTokens: 1000, supportsReasoning: false })
    for (const method of ['generateTitle', 'generateSummary', 'generateRecap', 'autoCompactIfNeeded']) session.summarizer[method] = async () => {}
    session.permissionMode.value = 'confirm-all'
    session.toolModes.value = { rename_chat: 'ask' }
    session.chatTitle.value = old
    await session.createInDirectory(folder)
    await chats.revealSidebar()
    if (!session.getTools().some(tool => tool.name === 'rename_chat')) throw Error('Rename tool was not offered')
    const first = session.sendMessage('Rename this conversation')
    const card = () => [...document.querySelectorAll('.abele-tool-approval')].find(
      element => element.getClientRects().length && getComputedStyle(element).visibility === 'visible'
    )
    const inViewport = () => {
      const element = card()
      if (!element) return false
      const { left, top, right, bottom, width, height } = element.getBoundingClientRect()
      return width > 0 && height > 0 && left >= 0 && top >= 0 &&
        right <= document.documentElement.clientWidth && bottom <= document.documentElement.clientHeight &&
        element.contains(document.elementFromPoint(left + width / 2, top + height / 2))
    }
    const allow = () => [...(card()?.querySelectorAll('button') ?? [])].find(button => button.textContent.trim() === 'Allow' && !button.disabled)
    await until('Waiting for rename approval', allow)
    if (!card().textContent.includes(old) || !card().textContent.includes(title)) throw Error('Approval is missing the titles')
    card().scrollIntoView({ block: 'center', behavior: 'instant' })
    await until('Waiting for visible rename approval inside the viewport', inViewport)
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    if (!inViewport()) throw Error('Rename approval moved outside the viewport before capture')
    if (![...document.querySelectorAll('.abele-chat-run')].some(row => row.textContent.includes('Asked to rename chat')))
      throw Error('Rename approval has the wrong run summary')
    const shot = ${JSON.stringify(shots)} + '/' + ${JSON.stringify(screen)} + '-visible-approval.png'
    const image = await require('@electron/remote').getCurrentWindow().webContents.capturePage()
    if (!inViewport()) throw Error('Rename approval moved outside the viewport during capture')
    require('fs').writeFileSync(shot, image.toPNG())
    allow().click()
    await first
    await until('Waiting for continuation', () => continued && !session.isBusy && !session.pendingToolCalls.value.length)
    const switcher = () => [...document.querySelectorAll('.abele-chat-switch__current')].find(row => row.textContent.includes(title))
    await until('Waiting for renamed chat header', switcher)
    switcher().click()
    await until('Waiting for renamed chat in the list', () => [...document.querySelectorAll('[data-chat]')].some(row => row.textContent.includes(title)))
    switcher()?.click()
    await session.sendMessage('One more turn')
    await session.saveForRelease()
    const files = app.vault.getFiles().filter(file => file.path.startsWith(folder + '/') && file.extension === 'abchat')
    if (files.length !== 1 || files[0].basename !== title) throw Error('Expected one renamed chat')
    const saved = await api.ChatStorage.getInstance().loadChat(files[0])
    await session.load(files[0])
    return { shot, title: session.chatTitle.value, manual: saved.metadata.manualTitle, messages: JSON.stringify(session.messages.value) }
  } finally {
    window.fetch = fetch
    if (id) await chats.closeTab(id)
    config.ai.chatFolder = previous
    const sample = app.vault.getAbstractFileByPath(folder)
    if (sample) await app.fileManager.trashFile(sample)
  }
})()`

describe('renaming the active chat during a tool call', () => {
  it.each(['desktop', 'mobile'])(
    '%s keeps the whole conversation in the renamed chat',
    async (screen) => {
      try {
        if (screen === 'mobile') {
          await reloadApp('app.emulateMobile(true)')
          evalRaw("require('@electron/remote').getCurrentWindow().setContentSize(390, 844)")
        }
        const raw = await evalLong(renameChatScript(screen), 45_000)
        if (raw.startsWith('Error:')) throw Error(raw)
        const report = JSON.parse(raw)
        expect(report.title).toBe('Sample renamed conversation')
        expect(report.manual).toBe(true)
        const contents = JSON.parse(report.messages)
          .map(
            (message: { content?: string; toolResult?: string }) =>
              message.toolResult ?? message.content
          )
          .filter(Boolean)
        for (const text of [
          'Before rename.',
          'Chat renamed.',
          'After rename.',
          'One more turn',
          'Next answer.',
        ])
          expect(
            contents.some((content: string) => content.includes(text)),
            JSON.stringify(contents)
          ).toBe(true)
        console.info(report.shot)
      } finally {
        if (screen === 'mobile') await restoreDesktopWindow()
      }
    },
    60_000
  )
})
