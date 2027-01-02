/**
 * Attaching a chat to a note by hand, from both ends: the note's file menu and command, which
 * pick a chat, and the menu behind the link button in a chat's header, which picks a note. And
 * a note's link put into the chat in front.
 *
 * The chat files, the index and the sessions are real; only the workspace — menus, the note
 * in front, the pickers' dialogs — is stood in for.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { FuzzySuggestModal, Menu, Notice, TFile, TFolder, type Plugin } from 'obsidian'
import {
  attachChatToNote,
  attachNoteToChat,
  chatNotesMenu,
  registerAttachChat,
} from '@/commands/attachChat'
import { pickNote } from '@/helpers/suggesters/NotePicker'
import { ChatSession } from '@/ai/ChatSession'
import { ChatService } from '@/ai/ChatService'
import { ChatStorage } from '@/ai/ChatStorage'
import { AgentRegistry } from '@/ai/agents/AgentRegistry'
import { AbeleConfig } from '@/services/AbeleConfig'
import { parseChat, serializeChat } from '@/ai/ChatLog'
import { DEFAULT_AI_SETTINGS, type AiChatHistoryEntry, type TouchedNote } from '@/ai/types'
import { GlobalStore } from '@/stores/GlobalStore'
import { useVault } from '../helpers/testEnv'
import type { FakeApp } from '../helpers/fakeVault'

vi.mock('@/editor/CommentPlugin', () => ({
  dispatchCommentsChanged: vi.fn(),
  setCommentInfoSource: vi.fn(),
}))

const ATTACH_CHAT_TITLE = 'Attach a chat to note'

const NOTE_A = 'Notes/A.md'
const NOTE_B = 'Notes/B.md'
const NOTE_C = 'Notes/C.md'
const AT = '2026-09-03T10:00:00.000Z'

let app: FakeApp
let activeFile: TFile | null = null
let lastOpen: string[] = []
let openSpy: ReturnType<typeof vi.spyOn>

const fileAt = (path: string) => app.vault.getAbstractFileByPath(path) as TFile
const opened = <T>() =>
  openSpy.mock.contexts[openSpy.mock.contexts.length - 1] as FuzzySuggestModal<T>
const linkedTo = (chatPath: string) =>
  (
    ChatStorage.getInstance()
      .getHistory()
      .find((e) => e.path === chatPath)?.notes ?? []
  ).map((n) => n.path)
const titles = (menu: Menu) => menu.items.map((i) => i.title)

async function seedChat(name: string, notes: TouchedNote[] = []): Promise<TFile> {
  const path = `AI/Chats/${name}.abchat`
  await app.vault.create(
    path,
    serializeChat({
      metadata: {
        type: 'abele-chat',
        created: '2026-09-03',
        title: name,
        touched: notes.length ? notes : undefined,
      },
      messages: [{ id: 'm1', role: 'user', content: 'hi', timestamp: 1 }],
      internalMessages: [],
    })
  )
  ChatStorage.getInstance().addHistoryEntry({
    path,
    title: name,
    created: '2026-09-03',
    notes: notes.length ? notes : undefined,
  })
  return fileAt(path)
}

async function openSession(file: TFile): Promise<ChatSession> {
  const session = new ChatSession(ChatService.getInstance())
  await session.load(file)
  ChatService.getInstance().adoptSession(session)
  return session
}

beforeEach(() => {
  app = useVault([
    { path: NOTE_A, content: 'alpha' },
    { path: NOTE_B, content: 'beta' },
    { path: NOTE_C, content: 'gamma' },
    { path: 'Pictures/x.png', content: 'png' },
    { path: 'Scripts/tidy.js', content: '// @name tidy' },
    { path: 'Elsewhere/loose.js', content: '' },
  ])
  activeFile = null
  lastOpen = []
  ;(app as unknown as { workspace: unknown }).workspace = {
    getActiveFile: () => activeFile,
    getLastOpenFiles: () => lastOpen,
  }
  AgentRegistry.destroy()
  ChatStorage.destroy()
  ChatService.getInstance().destroy()
  AbeleConfig.getInstance().ai = {
    ...DEFAULT_AI_SETTINGS,
    enabled: true,
    agents: [],
    defaultAgentId: '',
    chatHistory: [],
    chatFolder: 'AI/Chats/{{name}}',
    scriptsFolder: 'Scripts',
  }
  AbeleConfig.getInstance().saveSettings = vi.fn(async () => {})
  AgentRegistry.getInstance().setDefault(AgentRegistry.getInstance().create({ name: 'D' }).id)
  GlobalStore.getInstance().chatLinksVersion.value = 0
  vi.spyOn(ChatService.getInstance(), 'saveTabs').mockImplementation(() => {})
  openSpy = vi.spyOn(FuzzySuggestModal.prototype, 'open').mockImplementation(() => {})
  Notice.shown.length = 0
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('from a note: picking a chat', () => {
  it('offers the chats not yet attached to it, and attaches the one chosen', async () => {
    await seedChat('Already', [{ path: NOTE_A, at: AT }])
    const trip = await seedChat('Trip')

    const done = attachChatToNote(fileAt(NOTE_A))
    const modal = opened<AiChatHistoryEntry>()
    const items = modal.getItems()
    expect(items.map((e) => modal.getItemText(e))).toEqual(['Trip'])
    modal.onChooseItem(items[0], new MouseEvent('click'))

    expect(await done).toBe(true)
    expect(linkedTo(trip.path)).toEqual([NOTE_A])
    expect(Notice.shown.at(-1)).toContain('Trip')
  })

  it('does nothing when the picker is closed without a choice', async () => {
    const trip = await seedChat('Trip')

    const done = attachChatToNote(fileAt(NOTE_A))
    opened().onClose()

    expect(await done).toBe(false)
    expect(linkedTo(trip.path)).toEqual([])
  })
})

describe('inserting a note link into the current chat', () => {
  it('inserts a selected line range while preserving the draft', async () => {
    const service = ChatService.getInstance()
    service.ensureInitialized()
    const session = service.activeSession.value!
    session.draft.value = { text: 'Existing draft', attachments: [] }
    vi.spyOn(service, 'revealSidebar').mockResolvedValue()
    const generate = vi.fn(() => '[[Notes/A#L2-L3]]')
    ;(app.metadataCache as any).fileToLinktext = vi.fn(() => 'Notes/A')
    ;(app as any).fileManager = { generateMarkdownLink: generate }
    expect(
      await attachNoteToChat(fileAt(NOTE_A), {
        text: 'Selected passage',
        lines: { from: 2, to: 3 },
      })
    ).toBe(true)
    expect(generate).toHaveBeenCalledWith(fileAt(NOTE_A), '', '#L2-L3')
    expect(service.pendingInput.value).toEqual({
      text: '[[Notes/A#L2-L3]] ',
      tabId: session.id,
      focus: true,
      append: true,
    })
    expect(session.draft.value.text).toBe('Existing draft')
    expect(session.scopeResolver.isInScope(NOTE_A)).toBe(true)
  })

  it('goes straight into the chat in front, without a picker, and grants access without attaching a card', async () => {
    const current = await seedChat('Current')
    const service = ChatService.getInstance()
    await openSession(await seedChat('Other'))
    const session = await openSession(current)
    const reveal = vi.spyOn(service, 'revealSidebar').mockResolvedValue()
    ;(app.metadataCache as any).fileToLinktext = vi.fn(() => 'Notes/A')

    expect(await attachNoteToChat(fileAt(NOTE_A))).toBe(true)

    expect(openSpy).not.toHaveBeenCalled()
    expect(service.activeSession.value?.id).toBe(session.id)
    expect(service.pendingInput.value).toEqual({
      text: '[[Notes/A]] ',
      tabId: session.id,
      focus: true,
      append: true,
    })
    expect(reveal).toHaveBeenCalled()
    expect(session.scopeResolver.isInScope(NOTE_A)).toBe(true)
    expect(linkedTo(current.path)).toEqual([])
  })

  it('keeps an unsaved chat in front rather than starting another', async () => {
    const service = ChatService.getInstance()
    service.ensureInitialized()
    const session = service.activeSession.value!
    session.draft.value = { text: 'Existing draft', attachments: [] }
    vi.spyOn(service, 'revealSidebar').mockResolvedValue()
    ;(app.metadataCache as any).fileToLinktext = vi.fn(() => 'Notes/A')

    expect(await attachNoteToChat(fileAt(NOTE_A))).toBe(true)

    expect(service.tabOrder.value).toEqual([session.id])
    expect(session.draft.value.text).toBe('Existing draft')
    expect(service.pendingInput.value?.tabId).toBe(session.id)
  })

  it('opens a new chat with the link when no chat is open', async () => {
    const service = ChatService.getInstance()
    expect(service.activeSession.value).toBeNull()
    vi.spyOn(service, 'revealSidebar').mockResolvedValue()
    ;(app.metadataCache as any).fileToLinktext = vi.fn(() => 'Notes/A')

    expect(await attachNoteToChat(fileAt(NOTE_A))).toBe(true)

    const session = service.activeSession.value!
    expect(session).not.toBeNull()
    expect(openSpy).not.toHaveBeenCalled()
    expect(service.pendingInput.value).toMatchObject({ text: '[[Notes/A]] ', tabId: session.id })
    expect(session.scopeResolver.isInScope(NOTE_A)).toBe(true)
  })
})

describe('from a note: where it is offered', () => {
  type Handler = (...args: unknown[]) => void
  const handlers = new Map<string, Handler>()
  const commands: Array<{ id: string; name: string; checkCallback: (c: boolean) => boolean }> = []

  beforeEach(() => {
    handlers.clear()
    commands.length = 0
    registerAttachChat({
      app: {
        workspace: {
          on: (name: string, fn: Handler) => handlers.set(name, fn),
          getActiveFile: () => activeFile,
        },
      },
      registerEvent: () => {},
      addCommand: (c: (typeof commands)[number]) => commands.push(c),
    } as unknown as Plugin)
  })

  it('in the file menu of a note — the explorer, a tab header, "more options"', () => {
    const menu = new Menu()
    handlers.get('file-menu')!(menu, fileAt(NOTE_A), 'more-options')

    expect(titles(menu)).toEqual([ATTACH_CHAT_TITLE])
  })

  it('not for a folder, a picture, or while the agent is off', () => {
    const folder = new Menu()
    handlers.get('file-menu')!(folder, new TFolder(), 'file-explorer-context-menu')
    const picture = new Menu()
    handlers.get('file-menu')!(picture, fileAt('Pictures/x.png'), 'file-explorer-context-menu')
    AbeleConfig.getInstance().ai.enabled = false
    const off = new Menu()
    handlers.get('file-menu')!(off, fileAt(NOTE_A), 'more-options')

    expect([titles(folder), titles(picture), titles(off)]).toEqual([[], [], []])
  })

  it('in the file menu of a script, and not of any other .js', () => {
    const script = new Menu()
    handlers.get('file-menu')!(script, fileAt('Scripts/tidy.js'), 'more-options')
    const loose = new Menu()
    handlers.get('file-menu')!(loose, fileAt('Elsewhere/loose.js'), 'more-options')

    expect([titles(script), titles(loose)]).toEqual([[ATTACH_CHAT_TITLE], []])
  })

  it('as a command for the script in front', () => {
    const command = commands.find((c) => c.id === 'attach-chat-to-current-note')!
    activeFile = fileAt('Scripts/tidy.js')
    expect(command.checkCallback(true)).toBe(true)
  })

  it('as a command for the note in front', () => {
    const command = commands.find((c) => c.id === 'attach-chat-to-current-note')!
    expect(command.checkCallback(true)).toBe(false)

    activeFile = fileAt(NOTE_A)
    expect(command.checkCallback(true)).toBe(true)
    command.checkCallback(false)
    expect(openSpy).toHaveBeenCalled()
  })
})

describe('from a chat: the menu behind the link button', () => {
  it('offers the note in front first, then any note', async () => {
    const session = await openSession(await seedChat('Trip'))
    activeFile = fileAt(NOTE_A)

    expect(titles(chatNotesMenu(session))).toEqual(['Attach to A', 'Attach to a note…'])
  })

  it('attaches to the script in front', async () => {
    const session = await openSession(await seedChat('Trip'))
    activeFile = fileAt('Scripts/tidy.js')

    const item = chatNotesMenu(session).items.find((i) => i.title === 'Attach to tidy')
    expect(item).toBeDefined()
  })

  it('attaches to the note in front', async () => {
    const file = await seedChat('Trip')
    const session = await openSession(file)
    activeFile = fileAt(NOTE_A)

    chatNotesMenu(session).items[0].handler!()

    await vi.waitFor(() => expect(linkedTo(file.path)).toEqual([NOTE_A]))
    expect(session.touched.value.map((n) => n.path)).toEqual([NOTE_A])
  })

  it('lists the notes it is attached to, to detach one', async () => {
    const file = await seedChat('Trip', [
      { path: NOTE_A, at: AT },
      { path: NOTE_B, at: AT },
    ])
    const session = await openSession(file)
    activeFile = fileAt(NOTE_A)

    const menu = chatNotesMenu(session)
    // The note in front is already attached: offering it again would be a no-op.
    expect(titles(menu)).toEqual(['Attach to a note…', 'Detach from A', 'Detach from B'])

    menu.items[2].handler!()
    await vi.waitFor(() => expect(linkedTo(file.path)).toEqual([NOTE_A]))
  })

  it('picks another note, without the ones already attached', async () => {
    const file = await seedChat('Trip', [{ path: NOTE_B, at: AT }])
    const session = await openSession(file)
    activeFile = fileAt(NOTE_A)

    chatNotesMenu(session).items[1].handler!()
    const modal = opened<TFile>()
    const items = modal.getItems()
    expect(items.map((f) => f.path)).toEqual([NOTE_A, NOTE_C])
    modal.onChooseItem(items[1], new MouseEvent('click'))

    await vi.waitFor(() => expect(linkedTo(file.path)).toEqual([NOTE_B, NOTE_C]))
  })

  it('is empty for a chat that has not been saved yet', () => {
    const session = new ChatSession(ChatService.getInstance())

    expect(titles(chatNotesMenu(session))).toEqual([])
  })
})

describe('the note picker', () => {
  it('lists the note in front, then the ones opened lately, then the rest — notes only', () => {
    lastOpen = [NOTE_C, 'Pictures/x.png', 'Gone.md']

    void pickNote(app as never, { first: NOTE_B })
    const modal = opened<TFile>()

    expect(modal.getItems().map((f) => modal.getItemText(f))).toEqual([
      'Notes/B',
      'Notes/C',
      'Notes/A',
    ])
  })
})

it('retries a saved background marker whose turn never started', async () => {
  const marker = {
    id: 'background-wake-1',
    sessionMark: { kind: 'notice', taskWake: { sequences: [1], started: false } },
  }
  const sendMessage = vi.fn(async () => {
    marker.sessionMark.taskWake.started = true
  })
  const fixture = {
    delegationParentId: 'owner',
    ownsBackgroundBranch: () => true,
    findMessage: ChatSession.prototype.findMessage,
    allChatMessages: [marker],
    backgroundMessages: ChatSession.prototype['backgroundMessages'],
    backgroundWakeChecks: new WeakMap(),
    fileTriggerOwnerId: 'owner',
    resolveModel: () => ({}),
    saveForRelease: async () => {},
    admitAutomaticWake: async (run: (wake: object) => Promise<boolean>) => run({}),
    sendMessage,
  }
  const wake = () =>
    ChatSession.prototype.wakeForBackgroundTasks.call(
      fixture as unknown as ChatSession,
      'owner',
      { id: '1', sequences: [1] },
      () => true
    )
  expect(await wake()).toBe(true)
  expect(sendMessage).toHaveBeenCalledOnce()
  expect(await wake()).toBe(true)
  expect(sendMessage).toHaveBeenCalledOnce()
})

it.each([5, 37, 91])(
  'does not acknowledge a background marker on a reopened sibling branch (%i)',
  async (seed) => {
    const marker = {
      id: `background-wake-${seed}`,
      sessionMark: { kind: 'notice', taskWake: { sequences: [seed], started: true } },
    }
    const sendMessage = vi.fn(async () => {})
    const fixture = {
      delegationParentId: 'owner',
      ownsBackgroundBranch: () => false,
      allChatMessages: [marker],
      backgroundMessages: ChatSession.prototype['backgroundMessages'],
      backgroundWakeChecks: new WeakMap(),
      fileTriggerOwnerId: 'owner',
      resolveModel: () => ({}),
      saveForRelease: async () => {},
      admitAutomaticWake: async (run: (wake: object) => Promise<boolean>) => run({}),
      sendMessage,
    }
    expect(
      await ChatSession.prototype.wakeForBackgroundTasks.call(
        fixture as unknown as ChatSession,
        'owner',
        { id: String(seed), sequences: [seed] },
        () => true
      )
    ).toBe(false)
    expect(sendMessage).toHaveBeenCalledOnce()
  }
)

it.each([13, 77, 319])('loads a paged launch ancestry after reopening (%i)', async (seed) => {
  const ancestry = [{ id: 'anchor' }, { id: 'leaf', parentId: 'anchor' }]
  const visible = seed % 3 === 0 ? [] : ancestry.slice(1)
  const chat = {
    displayPages: { some: 'page' },
    ensureModelHistory: ChatSession.prototype['ensureModelHistory'],
    allChatMessages: visible,
    activeLeafId: 'leaf',
    ensureCompleteHistory: vi.fn(async () => {
      chat.allChatMessages = ancestry
    }),
  }
  const session = chat as unknown as ChatSession
  expect(ChatSession.prototype.ownsBackgroundBranch.call(session, 'anchor')).toBe(false)
  await ChatSession.prototype.prepareBackgroundBranch.call(session)
  expect(ChatSession.prototype.ownsBackgroundBranch.call(session, 'anchor')).toBe(true)
  expect(chat.ensureCompleteHistory).toHaveBeenCalledOnce()
})

it('requires a saved completion for external events even if the turn started', async () => {
  const taskWake = { sequences: [1], started: true, completed: false }
  const sendMessage = vi.fn(async () => {})
  const fixture = {
    delegationParentId: 'owner',
    ownsBackgroundBranch: () => true,
    allChatMessages: [{ id: 'background-wake-sample', sessionMark: { kind: 'notice', taskWake } }],
    backgroundMessages: ChatSession.prototype['backgroundMessages'],
    backgroundWakeChecks: new WeakMap(),
    fileTriggerOwnerId: 'owner',
    resolveModel: () => ({}),
    saveForRelease: async () => {},
    admitAutomaticWake: async (run: (wake: object) => Promise<boolean>) => run({}),
    sendMessage,
  }
  const wake = () =>
    ChatSession.prototype.wakeForBackgroundTasks.call(
      fixture as unknown as ChatSession,
      'owner',
      { id: 'sample', sequences: [1], external: [{ id: 'one', data: 'sample' }] },
      () => true
    )
  expect(await wake()).toBe(false)
  expect(sendMessage).toHaveBeenCalledOnce()
  taskWake.completed = true
  expect(await wake()).toBe(true)
  expect(sendMessage).toHaveBeenCalledOnce()
})

it('persists listener completion when the final answer follows a tool approval', async () => {
  const file = await seedChat('Sample approval')
  const session = await openSession(file)
  const owner = await session.ensureDelegationParentId()
  const internals = session as unknown as {
    resolveModel(): object
    turnAborted: boolean
    runAgentLoop(auto: boolean, started: () => Promise<void>): Promise<void>
    processAllPendingToolCalls(): Promise<void>
    checkAnswer(): Promise<void>
    afterTurn(): Promise<void>
    allInternalMessages: unknown[]
  }
  vi.spyOn(internals, 'resolveModel').mockReturnValue({})
  vi.spyOn(internals, 'checkAnswer').mockResolvedValue()
  vi.spyOn(internals, 'afterTurn').mockResolvedValue()
  vi.spyOn(internals, 'runAgentLoop').mockImplementation(async (_, started) => {
    internals.turnAborted = false
    await started()
    session.pendingToolCalls.value = [
      { id: 'sample-call', type: 'toolCall', name: 'fetch', arguments: {} },
    ]
  })
  const batch = { id: 'sample-page', sequences: [1], external: [{ id: 'one', data: 'hello' }] }
  expect(await session.wakeForBackgroundTasks(owner, batch, () => true)).toBe(false)
  vi.spyOn(internals, 'processAllPendingToolCalls').mockImplementation(async () => {
    session.pendingToolCalls.value = []
    internals.allInternalMessages.push({
      role: 'assistant',
      content: [{ type: 'text', text: 'done' }],
      stopReason: 'stop',
      timestamp: 2,
    })
  })
  expect(session.isAutomaticTurn).toBe(true)
  session.applyCompactSummary('Sample summary', [
    { role: 'user', chatMessageId: 'image-tool', content: 'image', timestamp: 1 },
  ])
  await session.approveToolCall()
  expect(internals.processAllPendingToolCalls).toHaveBeenCalledOnce()
  const saved = parseChat(await app.vault.read(file))
  expect(saved.messages.find((m) => m.sessionMark?.taskWake)?.sessionMark?.taskWake).toMatchObject({
    external: true,
    completed: true,
  })
  expect(await session.wakeForBackgroundTasks(owner, batch, () => true)).toBe(true)
  expect(internals.runAgentLoop).toHaveBeenCalledOnce()
})

it('loads a listener without adding a tab and reuses the same session when opened', async () => {
  const service = ChatService.getInstance()
  const file = await seedChat('Sample listener')
  const tabs = [...service.tabOrder.value]
  const session = await service.loadListenerChat(file)
  expect(session?.currentChatFile.value).toBe(file)
  expect(service.tabOrder.value).toEqual(tabs)
  await service.openChatFile(file)
  expect(service.activeSession.value).toBe(session)
  await session!.saveForRelease()
})

it('keeps a closed listener stopped on startup and delivers its saved items after Start', async () => {
  const { IDBFactory } = await import('fake-indexeddb')
  const {
    startVaultBackgroundCommands,
    vaultBackgroundCommands,
    hasRunningListener,
    restartListener,
  } = await import('@/automations/VaultBackgroundCommands')
  const { ListenerHttpError } = await import('@/automations/runListener')
  const { ScriptService } = await import('@/scripting/ScriptService')
  vi.stubGlobal('indexedDB', new IDBFactory())
  Object.assign(app.workspace, { containerEl: document.body })
  const service = ChatService.getInstance()
  const file = await seedChat('Closed inbox')
  const session = await openSession(file)
  const chat = await session.ensureDelegationParentId()
  await session.saveForRelease()
  await service.closeTab(session.id)
  vi.spyOn(ChatSession.prototype, 'getToolMode').mockReturnValue('auto')
  const wake = vi.spyOn(ChatSession.prototype, 'wakeForBackgroundTasks').mockResolvedValue(false)
  const execute = vi.fn(async () => {
    throw new ListenerHttpError(503)
  })
  vi.spyOn(ScriptService, 'getInstance').mockReturnValue({
    get: () => true,
    getEnabledToolScripts: () => [{ path: 'sample.js', hash: 'approved' }],
    execute,
  } as unknown as ReturnType<typeof ScriptService.getInstance>)
  const start = () => startVaultBackgroundCommands(GlobalStore.getInstance().app)
  let stop = start()
  try {
    const tasks = vaultBackgroundCommands()
    await tasks.registerListener(
      'sample',
      chat,
      {
        path: file.path,
        node: '',
        nodeIdentity: '',
        stream: '',
        scriptTool: 'script_sample',
        branchAnchor: 'm1',
      },
      { script: 'sample.js', revision: 'approved', params: {}, device: 'desktop' }
    )
    await tasks.receivePage('sample', undefined, {
      cursor: '1',
      more: false,
      items: [{ id: 'one', data: 'sample' }],
    })
    const openFile = await seedChat('Open inbox')
    const openChat = await (await openSession(openFile)).ensureDelegationParentId()
    const { command, listener } = (await tasks.commands())[0]
    await tasks.registerListener(
      'open',
      openChat,
      { ...command!, path: openFile.path },
      {
        script: listener!.script,
        revision: listener!.revision,
        params: {},
        device: 'desktop',
      }
    )
    stop()
    const app = GlobalStore.getInstance().app
    app.saveLocalStorage('abele-agent-tabs', {
      tabs: [{ chatFilePath: null }, { chatFilePath: openFile.path }],
      activeIndex: 0,
    })
    expect(service.savedBackgroundChatPaths()).toEqual(new Set([openFile.path]))
    let ready = false
    const noticeCount = Notice.shown.length
    stop = startVaultBackgroundCommands(app, () => ready)
    await service.restoreTabs()
    const tabs = [...service.tabOrder.value]
    const blocked = await service.loadListenerChat(await seedChat('Unwritable inbox'))
    const save = vi.spyOn(blocked!, 'saveForRelease').mockRejectedValue(new Error('File replaced'))
    ready = true
    await vi.waitFor(
      async () => {
        expect((await vaultBackgroundCommands().commands(chat))[0]).toMatchObject({
          observedState: 'paused',
          pendingCount: 1,
          listener: { autoStart: false, received: '1' },
        })
      },
      { timeout: 5000 }
    )
    await vi.waitFor(() => expect(hasRunningListener(openChat)).toBe(true), { timeout: 5000 })
    expect(service.tabOrder.value).toEqual(tabs)
    expect(Notice.shown).toHaveLength(noticeCount)
    expect(wake).not.toHaveBeenCalled()
    expect(hasRunningListener(chat)).toBe(false)
    await service.openChatFile(file)
    expect(hasRunningListener(chat)).toBe(false)
    await restartListener('sample')
    await vi.waitFor(() => expect(wake).toHaveBeenCalled(), { timeout: 5000 })
    expect((await vaultBackgroundCommands().commands(chat))[0].observedState).toBe(
      'listener_offline'
    )
    expect(save).toHaveBeenCalled()
    const reopened = service.getSessionByFile(file.path)
    expect(blocked?.isDestroyed).toBe(false)
    save.mockRestore()
    await vi.waitFor(() => expect(blocked?.isDestroyed).toBe(true), { timeout: 3500 })
    await service.closeTab(reopened!.id)
    expect(reopened?.isDestroyed).toBe(true)
    expect(hasRunningListener(chat)).toBe(false)
  } finally {
    stop()
    vi.unstubAllGlobals()
  }
}, 12000)

it('counts hidden chats against capacity when they become visible', async () => {
  const chats = ChatService.getInstance()
  const file = await seedChat('Silent inbox')
  const hidden = await chats.loadListenerChat(file)
  vi.spyOn(chats, 'canCreateTab', 'get').mockReturnValue(false)
  await chats.openChatFile(file)
  expect(chats.tabOrder.value).not.toContain(hidden!.id)
  expect(chats.hasRoomFor(hidden!)).toBe(false)
  expect(chats.reserveTab(hidden!)).toBeNull()
  expect(chats.adoptSession(hidden!)).toBe(false)
})
it('saves listener completion even if polling detaches during the answer', async () => {
  const session = await openSession(await seedChat('Offline inbox'))
  const owner = await session.ensureDelegationParentId()
  let attached = true
  const internals = session as unknown as {
    resolveModel(): object
    turnAborted: boolean
    runAgentLoop(auto: boolean, start: () => Promise<void>): Promise<void>
    allInternalMessages: unknown[]
    afterTurn(): Promise<void>
    checkAnswer(): Promise<void>
  }
  vi.spyOn(internals, 'resolveModel').mockReturnValue({})
  vi.spyOn(internals, 'afterTurn').mockResolvedValue()
  vi.spyOn(internals, 'checkAnswer').mockResolvedValue()
  vi.spyOn(internals, 'runAgentLoop').mockImplementation(async (_, start) => {
    internals.turnAborted = false
    await start()
    attached = false
    internals.allInternalMessages.push({
      role: 'assistant',
      content: [{ type: 'text', text: 'done' }],
      stopReason: 'stop',
      timestamp: 2,
    })
  })
  const batch = { id: 'offline', sequences: [1], external: [{ id: 'one', data: 'sample' }] }
  expect(await session.wakeForBackgroundTasks(owner, batch, () => attached)).toBe(true)
  expect(await session.wakeForBackgroundTasks(owner, batch, () => true)).toBe(true)
  expect(internals.runAgentLoop).toHaveBeenCalledOnce()
})

it('requires a new listener approval when the script changed while waiting', async () => {
  const session = await openSession(await seedChat('Review script'))
  const { ScriptService } = await import('@/scripting/ScriptService')
  vi.spyOn(ScriptService, 'getInstance').mockReturnValue({
    refreshForReview: async () => {},
    getEnabledToolScripts: () => [
      { path: 'sample.js', hash: 'new', source: 'return true', meta: { name: 'Sample' } },
    ],
  } as unknown as ReturnType<typeof ScriptService.getInstance>)
  const args = { action: 'start_listener', script: 'script_sample' }
  session.pendingToolCalls.value = [
    { type: 'toolCall', id: 'sample', name: 'manage_background_tasks', arguments: args },
  ]
  session.listenerReview.value = {
    call: 'sample',
    path: 'sample.js',
    revision: 'old',
    changed: false,
  }
  const internals = session as unknown as {
    processAllPendingToolCalls(): Promise<void>
    checkAnswer(): Promise<void>
  }
  const process = vi.spyOn(internals, 'processAllPendingToolCalls').mockResolvedValue()
  vi.spyOn(internals, 'checkAnswer').mockResolvedValue()
  await session.approveToolCall()
  expect(process).not.toHaveBeenCalled()
  expect(session.listenerReview.value).toMatchObject({ revision: 'new', changed: true })
  expect(session.pendingToolCalls.value).toHaveLength(1)
  await session.approveToolCall()
  expect(process).toHaveBeenCalledWith(
    expect.objectContaining({ listenerPath: 'sample.js', listenerRevision: 'new' })
  )
  await session.saveForRelease()
})

it.each(['sidebar', 'tab'])(
  'protects a reopening listener session through %s presentation',
  async (entry) => {
    const service = ChatService.getInstance()
    const file = await seedChat('Reopening inbox')
    const session = (await service.loadListenerChat(file))!
    let resume!: () => void
    const gate = new Promise<void>((resolve) => {
      resume = resolve
    })
    const reconcile = vi.spyOn(session, 'reconcileForSelectionReturn').mockReturnValue(gate)
    const opening =
      entry === 'sidebar'
        ? service.openChatFile(file)
        : service.openChatInTab(service.createTab(), file)
    try {
      expect(reconcile).toHaveBeenCalled()
      await service.releaseIdleListeners(() => false)
      expect(session.isDestroyed).toBe(false)
    } finally {
      resume()
      await opening
    }
    expect(service.activeSession.value).toBe(session)
  }
)
