import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { ChatStorage } from '@/ai/ChatStorage'
import { ChatService } from '@/ai/ChatService'
import { AgentRegistry } from '@/ai/agents/AgentRegistry'
import { AbeleConfig } from '@/services/AbeleConfig'
import { DEFAULT_AI_SETTINGS, type ChatMessage } from '@/ai/types'
import { chatsOf } from '@/chats/chatTree'
import { useVault } from '../helpers/testEnv'
import type { NodeChatPresenter } from '@/node/NodeChatPresenter'
import { GlobalStore } from '@/stores/GlobalStore'
import { parseChat, serializeChat } from '@/ai/ChatLog'
import { Notice, TFile } from 'obsidian'
import { NodeService } from '@/node/NodeService'
import * as dialogs from '@/components/obsidian/dialogs'
import { RunStorage } from '@/ai/RunStorage'
import { nodeCardPlacement } from '@/node/cardPlacement'

it('does not rescan ordinary archived messages when drawing navigation and node cards', () => {
  const app = useVault([{ path: 'SampleChats/Long.abchat', content: '' }])
  const id = service.createTab()
  const session = service.getSession(id)!
  session.currentChatFile.value = app.vault.getAbstractFileByPath(
    'SampleChats/Long.abchat'
  ) as TFile
  const fixture = session as unknown as {
    appendChatMessage(message: ChatMessage): void
    nodeCardIndices?: readonly number[]
  }
  let helperReads = 0,
    nodeReads = 0
  for (let index = 0; index < 25000; index++)
    fixture.appendChatMessage({
      id: `sample-${index}`,
      role: 'tool-call',
      content: '',
      timestamp: index,
      get subAgentRun() {
        helperReads++
        return undefined
      },
      get toolName() {
        nodeReads++
        return 'node_read'
      },
    })
  session.updateVisibleMessages()
  helperReads = nodeReads = 0
  expect(chatsOf(service.tree.root.value).some((chat) => chat.id === id)).toBe(true)
  expect(nodeCardPlacement([], session.messages.value, undefined, fixture.nodeCardIndices)).toEqual(
    {}
  )
  expect({ helperReads, nodeReads }).toEqual({ helperReads: 0, nodeReads: 0 })
})

it('keeps the pane structure stable through token bursts without reading the open file', async () => {
  const app = useVault([{ path: 'SampleChats/Open.abchat', content: '' }])
  const id = service.createTab()
  const session = service.getSession(id)!
  session.currentChatFile.value = app.vault.getAbstractFileByPath(
    'SampleChats/Open.abchat'
  ) as TFile
  await service.folders.waitForInitialLoad()
  const checkpoint = vi.spyOn(ChatStorage.getInstance(), 'navigationCheckpoint')
  const history = vi
    .spyOn(ChatStorage.getInstance(), 'refreshHistory')
    .mockResolvedValue([
      { path: 'SampleChats/Open.abchat', title: 'Sample open chat', created: '' },
    ])
  try {
    await service.tree.refresh(false)
    expect(history).not.toHaveBeenCalled()
    await service.tree.refresh(true)
    expect(checkpoint).not.toHaveBeenCalled()
    session.isStreaming.value = true
    const before = service.tree.paneRoot.value
    for (let i = 0; i < 100; i++) {
      session.streamingContent.value += 'sample '
      expect(service.tree.paneRoot.value).toBe(before)
    }
  } finally {
    session.isStreaming.value = false
    history.mockRestore()
    checkpoint.mockRestore()
  }
})

it('records explicitly reopening the selected chat as a new reveal request', () => {
  useVault([])
  const id = service.createTab()
  const tree = service.tree
  const before = tree.selectionVersion.value
  service.switchTab(id)
  expect(tree.selectionVersion.value).toBeGreaterThan(before)
})

it('does not request a reveal for restored or fallback selections', () => {
  const first = service.createTab()
  const second = service.createTab()
  const tree = service.tree
  service.activeTabId.value = first
  expect(tree.selectionVersion.value).toBe(0)
  service.switchTab(second)
  const selected = tree.selectionVersion.value
  service.activeTabId.value = first
  expect(tree.selectionVersion.value).toBe(selected)
})

it('does not replay a helper reveal when a fallback tab becomes active', async () => {
  const parent = service.createTab()
  const tree = service.tree
  const load = vi.spyOn(RunStorage.getInstance(), 'load').mockResolvedValue({
    type: 'abele-run',
    runId: 'sample-fold-run',
    agentId: 'sample-agent',
    agentName: 'Sample helper',
    parentChat: parent,
    parentToolCallId: 'sample-call',
    task: 'Sample task',
    created: '2099-01-01T00:00:00Z',
    status: 'done',
    depth: 1,
    branches: [],
  })
  try {
    await service.openRun('sample-fold-run')
    service.switchTab('run:sample-fold-run')
    const selected = tree.selectionVersion.value
    service.activeTabId.value = parent
    expect(tree.selectionVersion.value).toBe(selected)
  } finally {
    load.mockRestore()
  }
})

it('shows times for loaded, unloaded and closed chats without loading their sessions', () => {
  const app = useVault(
    ['AI/Chats/loaded.abchat', 'AI/Chats/unloaded.abchat', 'AI/Chats/closed.abchat'].map(
      (path) => ({ path, content: '' })
    )
  )
  const paths = app.vault.getFiles().map((file) => file.path)
  const ids = paths.slice(0, 2).map((path) => {
    const id = service.createTab()
    service.getSession(id)!.currentChatFile.value = app.vault.getAbstractFileByPath(path) as TFile
    return id
  })
  const loaded = service.getSession(ids[0])! as unknown as {
    appendChatMessage(message: ChatMessage): void
    updateVisibleMessages(): void
  }
  loaded.appendChatMessage({
    id: 'sample-latest',
    role: 'user',
    content: 'Sample',
    timestamp: 9000,
  })
  loaded.updateVisibleMessages()
  AbeleConfig.getInstance().ai.chatHistory = paths.map((path, i) => ({
    path,
    title: path,
    created: '',
    lastMessageAt: 1000 + i,
  }))
  const tree = service.tree
  const rows = chatsOf(tree.root.value)
  expect(ids.map((id) => rows.find((row) => row.id === id)?.at)).toEqual([9000, 1001])
  expect(rows.find((row) => row.id === paths[2])?.at).toBe(1002)
})

it('uses file modification time when the index has no last-message time', () => {
  const app = useVault([{ path: 'AI/Chats/sample.abchat', content: '' }])
  const file = app.vault.getFiles()[0]
  AbeleConfig.getInstance().ai.chatHistory = [{ path: file.path, title: 'Sample', created: '' }]
  const read = vi.spyOn(app.vault, 'cachedRead')
  expect(chatsOf(service.tree.root.value)[0].at).toBe(file.stat.mtime)
  expect(read).not.toHaveBeenCalled()
})

it('reads conversation time from a legacy index entry instead of a move timestamp', async () => {
  const path = 'AI/Chats/sample.abchat'
  useVault([
    {
      path,
      content: serializeChat({
        metadata: {
          type: 'abele-chat',
          title: 'Sample',
          created: '2025-01-01',
          providerId: '',
          modelId: '',
        },
        messages: [
          { id: 'sample-message', role: 'user', content: 'Sample question', timestamp: 1234 },
        ],
        internalMessages: [],
      }),
    },
  ])
  AbeleConfig.getInstance().ai.chatHistory = [{ path, title: 'Sample', created: '' }]
  await service.tree.refresh()
  expect(chatsOf(service.tree.root.value).find((entry) => entry.id === path)?.at).toBe(1234)
})

it('discovers a nested discussion when its live tab closes before history indexes it', async () => {
  const app = GlobalStore.getInstance().app
  Object.assign(app.workspace, { iterateAllLeaves: () => {} })
  const parentId = service.createTab()
  const parent = service.getSession(parentId)!
  await parent.createInDirectory(service.folders.path(''))
  const parentPath = parent.currentChatFile.value!.path
  const childId = service.createTab()
  const child = service.getSession(childId)!
  child.anchor.value = { note: parentPath, message: 'sample-message', quote: 'Sample text' }
  await child.createInDirectory(service.folders.path(''))
  const childPath = child.currentChatFile.value!.path
  const tree = service.tree
  AbeleConfig.getInstance().ai.chatHistory = AbeleConfig.getInstance().ai.chatHistory.filter(
    (entry) => entry.path !== childPath
  )
  await service.closeTab(childId)
  expect(service.getSession(childId)).toBeNull()
  await vi.waitFor(() => {
    const root = tree.root.value
    const parentRow = chatsOf(root).find((entry) => entry.id === parentId)
    expect(
      parentRow?.children?.some((entry) => entry.kind === 'chat' && entry.id === childPath)
    ).toBe(true)
  })
  expect(app.vault.getAbstractFileByPath(childPath)).toBeInstanceOf(TFile)
})

let service: ChatService
it('adds a space-number suffix on a title clash and retains the manual title on reopening', async () => {
  const app = GlobalStore.getInstance().app
  const id = service.createTab()
  const session = service.getSession(id)!
  await session.createInDirectory(service.folders.path(''))
  const file = session.currentChatFile.value!
  const parent = file.path.slice(0, file.path.lastIndexOf('/'))
  await app.vault.create(`${parent}/Chosen name.abchat`, await app.vault.read(file))
  service.tree.rename(id)
  expect(service.tree.renaming.value).toEqual({ kind: 'chat', id })
  service.tree.rename(id, 'Chosen name')
  await vi.waitFor(() => expect(file.path).toBe(`${parent}/Chosen name 2.abchat`))
  await service.closeTab(id)
  await service.openChatFile(file)
  expect(service.getSessionByFile(file.path)?.manualTitle.value).toBe(true)
  expect(service.getSessionByFile(file.path)?.chatTitle.value).toBe('Chosen name')
})

it('renames a closed legacy chat and respects a filename template without a title', async () => {
  const path = 'AI/Chats/fixed.abchat'
  const app = useVault([
    {
      path,
      content: serializeChat({
        metadata: { type: 'abele-chat', title: 'Old', created: '', providerId: '', modelId: '' },
        messages: [],
        internalMessages: [],
      }),
    },
  ])
  AbeleConfig.getInstance().ai.chatFolder = 'AI/Chats/fixed'
  service.tree.rename(path, 'Chosen name')
  const file = app.vault.getAbstractFileByPath(path) as TFile
  await vi.waitFor(async () =>
    expect(parseChat(await app.vault.read(file)).metadata?.title).toBe('Chosen name')
  )
  expect(parseChat(await app.vault.read(file)).metadata?.manualTitle).toBe(true)
  expect(file.path).toBe(path)
})

it.each(['chat', 'comment'] as const)(
  'keeps identity-based discussion filenames when renaming a %s',
  async (kind) => {
    const path = 'AI/Comments/sample-discussion.abchat'
    const app = useVault([
      {
        path,
        content: serializeChat({
          metadata: {
            type: 'abele-chat',
            title: 'Old',
            created: '',
            providerId: '',
            modelId: '',
            kind,
            commentId: 'sample-discussion',
            commentLocation: path,
          },
          messages: [],
          internalMessages: [],
        }),
      },
    ])
    const file = app.vault.getAbstractFileByPath(path) as TFile
    const rename = vi.spyOn(app.fileManager, 'renameFile')
    service.tree.rename(path, 'Chosen discussion name')
    await vi.waitFor(async () =>
      expect(parseChat(await app.vault.read(file)).metadata?.manualTitle).toBe(true)
    )
    await service.tree.refresh()
    expect(file.path).toBe(path)
    expect(rename).not.toHaveBeenCalled()
  }
)
it('places fresh empty chats ahead of older chats and folders', async () => {
  await service.folders.create('', 'Collection')
  const old = service.createTab()
  const fresh = service.createTab()
  expect(
    service.tree.root.value.map((entry) => (entry.kind === 'chat' ? entry.id : entry.path))
  ).toEqual([fresh, old, 'Collection'])
})

it('hides a folder by closing its chats', async () => {
  await service.folders.create('', 'Collection')
  const id = service.createTab()
  await service.folders.move(id, 'Collection')
  const close = vi.spyOn(service, 'closeTab')
  service.tree.hideFolder('Collection')
  await vi.waitFor(() => expect(service.folders.isHidden('Collection')).toBe(true))
  expect(close).toHaveBeenCalledWith(id)
})

it('hides an already closed folder without closing another chat', async () => {
  await service.folders.create('', 'Collection')
  const active = service.createTab()
  const close = vi.spyOn(service, 'closeTab')
  service.tree.hideFolder('Collection')
  await vi.waitFor(() => expect(service.folders.isHidden('Collection')).toBe(true))
  expect(close).not.toHaveBeenCalled()
  expect(service.activeTabId.value).toBe(active)
  service.tree.showFolder('Collection')
  await vi.waitFor(() => expect(service.folders.isHidden('Collection')).toBe(false))
})

it('puts a chat created inside a hidden folder first and reveals the folder', async () => {
  await service.folders.create('', 'Collection')
  const old = service.createTab()
  await service.folders.move(old, 'Collection')
  await service.folders.setHidden('Collection', true)
  service.tree.newChat('Collection')
  await vi.waitFor(() => expect(service.folders.isHidden('Collection')).toBe(false))
  const folder = service.tree.root.value.find((entry) => entry.kind === 'folder')!
  expect(folder.children?.map((entry) => entry.kind === 'chat' && entry.id)).toEqual([
    service.activeTabId.value,
    old,
  ])
})

it('creates a top-level chat without requiring a folder catalog write', async () => {
  const move = vi.spyOn(service.folders, 'move')
  service.tree.newChat('')
  await vi.waitFor(() => expect(service.tabOrder.value).toHaveLength(1))
  expect(move).not.toHaveBeenCalled()
})
beforeEach(() => {
  useVault([])
  AgentRegistry.destroy()
  AbeleConfig.getInstance().ai = {
    ...DEFAULT_AI_SETTINGS,
    enabled: true,
    agents: [],
    chatHistory: [],
  }
  service = ChatService.getInstance()
})
afterEach(() => service.destroy())

it('keeps an untitled saved conversation title stable as the clock advances', () => {
  vi.useFakeTimers()
  try {
    vi.setSystemTime(new Date('2025-01-01T10:00:00Z'))
    const id = service.createTab()
    const session = service.getSession(id)! as unknown as {
      snapshot(): { metadata: { title: string } }
    }
    const title = session.snapshot().metadata.title
    vi.setSystemTime(new Date('2025-01-01T11:00:00Z'))
    expect(session.snapshot().metadata.title).toBe(title)
  } finally {
    vi.useRealTimers()
  }
})

it('moves a closed node reference into a folder and persists its placement', async () => {
  await service.folders.create('', 'Projects')
  const reference = {
    kind: 'node-session' as const,
    nodeId: 'sample-node',
    registrationId: 'sample-registration',
    sessionId: 'sample-session',
    title: 'Sample node',
  }
  const id = 'node:sample-registration:sample-session'
  service.closedNodeChats.value = [{ reference, at: 100 }]
  service.tree.move(id, 'Projects')
  await vi.waitFor(() => {
    const folder = service.tree.root.value.find(
      (entry) => entry.kind === 'folder' && entry.path === 'Projects'
    )
    expect(folder?.children?.some((entry) => entry.kind === 'chat' && entry.id === id)).toBe(true)
  })
  // Node placement lives in the synced folder catalog, not in device-local tab state.
  const catalog = async () => {
    const app = GlobalStore.getInstance().app
    const file = app.vault.getAbstractFileByPath(`${service.folders.path('')}/_folders.abelechats`)
    return JSON.parse(await app.vault.read(file as TFile)) as {
      folders: { id: string; name: string }[]
      nodes: Record<string, string | null>
    }
  }
  const stored = await catalog()
  expect(stored.nodes[id]).toBe(stored.folders.find((folder) => folder.name === 'Projects')?.id)
  expect(
    GlobalStore.getInstance().app.loadLocalStorage('abele-agent-tabs') ?? {}
  ).not.toHaveProperty('nodeFolders')
  await service.folders.rename('Projects', 'Renamed')
  expect(service.folders.folderOf(id)).toBe('Renamed')
  // Deleting a folder never deletes chats: the node chat returns to the parent (root here).
  await service.folders.remove('Renamed')
  expect(service.folders.paths).not.toContain('Renamed')
  expect(service.folders.folderOf(id)).toBe('')
  expect(service.closedNodeChats.value.map((entry) => entry.reference)).toEqual([reference])
})

it('renames and deletes a closed node session through its own node while retaining folder files', async () => {
  const reference = {
    kind: 'node-session' as const,
    nodeId: 'sample-node',
    registrationId: 'sample-registration',
    sessionId: 'sample-session',
    title: 'Sample node',
  }
  const id = 'node:sample-registration:sample-session'
  const client = { renameSession: vi.fn(async () => ({})), deleteSession: vi.fn(async () => ({})) }
  const nodes = vi.spyOn(NodeService, 'getInstance').mockReturnValue({
    nodes: ref([{ id: reference.registrationId, expectedNodeId: reference.nodeId }]),
    connection: () => ({ client }),
  } as never)
  try {
    service.closedNodeChats.value = [{ reference, at: 100 }]
    service.tree.rename(id, 'Renamed sample')
    await vi.waitFor(() =>
      expect(service.closedNodeChats.value[0].reference.title).toBe('Renamed sample')
    )
    expect(client.renameSession).toHaveBeenCalledWith(reference.sessionId, 'Renamed sample')
    await service.folders.create('', 'Projects')
    await service.folders.move(id, 'Projects')
    expect(service.folders.folderOf(id)).toBe('Projects')
    service.tree.delete(id)
    await vi.waitFor(() => expect(service.closedNodeChats.value).toEqual([]))
    expect(client.deleteSession).toHaveBeenCalledWith(reference.sessionId)
    await vi.waitFor(() => expect(service.folders.membershipOf(id)).toBeUndefined())
  } finally {
    nodes.mockRestore()
  }
})

it('retains helper runs beneath a closed parent and reopens them through the run service', async () => {
  await service.folders.create('', 'Projects')
  const id = service.createTab()
  const parent = service.getSession(id)!
  await service.folders.move(id, 'Projects')
  await parent.createInDirectory(service.folders.path(''))
  const fixture = parent as unknown as {
    appendChatMessage(message: ChatMessage): void
    updateVisibleMessages(): void
  }
  fixture.appendChatMessage({
    id: 'sample-helper-call',
    role: 'tool-call',
    content: '',
    timestamp: 100,
    toolName: 'delegate',
    subAgentRun: {
      runId: 'sample-run',
      agentId: 'sample-agent',
      agentName: 'Sample helper',
      path: 'AI/Runs/sample.abchat',
      status: 'done',
      branchCount: 1,
    },
  })
  fixture.updateVisibleMessages()
  parent.markDirty()
  const tree = service.tree
  await tree.refresh()
  expect(chatsOf(tree.root.value).find((chat) => chat.id === id)?.children).toContainEqual(
    expect.objectContaining({ id: 'run:sample-run', open: true })
  )
  const file = parent.currentChatFile.value!
  await service.closeTab(id)
  const disk = parseChat(await GlobalStore.getInstance().app.vault.read(file))
  expect(disk.messages.some((message) => message.subAgentRun?.runId === 'sample-run')).toBe(true)
  await tree.refresh()
  expect(
    chatsOf(tree.root.value).find((chat) => chat.id === 'run:sample-run'),
    JSON.stringify(tree.root.value)
  ).toMatchObject({
    open: false,
    nested: 'helper',
  })
  const open = vi.spyOn(service, 'openRun').mockResolvedValue(true)
  tree.open('run:sample-run')
  expect(open).toHaveBeenCalledWith('sample-run')
})

it('retains a closed node reference under its parent in device-local layout', async () => {
  const id = service.createTab()
  const parent = service.getSession(id)!
  await service.folders.create('', 'Projects')
  await service.folders.move(id, 'Projects')
  await parent.createInDirectory(service.folders.path(''))
  const reference = {
    kind: 'node-session' as const,
    nodeId: 'sample-node',
    registrationId: 'sample-registration',
    sessionId: 'sample-session',
    title: 'Sample node work',
  }
  const nodeId = 'node:sample-registration:sample-session'
  const node = {
    id: nodeId,
    reference,
    label: ref(reference.title),
    messages: ref([]),
    isStreaming: ref(false),
    provider: ref('fake'),
    projection: ref({ prompts: [], activeRuns: [] }),
    error: ref(''),
    destroy: vi.fn(),
  } as unknown as NodeChatPresenter
  ;(service as unknown as { nodeSessions: Map<string, NodeChatPresenter> }).nodeSessions.set(
    nodeId,
    node
  )
  service.nodeParentPaths.value = { [nodeId]: parent.currentChatFile.value!.path }
  service.tabOrder.value = [...service.tabOrder.value, nodeId]
  await service.closeTab(nodeId)
  const tree = service.tree
  await tree.refresh()
  expect(chatsOf(tree.root.value).find((chat) => chat.id === id)?.children).toContainEqual(
    expect.objectContaining({ id: nodeId, open: false, nested: 'node' })
  )
  expect(service.closedNodeChats.value[0].reference).toEqual(reference)
  expect(node.destroy).toHaveBeenCalledOnce()
})

it('files open and closed node chats by stable reference without creating transcripts', async () => {
  await service.folders.create('', 'Projects')
  const reference = {
    kind: 'node-session' as const,
    nodeId: 'sample-node',
    registrationId: 'sample-registration',
    sessionId: 'sample-session',
    title: 'Sample node work',
  }
  const nodeId = 'node:sample-registration:sample-session'
  const node = {
    id: nodeId,
    reference,
    label: ref(reference.title),
    messages: ref([]),
    isStreaming: ref(false),
    provider: ref('fake'),
    projection: ref({ prompts: [], activeRuns: [] }),
    error: ref(''),
    destroy: vi.fn(),
  } as unknown as NodeChatPresenter
  ;(service as unknown as { nodeSessions: Map<string, NodeChatPresenter> }).nodeSessions.set(
    nodeId,
    node
  )
  service.tabOrder.value = [...service.tabOrder.value, nodeId]
  await service.folders.move(nodeId, 'Projects')
  expect(service.listOpenChats().find((chat) => chat.id === nodeId)?.folder).toBe('Projects')
  await service.closeTab(nodeId)
  await service.folders.reload()
  await service.tree.refresh()
  const folder = service.tree.root.value.find(
    (entry) => entry.kind === 'folder' && entry.path === 'Projects'
  )!
  expect(chatsOf([folder])).toContainEqual(expect.objectContaining({ id: nodeId, open: false }))
  expect(
    GlobalStore.getInstance()
      .app.vault.getFiles()
      .filter((file) => file.extension === 'abchat')
  ).toEqual([])
  await service.folders.move(nodeId, '')
  await service.folders.reload()
  expect(service.folders.folderOf(nodeId)).toBe('')
})

it('renames a chat and its title-based transcript while retaining its manual title', async () => {
  const id = service.createTab()
  const session = service.getSession(id)!
  await session.createInDirectory(service.folders.path(''))
  const path = session.currentChatFile.value!.path
  const rename = vi.spyOn(GlobalStore.getInstance().app.fileManager, 'renameFile')
  try {
    service.tree.rename(id, 'Renamed sample')
    await vi.waitFor(() => expect(session.chatTitle.value).toBe('Renamed sample'))
    await vi.waitFor(async () =>
      expect(
        parseChat(await GlobalStore.getInstance().app.vault.read(session.currentChatFile.value!))
          .metadata?.title
      ).toBe('Renamed sample')
    )
    await session.saveForRelease()
    expect(session.currentChatFile.value!.path).toBe(
      path.slice(0, path.lastIndexOf('/') + 1) + 'Renamed sample.abchat'
    )
    expect(rename).toHaveBeenCalled()
    expect(
      parseChat(await GlobalStore.getInstance().app.vault.read(session.currentChatFile.value!))
        .metadata?.manualTitle
    ).toBe(true)
  } finally {
    rename.mockRestore()
  }
})

it('preserves a long Cyrillic manual title while shortening its filename', async () => {
  const id = service.createTab()
  const session = service.getSession(id)!
  await session.createInDirectory(service.folders.path(''))
  const title = 'Ж'.repeat(140)
  service.tree.rename(id, title)
  await vi.waitFor(() => expect(session.chatTitle.value).toBe(title))
  const file = session.currentChatFile.value!
  expect(file.basename).toMatch(/ 2$/)
  expect(new TextEncoder().encode(file.name).length).toBeLessThanOrEqual(250)
})

it('shows a notice if the vault refuses the manual rename', async () => {
  const { app } = GlobalStore.getInstance()
  const id = service.createTab()
  const session = service.getSession(id)!
  await session.createInDirectory(service.folders.path(''))
  const rename = vi
    .spyOn(app.fileManager, 'renameFile')
    .mockRejectedValueOnce(new Error('Sample file is busy'))
  try {
    service.tree.rename(id, 'Sample revised title')
    await vi.waitFor(() =>
      expect((Notice as unknown as { shown: string[] }).shown).toContain('Sample file is busy')
    )
  } finally {
    rename.mockRestore()
  }
})

it('retains only projected activity for observed delegated runs', () => {
  const storage = RunStorage.getInstance()
  const run: Parameters<typeof storage.publishActivity>[0] = {
    type: 'abele-run',
    runId: 'sample-activity',
    agentId: 'sample',
    agentName: 'Sample',
    parentChat: 'sample.abchat',
    parentToolCallId: 'sample-call',
    task: 'Sample task',
    created: '',
    status: 'running',
    depth: 1,
    branches: [
      {
        item: 'sample',
        status: 'running',
        messages: [{ id: 'm', timestamp: 5, role: 'assistant', content: 'x'.repeat(10000) }],
      },
    ],
  }
  storage.publishActivity(run)
  expect(storage.currentActivity(run.runId)).toBeUndefined()
  const release = storage.retainActivity(run.runId)
  storage.publishActivity(run)
  expect(storage.currentActivity(run.runId)).toMatchObject({ at: 5 })
  expect(JSON.stringify(storage.currentActivity(run.runId)).length).toBeLessThan(512)
  release()
  expect(storage.currentActivity(run.runId)).toBeUndefined()
})
