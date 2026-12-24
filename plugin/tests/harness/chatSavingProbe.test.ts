/**
 * The page scripts of `chatSaving.e2e.test.ts`, run whole against the real chat: its service,
 * session, storage and screen, over an in-memory vault whose files can refuse to be written.
 * What only the app has is a stand-in: the window it is drawn in, and the disk under the vault.
 */
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { TFile } from 'obsidian'
import AiChat from '@/components/AiChat.vue'
import { AgentsService } from '@/agents/AgentsService'
import { ChatService } from '@/ai/ChatService'
import { ChatStorage } from '@/ai/ChatStorage'
import { AgentRegistry } from '@/ai/agents/AgentRegistry'
import { DEFAULT_AI_SETTINGS } from '@/ai/types'
import { AbeleConfig } from '@/services/AbeleConfig'
import { setTestLocale } from '@/testing/i18nLocale'
import {
  beforeScript,
  chatFileOf,
  cleanupScript,
  leftoverCopyScript,
  outsideVersionScript,
  refusedFolderScript,
  reopenScript,
  saveCopyScript,
  savedQuestions,
  type Before,
  type Kept,
  type Looks,
  type Outside,
  type Refused,
  type SavingFixture,
  type Turns,
} from '../e2e/helpers/chatSavingProbe'
import type { FakeApp } from '../helpers/fakeVault'
import { useVault } from '../helpers/testEnv'
import { destroyChatsAfterEach } from '../helpers/chatTeardown'

const one = (locale: 'en' | 'ru' = 'en'): SavingFixture => ({
  root: 'Sample saving probe',
  title: 'Sample conversation',
  locale,
  shots: '/sample-shots',
})
const BASE = '/sample-vault/'

let app: FakeApp
let fs: Record<string, unknown>
let locked: Set<string>
let view: ReturnType<typeof mount> | undefined

destroyChatsAfterEach()

/** The files of the fake vault by their paths on disk, with the rights to write to them. */
function diskOf(vaultApp: FakeApp) {
  const vault = vaultApp.vault
  const inVault = (path: string) => path.slice(BASE.length)
  const refuse = (path: string) => {
    if (locked.has(path)) throw new Error(`EACCES: permission denied, open '${BASE}${path}'`)
  }
  const { append, process, create, modify, read } = vault
  const raw = new Map<string, string>()
  const sized = (file: TFile, text: string) => {
    raw.set(file.path, text)
    file.stat.size = Buffer.byteLength(text)
    file.stat.mtime++
    vaultApp.emit('vault', 'modify', file)
  }
  vault.append = async (file, data) => {
    refuse(file.path)
    await append.call(vault, file, data)
    sized(file, await read.call(vault, file))
  }
  vault.process = async (file, change) => {
    const text = change(await read.call(vault, file))
    refuse(file.path)
    await process.call(vault, file, () => text)
    sized(file, text)
    return text
  }
  vault.create = async (path, text) => {
    refuse(path.slice(0, path.lastIndexOf('/')))
    const file = await create.call(vault, path, text)
    sized(file, text)
    return file
  }
  Object.assign(vault.adapter, { getFullPath: (path: string) => BASE + path })
  return {
    constants: { W_OK: 2 },
    mkdirSync: () => {},
    existsSync: (path: string) => !!vault.getAbstractFileByPath(inVault(path)),
    readdirSync: (path: string) =>
      [...raw.keys()]
        .filter((name) => name.startsWith(inVault(path) + '/') && vault.getFileByPath(name))
        .map((name) => name.slice(inVault(path).length + 1)),
    chmodSync: (path: string, mode: number) => {
      if (mode & 0o200) locked.delete(inVault(path))
      else locked.add(inVault(path))
    },
    accessSync: (path: string) => refuse(inVault(path)),
    readFileSync: (path: string) => raw.get(inVault(path)),
    writeFileSync: (path: string, data: string) => {
      const file = vault.getFileByPath(inVault(path))
      // Pictures go outside the vault.
      if (!file) return
      void modify.call(vault, file, data)
      sized(file, data)
    },
  }
}

const screen = {
  getCurrentWindow: () => ({
    webContents: { capturePage: async () => ({ toPNG: () => 'sample picture' }) },
  }),
}

/** The page runs a script as text; here it gets the few names the window would have had. */
const run = async <T>(script: string): Promise<T> => {
  const page = new Function('app', 'require', `return ${script}`) as (
    app: unknown,
    require: (name: string) => unknown
  ) => Promise<string>
  return JSON.parse(await page(app, (name) => (name === 'fs' ? fs : screen))) as T
}

function start(): void {
  const chats = ChatService.getInstance()
  vi.spyOn(chats, 'saveTabs').mockReturnValue(undefined)
  vi.spyOn(chats, 'getSystemPrompt').mockResolvedValue('')
  vi.spyOn(chats, 'revealSidebar').mockResolvedValue(undefined)
  chats.ensureInitialized()
  view = mount(AiChat, { attachTo: document.body })
}

/** The plugin off and on again, as its unload does it: nothing waits for what it still writes. */
function reload(): void {
  view?.unmount()
  ChatService.getInstance().destroy()
  ChatStorage.destroy()
  start()
}

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory())
  app = useVault([])
  locked = new Set()
  fs = diskOf(app)
  Object.assign(app.workspace, {
    leftSplit: { collapsed: true, collapse: () => {}, expand: () => {} },
    rightSplit: { collapsed: true, collapse: () => {}, expand: () => {} },
  })
  // Ten times faster, all in proportion: the chat tries a refused save again after 15 seconds.
  const later = globalThis.setTimeout
  vi.stubGlobal('setTimeout', (work: () => void, ms = 0) => later(work, ms / 10))
  AgentRegistry.destroy()
  ChatStorage.destroy()
  AbeleConfig.getInstance().ai = {
    ...DEFAULT_AI_SETTINGS,
    enabled: true,
    providers: [],
    agents: [],
    defaultAgentId: '',
    chatFolder: 'Samples/{{name}}',
    chatHistory: [],
  }
  vi.spyOn(AbeleConfig.getInstance(), 'saveSettings').mockResolvedValue(undefined)
  AgentRegistry.getInstance().setDefault(AgentRegistry.getInstance().create({ name: 'Sample' }).id)
  // Nothing has a size without a layout: the composer stands under everything else.
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const top = this.classList.contains('abele-chat-input') ? 400 : 300
    return new DOMRect(0, top, 300, 40)
  })
  vi.stubGlobal('__abeleTest', { ChatService, ChatStorage, setTestLocale })
  for (const level of ['debug', 'info', 'warn', 'error'] as const)
    vi.spyOn(console, level).mockImplementation(() => {})
  start()
})

afterEach(async () => {
  view?.unmount()
  ChatService.getInstance().destroy()
  AgentsService.destroyCurrent()
  await setTestLocale('en')
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function finish(fixture: SavingFixture, turns: Kept, before: Before) {
  reload()
  const after = await run<Kept & { retained: boolean[] }>(reopenScript(fixture, turns.path))
  expect(after.shown).toEqual(turns.shown)
  expect(after.onDisk).toHaveLength(turns.shown.length)
  const words = after.onDisk.map(([, , text]) => text)
  expect(words).toEqual(expect.arrayContaining(savedQuestions()))
  await flushPromises()
  expect(await run(cleanupScript(fixture, before))).toEqual([])
  expect(app.vault.getFiles()).toEqual([])
  return { after, words }
}

it('drives the leftover copy to the end', async () => {
  const before = await run<Before>(beforeScript)
  const turns = await run<Turns>(leftoverCopyScript(one()))
  expect(turns).toMatchObject({ ran: 1, pressed: 1, unsaved: '', path: chatFileOf(one()) })
  expect(turns.size).toBeGreaterThan(300_000)
  const { after, words } = await finish(one(), turns, before)
  expect(words).toContain('Reply to later four')
  expect(after.retained).toEqual([true])
}, 60_000)

it.each(['older', 'contradicting'] as const)(
  'drives the %s outside version to the end',
  async (kind) => {
    const before = await run<Before>(beforeScript)
    const turns = await run<Outside>(outsideVersionScript(one(), kind))
    expect(turns).toMatchObject({ ran: 1, pressed: 1, unsaved: '' })
    expect(turns.intact).toBe(true)
    expect(turns.untouched).toBe(kind === 'contradicting')
    expect(turns.files).toHaveLength(kind === 'older' ? 1 : 2)
    expect(turns.path.includes('(saved separately)')).toBe(kind === 'contradicting')
    const { words } = await finish(one(), turns, before)
    expect(words).toContain('Reply to one more turn')
  },
  60_000
)

it('drives the refused file to a copy saved by hand', async () => {
  const before = await run<Before>(beforeScript)
  const turns = await run<Refused>(saveCopyScript(one()))
  expect(turns).toMatchObject({ stayed: true, ranUnsaved: 0, ran: 1, pressed: 2, unsaved: '' })
  expect(turns.untouched).toBe(true)
  expect(turns.reason).toContain('Nothing was run')
  expect(turns.reason).not.toContain('EACCES')
  expect(turns.diskReason).toContain('EACCES')
  expect(turns.files).toHaveLength(2)
  await finish(one(), turns, before)
}, 60_000)

it.each(['en', 'ru'] as const)(
  'drives the refused folder until writes work again, %s',
  async (locale) => {
    const before = await run<Before>(beforeScript)
    const turns = await run<Looks>(refusedFolderScript(one(locale), 'phone', locale === 'en'))
    expect(turns).toMatchObject({ stayed: true, ranUnsaved: 0, ran: 1, pressed: 2, unsaved: '' })
    expect(turns).toMatchObject({ over: [], aboveComposer: true })
    expect(turns.shots).toHaveLength(3)
    expect(turns.files).toEqual([chatFileOf(one(locale))])
    expect(turns.lineText).toContain(locale === 'ru' ? 'Чат не сохранён' : 'This chat is not saved')
    await finish(one(locale), turns, before)
  },
  90_000
)
