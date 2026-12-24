/**
 * The page's half of `chatSaving.e2e.test.ts`: one chat file of several hundred KB with many tool
 * calls, a model that answers from here, and what goes wrong with the file.
 *
 * Every script is an async function of its own that returns JSON text. Nothing is kept in the page
 * between two of them, since the plugin is reloaded in the middle of a case; the caller carries
 * what one says to the next. `tests/harness/chatSavingProbe.test.ts` runs the same scripts against
 * the real chat over an in-memory vault.
 */
import { probePrelude } from './layoutProbe'

export interface SavingFixture {
  /** The folder of this case, which nothing else may have. */
  root: string
  title: string
  locale: 'en' | 'ru'
  shots: string
}

/** A message as `[role, length, words]`: enough to tell any two apart without half a megabyte. */
export type Row = [role: string, length: number, words: string]

export interface Kept {
  /** The file the chat is in now, and every chat file of the case. */
  path: string
  files: string[]
  shown: Row[]
  onDisk: Row[]
  waiting: number
}

export interface Turns extends Kept {
  /** How often the tool ran, and how often Allow was pressed. */
  ran: number
  pressed: number
  /** Bytes of the chat file before anything happened to it. */
  size: number
  unsaved: string
}

/** The number of turns in the file, and of those an outside older version still has. */
export const TURNS = 40
const OLDER = 36

/** The words of the file's own messages, as `Kept` tells them, to be found again afterwards. */
export const savedQuestions = (count = TURNS): string[] =>
  Array.from({ length: count }, (_, i) => 'Sample question ' + (i + 1))

export const chatFileOf = (one: Pick<SavingFixture, 'root' | 'title'>): string =>
  `${one.root}/${one.title}.abchat`

const page = (one: SavingFixture) => String.raw`
  ${probePrelude(one.shots)}
  const api = window.__abeleTest
  const chats = api.ChatService.getInstance()
  const storage = api.ChatStorage.getInstance()
  const root = ${JSON.stringify(one.root)}
  const title = ${JSON.stringify(one.title)}
  const chatPath = ${JSON.stringify(chatFileOf(one))}
  const allowLabel = ${JSON.stringify(one.locale === 'ru' ? 'Разрешить' : 'Allow')}
  const copyLabel = ${JSON.stringify(one.locale === 'ru' ? 'Сохранить копию' : 'Save a copy')}
  const full = path => app.vault.adapter.getFullPath(path)
  const record = value => JSON.stringify(value) + '\n'

  // Where the plugin keeps the safety copy of a chat while it rewrites it.
  const copyFolder = app.vault.configDir + '/plugins/abele/chat-backups'
  const copyPath = path => {
    let hash = 0x811c9dc5
    for (let i = 0; i < path.length; i++) hash = Math.imul(hash ^ path.charCodeAt(i), 0x01000193)
    return copyFolder + '/' + (hash >>> 0).toString(16).padStart(8, '0') + '.abchat'
  }
  const copiesOf = async path => {
    if (!(await app.vault.adapter.exists(copyFolder))) return []
    const { files } = await app.vault.adapter.list(copyFolder)
    return files.filter(file => file.startsWith(copyPath(path)))
  }

  /** A chat of so many turns: a question, three tool calls with long results, an answer. */
  const chatText = turns => {
    const at = 1700000000000
    const lines = []
    let parent
    const message = (id, value) => {
      lines.push({ k: 'msg', id, parentId: parent, timestamp: at + lines.length * 1000, ...value })
      parent = id
    }
    const internal = value => lines.push({ k: 'int', timestamp: at + lines.length * 1000, chatMessageId: parent, ...value })
    const usage = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2 }
    for (let n = 1; n <= turns; n++) {
      message('question-' + n, { role: 'user', content: 'Sample question ' + n })
      internal({ role: 'user', content: 'Sample question ' + n })
      for (let call = 1; call <= 3; call++) {
        const id = 'saved-' + n + '-' + call
        const result = ('Sample result ' + n + '.' + call + ' with words of its own. ').repeat(50)
        message('call-' + n + '-' + call, { role: 'tool-call', content: '', toolCallId: id, toolName: 'script_sample',
          toolParams: { step: call }, toolStatus: 'approved', toolResult: result })
        internal({ role: 'assistant', model: 'sample', stopReason: 'toolUse', usage,
          content: [{ type: 'toolCall', id, name: 'script_sample', arguments: { step: call } }] })
        internal({ role: 'toolResult', toolCallId: id, toolName: 'script_sample', content: [{ type: 'text', text: result }] })
      }
      message('answer-' + n, { role: 'assistant', content: 'Sample answer ' + n })
      internal({ role: 'assistant', model: 'sample', stopReason: 'stop', usage,
        content: [{ type: 'text', text: 'Sample answer ' + n }] })
    }
    const meta = { v: 2, k: 'meta', type: 'abele-chat', chatId: 'sample-chat-' + root, created: '2026-01-01',
      title, manualTitle: true, summary: 'A sample chat.', activeLeafId: parent }
    return [meta, ...lines].map(record).join('')
  }

  const chatFiles = () => app.vault.getFiles()
    .filter(file => file.extension === 'abchat' && file.path.startsWith(root + '/')).map(file => file.path).sort()
  const rows = messages => messages.map(message => {
    const words = message.content || message.toolResult || message.toolName || ''
    return [message.role, words.length, words.slice(0, 60)]
  })
  // Read past the plugin: its own reading of a file changes what its next save knows about it.
  const onDisk = path => {
    const messages = new Map()
    for (const text of fs.readFileSync(full(path), 'utf8').split('\n')) if (text) {
      const { k, ...message } = JSON.parse(text)
      if (k === 'msg') messages.set(message.id, message)
    }
    return [...messages.values()]
  }
  const kept = async session => {
    await session.ensureCompleteHistory()
    const file = session.currentChatFile.value
    return {
      path: file.path,
      files: chatFiles(),
      shown: rows(session.allMessages.value),
      onDisk: rows(onDisk(file.path)),
      waiting: session.pendingToolCalls.value.length,
    }
  }

  const seen = selector => [...document.querySelectorAll(selector)].find(el => el.getBoundingClientRect().width > 0)
  const chatView = () => seen('.abele-ai-chat')
  const inChat = selector => chatView()?.querySelector(selector)
  const card = () => inChat('.abele-tool-approval')
  const line = () => inChat('.abele-ai-chat__unsaved')
  const labelled = (host, label) => [...(host?.querySelectorAll('button') ?? [])].find(el => el.textContent.trim() === label)
`

/**
 * The chat opened in the sidebar with a model and a script tool of the test's own. The tool is
 * a stand-in and counts its runs; everything between the card and it is the plugin's.
 */
const conversation = String.raw`
  const provider = 'https://sample-saving.invalid/v1'
  const realFetch = window.fetch
  const asks = []
  let saying = '', ran = 0, pressed = 0, session, size = 0
  window.fetch = async (url, init) => {
    if (typeof url !== 'string' || !url.startsWith(provider)) return realFetch.call(window, url, init)
    const call = asks.shift()
    const chunks = call
      ? [{ choices: [{ delta: { tool_calls: [{ index: 0, id: call.id, type: 'function',
          function: { name: call.name, arguments: JSON.stringify(call.args) } }] } }] },
        { choices: [{ delta: {}, finish_reason: 'tool_calls' }] }]
      : [{ choices: [{ delta: { content: 'Reply to ' + saying }, finish_reason: 'stop' }] }]
    return new Response(chunks.map(chunk => 'data: ' + JSON.stringify(chunk) + '\n\n').join('') + 'data: [DONE]\n\n',
      { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
  }
  const state = () => JSON.stringify({ busy: session?.isBusy, waiting: session?.pendingToolCalls.value.map(call => call.id),
    unsaved: session?.unsaved.value, refused: session?.approvalFailure.value, error: session?.error.value,
    file: session?.currentChatFile.value?.path, card: card()?.textContent.slice(0, 600), ran, pressed })
  const need = async (what, fn, ms = 15000) => {
    if (!(await until(fn, ms))) throw new Error('Never happened: ' + what + '; ' + state())
  }
  const openChat = async () => {
    if (app.vault.getAbstractFileByPath(root)) throw new Error('The folder of this case already exists')
    await app.vault.createFolder(root)
    const text = chatText(${TURNS})
    const file = await app.vault.create(chatPath, text)
    size = new TextEncoder().encode(text).length
    await chats.openChatFile(file)
    session = chats.getSessionByFile(chatPath)
    if (!session) throw new Error('The chat did not open')
    session.resolveModel = () => ({ id: 'sample', name: 'Sample', baseUrl: provider, apiKey: '', contextWindow: 1000000, maxTokens: 1000, supportsReasoning: false })
    for (const name of ['generateTitle', 'generateSummary', 'generateRecap', 'autoCompactIfNeeded'])
      session.summarizer[name] = async () => {}
    session.permissionMode.value = 'confirm-all'
    session.toolModes.value = { script_sample: 'ask' }
    session.getTools = () => [{ name: 'script_sample', label: 'Sample script', description: 'A sample script.', parameters: {},
      execute: async () => { ran++; return { content: [{ type: 'text', text: 'Sample script finished' }] } } }]
    await chats.revealSidebar({ focus: false })
    await need('the chat on screen', () => chatView())
  }
  const say = async text => {
    saying = text
    await session.sendMessage(text)
    if (session.error.value) throw new Error('The turn failed: ' + session.error.value)
    await need('the end of the turn "' + text + '"', () => !session.isBusy)
  }
  /** A turn the script tool stops, until its card is there and what led to it is saved. */
  const askForScript = async text => {
    asks.push({ id: 'ask-' + text.replace(/\W+/g, '-'), name: 'script_sample', args: { step: 1, reason: text } })
    await say(text)
    await need('the card of the script', () => card() && session.pendingToolCalls.value.length === 1)
    await wait(1000)
  }
  const pressAllow = async () => {
    await need('an enabled Allow', () => { const button = labelled(card(), allowLabel); return button && !button.disabled })
    pressed++
    labelled(card(), allowLabel).click()
  }
  const turnGoesOn = async runs => {
    await need('the call run and the turn finished', () =>
      ran === runs && !session.isBusy && !session.pendingToolCalls.value.length && !card(), 30000)
    const last = session.messages.value.at(-1)
    if (last?.role !== 'assistant' || last.content !== 'Reply to ' + saying) throw new Error('The turn did not go on; ' + state())
  }
  /** The coalesced save is let go by itself, as in anybody's hands: nothing here asks for it. */
  const report = async () => {
    await wait(1500)
    return { ran, pressed, size, unsaved: session.unsaved.value?.reason ?? '', ...(await kept(session)) }
  }
`

const script = (one: SavingFixture, body: string) => `(async () => {
  ${page(one)}
  ${conversation}
  try {
    ${body}
  } finally { window.fetch = realFetch }
})()`

/** A safety copy an earlier write left behind, beside the chat already open; then more turns. */
export const leftoverCopyScript = (one: SavingFixture): string =>
  script(
    one,
    String.raw`
    await openChat()
    const original = await app.vault.read(app.vault.getAbstractFileByPath(chatPath))
    const target = original + record({ k: 'msg', id: 'only-in-copy', role: 'user', content: 'Sample words only the copy has', timestamp: 1700009999000 })
    const about = async text => {
      const bytes = new TextEncoder().encode(text)
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
      return { chars: text.length, bytes: bytes.length, hash: [...digest].map(byte => byte.toString(16).padStart(2, '0')).join('') }
    }
    if (!(await app.vault.adapter.exists(copyFolder))) await app.vault.adapter.mkdir(copyFolder)
    await app.vault.adapter.write(copyPath(chatPath), 'abele-rewrite-v1 ' + JSON.stringify({ path: chatPath, shared: true,
      original: await about(original), target: await about(target) }) + '\n' + target)
    for (const text of ['later one', 'later two', 'later three']) await say(text)
    await askForScript('later four')
    await pressAllow()
    await turnGoesOn(1)
    return JSON.stringify(await report())`
  )

/**
 * The file replaced on disk, not through Obsidian, while the chat is open: `older` is the chat as
 * it was some turns ago, `contradicting` holds another version of the very request that waits.
 */
export const outsideVersionScript = (one: SavingFixture, kind: 'older' | 'contradicting'): string =>
  script(
    one,
    String.raw`
    await openChat()
    await say('before the change')
    const replace = async text => {
      fs.writeFileSync(full(chatPath), text)
      const bytes = new TextEncoder().encode(text).length
      await need('the change noticed by the app', () => app.vault.getAbstractFileByPath(chatPath).stat.size === bytes, 20000)
      return text
    }
    let outside
    if (${JSON.stringify(kind)} === 'older') {
      outside = await replace(chatText(${OLDER}))
      await say('after the change')
      await askForScript('run the script')
    } else {
      await askForScript('run the script')
      const id = session.pendingToolCalls.value[0].id
      const now = fs.readFileSync(full(chatPath), 'utf8')
      const row = now.split('\n').filter(text => text.startsWith('{"k":"msg"')).map(text => JSON.parse(text)).findLast(message => message.toolCallId === id)
      if (!row) throw new Error('The request was not saved before the change; ' + state())
      outside = await replace(now + record({ ...row, content: 'Sample words from another device' }))
    }
    await pressAllow()
    await turnGoesOn(1)
    await say('one more turn')
    const result = await report()
    const main = fs.readFileSync(full(chatPath), 'utf8')
    return JSON.stringify({ ...result, intact: main.startsWith(outside), untouched: main === outside })`
  )

/** Takes the right to write away from the file, or from its folder too, and gives it back. */
const refusing = String.raw`
  const allowWrites = (path, allowed, folder = false) => {
    fs.chmodSync(full(path), folder ? (allowed ? 0o755 : 0o555) : (allowed ? 0o644 : 0o444))
    let writable = true
    try { fs.accessSync(full(path), fs.constants.W_OK) } catch { writable = false }
    if (writable !== allowed) throw new Error('The right to write to ' + path + ' did not change')
  }
  const refusedCall = async () => {
    await pressAllow()
    await need('the reason on the card', () => card()?.querySelector('[role="alert"]')?.textContent.trim())
    await need('the unsaved line', () => line())
  }
`

export interface Outside extends Turns {
  /** All the outside version said still starts the file, and nothing was added to it. */
  intact: boolean
  untouched: boolean
}

export interface Refused extends Turns {
  /** The unsaved line some seconds after it came, and what the card says. */
  stayed: boolean
  reason: string
  /** What the disk said, under the unfolded line. */
  diskReason?: string
  /** Runs of the tool while nothing could be saved. */
  ranUnsaved: number
  copied: Row[]
  /** The file that refused is byte for byte what it was. */
  untouched: boolean
}

/** Only this file refuses: "Save a copy" writes all of it beside, and the call can then run. */
export const saveCopyScript = (one: SavingFixture): string =>
  script(
    one,
    String.raw`
    ${refusing}
    await openChat()
    await say('before the refusal')
    await askForScript('run the script')
    const original = fs.readFileSync(full(chatPath), 'utf8')
    allowWrites(chatPath, false)
    await refusedCall()
    // Well inside the time after which the chat tries again by itself and moves to another file.
    await wait(3000)
    const stayed = !!line() && !!session.unsaved.value
    const reason = card().querySelector('[role="alert"]').textContent.trim()
    line().querySelector('.abele-state-line__fold').click()
    await need('the reason under the line', () => line()?.querySelector('.abele-state-line__value')?.textContent.trim())
    const diskReason = line().querySelector('.abele-state-line__value').textContent.trim()
    line().querySelector('.abele-state-line__fold').click()
    const ranUnsaved = ran
    const before = rows(session.allMessages.value)
    const save = labelled(line(), copyLabel)
    if (!save) throw new Error('No "Save a copy" on the line; ' + state())
    save.click()
    await need('the line gone after the copy', () => !line() && !session.unsaved.value)
    const copy = session.currentChatFile.value
    if (copy.path === chatPath) throw new Error('The chat stayed with the file that refuses it; ' + state())
    const copied = rows(onDisk(copy.path))
    if (copied.length !== before.length) throw new Error('The copy has ' + copied.length + ' messages of ' + before.length)
    await need('the reason gone with the line', () => card() && !card().querySelector('[role="alert"]'))
    await pressAllow()
    await turnGoesOn(1)
    const result = await report()
    return JSON.stringify({ ...result, stayed, reason, diskReason, ranUnsaved, copied, untouched: fs.readFileSync(full(chatPath), 'utf8') === original })`
  )

export interface Looks extends Refused {
  shots: string[]
  /** What stands past the edge of the line or of the card. */
  over: string[]
  lineText: string
  /** The line ends where the composer begins, and all of it is on screen. */
  aboveComposer: boolean
  onScreen: boolean
}

/**
 * The folder refuses as well, so there is nowhere to go: the line stays, through a retry of the
 * chat's own when `retries`, and goes by itself once writes work again.
 */
export const refusedFolderScript = (
  one: SavingFixture,
  device: 'desktop' | 'phone',
  retries: boolean
): string =>
  script(
    one,
    String.raw`
    ${refusing}
    await api.setTestLocale(${JSON.stringify(one.locale)})
    await openChat()
    await askForScript('run the script')
    allowWrites(chatPath, false)
    allowWrites(root, false, true)
    await refusedCall()
    const shots = []
    const picture = async name => { shots.push(await shoot(${JSON.stringify(`${device}-${one.locale}-`)} + name)) }
    const reason = card().querySelector('[role="alert"]').textContent.trim()
    const lineText = line().querySelector('.abele-state-line__text').textContent.trim()
    card().scrollIntoView({ block: 'end' })
    await wait(300)
    await picture('card-with-reason')
    const box = line().getBoundingClientRect()
    const composer = inChat('.abele-chat-input').getBoundingClientRect()
    const aboveComposer = box.height > 0 && box.bottom <= composer.top + 1
    const onScreen = box.top >= 0 && box.left >= -1 && box.right <= innerWidth + 1 && composer.top < innerHeight
    const over = [...measure(line()).over, ...measure(card()).over]
    line().querySelector('.abele-state-line__fold').click()
    await need('the reason under the line', () => line()?.querySelector('.abele-state-line__value'))
    await picture('line-with-reason')
    over.push(...measure(line()).over)
    line().querySelector('.abele-state-line__fold').click()
    if (${JSON.stringify(retries)}) {
      const first = session.unsaved.value
      await need('another attempt, refused again', () => session.unsaved.value && session.unsaved.value !== first, 30000)
      await wait(1000)
    }
    const stayed = !!line() && !!session.unsaved.value && !!card()
    const ranUnsaved = ran
    allowWrites(root, true, true)
    allowWrites(chatPath, true)
    await need('the line gone by itself', () => !line() && !session.unsaved.value, 30000)
    await need('the reason gone with it', () => card() && !card().querySelector('[role="alert"]'))
    await picture('saved-again')
    await pressAllow()
    await turnGoesOn(1)
    const result = await report()
    return JSON.stringify({ ...result, stayed, reason, ranUnsaved, copied: [], untouched: false,
      shots, over, lineText, aboveComposer, onScreen })`
  )

/** After the reload: what the chat file has, read by a plugin that never saw the session. */
export const reopenScript = (one: SavingFixture, path: string): string => `(async () => {
  ${page(one)}
  const file = app.vault.getAbstractFileByPath(${JSON.stringify(path)})
  if (!file) throw new Error('The chat file is gone')
  await chats.openChatFile(file)
  if (!(await until(() => chats.getSessionByFile(file.path), 15000))) throw new Error('The chat did not open again')
  const session = chats.getSessionByFile(file.path)
  const retained = []
  for (const copy of await copiesOf(chatPath))
    if (copy.endsWith('.retained')) retained.push(await app.vault.adapter.read(copy))
  return JSON.stringify({ ...(await kept(session)), retained: retained.map(text => text.includes('Sample words only the copy has')) })
})()`

/** What the page was like before the case, to be put back by `cleanupScript`. */
export const beforeScript = `(() => {
  const chats = window.__abeleTest.ChatService.getInstance()
  return JSON.stringify({ tab: chats.activeTabId.value,
    left: !!app.workspace.leftSplit.collapsed, right: !!app.workspace.rightSplit.collapsed })
})()`

export interface Before {
  tab: string | null
  left: boolean
  right: boolean
}

/** Whatever became of the case: writes allowed again first, or nothing after it could go. */
export const cleanupScript = (one: SavingFixture, before: Before): string => `(async () => {
  ${page(one)}
  const failures = []
  const attempt = async (what, work) => { try { await work() } catch (error) { failures.push(what + ': ' + String(error?.message ?? error)) } }
  await attempt('rights', () => {
    if (!fs.existsSync(full(root))) return
    fs.chmodSync(full(root), 0o755)
    for (const name of fs.readdirSync(full(root))) fs.chmodSync(full(root) + '/' + name, 0o644)
  })
  await attempt('locale', () => api.setTestLocale('en'))
  const used = [...new Set([chatPath, ...chatFiles()])]
  for (const path of used) await attempt('chat', async () => {
    const session = chats.getSessionByFile(path)
    if (!session) return
    session.abort()
    await chats.deleteChat(session.id)
  })
  // A save under way while its chat was deleted may still have put a file there.
  for (let round = 0; round < 2; round++) await attempt('folder', async () => {
    const folder = app.vault.getAbstractFileByPath(root)
    if (folder) await app.vault.delete(folder, true)
    await wait(500)
  })
  for (const path of used) await attempt('copies', async () => {
    for (const copy of await copiesOf(path)) await app.vault.adapter.remove(copy)
  })
  await attempt('history', () => storage.refreshHistory())
  await attempt('layout', () => {
    const tab = ${JSON.stringify(before.tab)}
    if (tab && chats.tabOrder.value.includes(tab)) chats.switchTab(tab)
    for (const [split, collapsed] of [[app.workspace.leftSplit, ${before.left}], [app.workspace.rightSplit, ${before.right}]])
      if (!!split.collapsed !== collapsed) { if (collapsed) split.collapse(); else split.expand() }
  })
  if (app.vault.getAbstractFileByPath(root)) failures.push('the folder of the case is still there')
  return JSON.stringify(failures)
})()`
