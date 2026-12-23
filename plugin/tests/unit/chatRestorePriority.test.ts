import { afterEach, expect, it, vi } from 'vitest'
import { watch } from 'vue'
import { Platform, TFile } from 'obsidian'
import { ChatService } from '@/ai/ChatService'
import { ChatSession } from '@/ai/ChatSession'
import { CommentService } from '@/ai/CommentService'
import { AgentRegistry } from '@/ai/agents/AgentRegistry'
import { AbeleConfig } from '@/services/AbeleConfig'
import { DEFAULT_AI_SETTINGS } from '@/ai/types'
import { useVault } from '../helpers/testEnv'

afterEach(() => {
  ChatService.getInstance().destroy()
  vi.restoreAllMocks()
  vi.useRealTimers()
})
it('makes the saved active chat usable before reading inactive conversations, preserving order', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(0)
  const paths = Array.from({ length: 4 }, (_, i) => `SampleChats/sample-chat-${i}.abchat`)
  const app = useVault(
    paths.map((path, i) => ({ path, content: 'x'.repeat(i === 3 ? 100 : 10_000) }))
  )
  AgentRegistry.destroy()
  AbeleConfig.getInstance().ai = { ...DEFAULT_AI_SETTINGS, enabled: true, agents: [] }
  ChatService.getInstance().destroy()
  const service = ChatService.getInstance()
  app.saveLocalStorage('abele-agent-tabs', {
    tabs: paths.map((chatFilePath) => ({ chatFilePath })),
    activeIndex: 3,
  })
  const reads: string[] = []
  let bytes = 0
  vi.spyOn(ChatSession.prototype, 'load').mockImplementation(async function (file) {
    reads.push(file.path)
    bytes += (await app.vault.read(file)).length
    await new Promise((resolve) => setTimeout(resolve, 20))
    this.currentChatFile.value = file
  })
  let ready = -1,
    bytesAtReady = -1
  const stop = watch(
    service.activeSession,
    (session) => {
      if (session?.currentChatFile.value?.path === paths[3]) {
        ready = Date.now()
        bytesAtReady = bytes
      }
    },
    { flush: 'sync' }
  )
  const restoring = service.restoreTabs()
  await vi.advanceTimersByTimeAsync(200)
  await restoring
  stop()
  console.info(
    `active chat: ready=${ready}ms, bytesBeforeReady=${bytesAtReady}, reads=${reads.length}`
  )
  expect(reads[0]).toBe(paths[3])
  expect(ready).toBe(20)
  expect(bytesAtReady).toBe(100)
  expect(
    service.tabOrder.value.map((id) => service.getSession(id)?.currentChatFile.value?.path)
  ).toEqual(paths)
  expect(service.activeSession.value?.currentChatFile.value?.path).toBe(paths[3])
})

it('reuses an inactive conversation selected while background hydration is in flight', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(0)
  const paths = ['SampleChats/sample-background.abchat', 'SampleChats/sample-active.abchat']
  const app = useVault(paths.map((path) => ({ path, content: '' })))
  AgentRegistry.destroy()
  AbeleConfig.getInstance().ai = { ...DEFAULT_AI_SETTINGS, enabled: true, agents: [] }
  ChatService.getInstance().destroy()
  const service = ChatService.getInstance()
  const state = { tabs: paths.map((chatFilePath) => ({ chatFilePath })), activeIndex: 1 }
  app.saveLocalStorage('abele-agent-tabs', state)
  const load = vi.spyOn(ChatSession.prototype, 'load').mockImplementation(async function (file) {
    await new Promise((resolve) => setTimeout(resolve, 20))
    this.currentChatFile.value = file
  })
  const restoring = service.restoreTabs()
  await vi.advanceTimersByTimeAsync(21)
  service.saveTabs()
  expect(app.loadLocalStorage('abele-agent-tabs')).toEqual(state)
  const opening = service.openChatFile(app.vault.getAbstractFileByPath(paths[0]) as TFile)
  await vi.advanceTimersByTimeAsync(100)
  await Promise.all([restoring, opening])
  expect(load.mock.calls.filter(([file]) => file.path === paths[0])).toHaveLength(1)
  expect(service.getAllSessions()).toHaveLength(2)
  expect(service.activeSession.value?.currentChatFile.value?.path).toBe(paths[0])
})

it.each([
  ['openChatFile', false],
  ['openChatInTab', false],
  ['openChatFile', true],
  ['openChatInTab', true],
] as const)(
  'shares a read started by %s before restoration reaches that saved tab (comment=%s)',
  async (entry, comment) => {
    vi.useFakeTimers()
    vi.setSystemTime(0)
    const paths = ['sample-active', 'sample-background', 'sample-selected'].map(
      (name) => `SampleChats/${name}.abchat`
    )
    const app = useVault(paths.map((path) => ({ path, content: '' })))
    AgentRegistry.destroy()
    AbeleConfig.getInstance().ai = { ...DEFAULT_AI_SETTINGS, enabled: true, agents: [] }
    ChatService.getInstance().destroy()
    const service = ChatService.getInstance()
    app.saveLocalStorage('abele-agent-tabs', {
      tabs: paths.map((chatFilePath) => ({ chatFilePath })),
      activeIndex: 0,
    })
    const load = vi.spyOn(ChatSession.prototype, 'load').mockImplementation(async function (file) {
      await new Promise((resolve) => setTimeout(resolve, file.path === paths[2] ? 100 : 20))
      this.currentChatFile.value = file
    })
    if (comment) {
      const comments = CommentService.getInstance()
      vi.spyOn(comments, 'isCommentFile').mockImplementation((file) => file.path === paths[2])
      vi.spyOn(comments, 'handOverToTab').mockImplementation(async () => {
        const borrowed = new ChatSession(service, undefined, { kind: 'comment' })
        await borrowed.load(app.vault.getAbstractFileByPath(paths[2]) as TFile)
        return borrowed
      })
    }
    const restoring = service.restoreTabs()
    await vi.advanceTimersByTimeAsync(21)
    const file = app.vault.getAbstractFileByPath(paths[2]) as TFile
    const opening =
      entry === 'openChatFile'
        ? service.openChatFile(file)
        : service.openChatInTab(service.createTab(), file)
    await vi.advanceTimersByTimeAsync(200)
    await Promise.all([restoring, opening])
    expect(load.mock.calls.filter(([file]) => file.path === paths[2])).toHaveLength(1)
    expect(
      service.getAllSessions().filter((s) => s.currentChatFile.value?.path === paths[2])
    ).toHaveLength(1)
    expect(
      service.tabOrder.value.map((id) => service.getSession(id)?.currentChatFile.value?.path)
    ).toEqual(paths)
    expect(service.activeSession.value?.currentChatFile.value?.path).toBe(paths[2])
  }
)

it('coalesces simultaneous history opens before either load has completed', async () => {
  vi.useFakeTimers()
  const app = useVault([{ path: 'SampleChats/sample-shared.abchat', content: '' }])
  const service = ChatService.getInstance()
  const file = app.vault.getAbstractFileByPath('SampleChats/sample-shared.abchat') as TFile
  const load = vi.spyOn(ChatSession.prototype, 'load').mockImplementation(async function (file) {
    await new Promise((resolve) => setTimeout(resolve, 20))
    this.currentChatFile.value = file
  })
  const first = service.openChatFile(file)
  const second = service.openChatFile(file)
  await vi.advanceTimersByTimeAsync(100)
  await Promise.all([first, second])
  expect(load).toHaveBeenCalledTimes(1)
  expect(service.getAllSessions()).toHaveLength(1)
})

it('does not publish a conversation that finishes loading after service teardown', async () => {
  vi.useFakeTimers()
  useVault([{ path: 'SampleChats/sample-delayed.abchat', content: '' }])
  const service = ChatService.getInstance()
  const { GlobalStore } = await import('@/stores/GlobalStore')
  GlobalStore.getInstance().app.saveLocalStorage('abele-agent-tabs', {
    tabs: [{ chatFilePath: 'SampleChats/sample-delayed.abchat' }],
    activeIndex: 0,
  })
  let finish!: () => void
  vi.spyOn(ChatSession.prototype, 'load').mockImplementation(async function (file) {
    await new Promise<void>((resolve) => {
      finish = resolve
    })
    this.currentChatFile.value = file
  })
  const restoring = service.restoreTabs()
  // The storage preparation gate now precedes the deliberately suspended session load.
  await vi.waitFor(() => expect(finish).toBeTypeOf('function'))
  service.destroy()
  finish()
  await restoring
  expect(service.tabOrder.value).toEqual([])
  expect(service.activeSession.value).toBeNull()
  expect(service.getAllSessions()).toEqual([])
  expect(vi.getTimerCount()).toBe(0)
})

it('preserves the saved layout when a destroyed service receives a late persistence callback', async () => {
  const app = useVault([])
  ChatService.getInstance().destroy()
  const service = ChatService.getInstance()
  await service.restoreTabs()
  const saved = app.loadLocalStorage('abele-agent-tabs')
  service.destroy()
  // A final chat flush can finish after synchronous plugin unload has cleared the tabs.
  service.saveTabs()
  expect(app.loadLocalStorage('abele-agent-tabs')).toEqual(saved)
})

it('keeps phone background tabs asleep and waits for a tap after interrupted restore', async () => {
  Object.assign(Platform, { isPhone: true })
  try {
    const paths = ['Sample/Other.abchat', 'Sample/Active.abchat']
    const app = useVault(
      paths.map((path) => ({ path, content: '{"v":2,"k":"meta","type":"abele-chat"}\n' }))
    )
    AbeleConfig.getInstance().ai = { ...DEFAULT_AI_SETTINGS, enabled: true, agents: [] }
    ChatService.getInstance().destroy()
    const service = ChatService.getInstance()
    app.saveLocalStorage('abele-agent-tabs', {
      tabs: paths.map((chatFilePath) => ({ chatFilePath })),
      activeIndex: 1,
    })
    const loads: string[] = []
    const markers: unknown[] = []
    vi.spyOn(ChatSession.prototype, 'load').mockImplementation(async function (file) {
      loads.push(file.path)
      markers.push(app.loadLocalStorage('abele-restoring-chat'))
      this.currentChatFile.value = file
    })
    await service.restoreTabs()
    expect(loads).toEqual([paths[1]])
    expect(markers).toEqual([paths[1]])
    expect(service.tabOrder.value).toHaveLength(2)
    service.switchTab(service.tabOrder.value[0])
    await vi.waitFor(() =>
      expect(service.activeSession.value?.currentChatFile.value?.path).toBe(paths[0])
    )
    expect(loads).toEqual([paths[1], paths[0]])
    app.saveLocalStorage('abele-restoring-chat', paths[0])
    await service.restoreTabs()
    expect(loads).toHaveLength(2)
    expect(service.activeSession.value).toBeNull()
    expect(service.getPresentation(service.activeTabId.value!)?.label.value).toBe('Other')
    await service.openDeferredTab(service.activeTabId.value!)
    expect(service.activeSession.value?.currentChatFile.value?.path).toBe(paths[0])
    expect(loads).toHaveLength(3)
    expect(service.tabOrder.value).toHaveLength(2)
    const background = app.vault.getFileByPath(paths[1])!
    expect(await service.openContextualChatFile(background)).toBe(true)
    expect(service.activeSession.value?.currentChatFile.value?.path).toBe(paths[1])
    expect(service.tabOrder.value).toHaveLength(2)
  } finally {
    Object.assign(Platform, { isPhone: false })
  }
})

it('waits for a restoring phone tab before revealing a concurrent file link', async () => {
  Object.assign(Platform, { isPhone: true })
  try {
    const path = 'Sample/Concurrent.abchat'
    const app = useVault([{ path, content: '{"v":2,"k":"meta","type":"abele-chat"}\n' }])
    AbeleConfig.getInstance().ai = { ...DEFAULT_AI_SETTINGS, enabled: true, agents: [] }
    ChatService.getInstance().destroy()
    const service = ChatService.getInstance()
    app.saveLocalStorage('abele-agent-tabs', { tabs: [{ chatFilePath: path }], activeIndex: 0 })
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const load = vi.spyOn(ChatSession.prototype, 'load').mockImplementation(async function (file) {
      await gate
      this.currentChatFile.value = file
    })
    const restoring = service.restoreTabs()
    await vi.waitFor(() => expect(load).toHaveBeenCalledOnce())
    const reveal = service.openContextualChatFile(app.vault.getFileByPath(path)!)
    await new Promise((resolve) => setTimeout(resolve, 5))
    release()
    await restoring
    expect(await reveal).toBe(true)
    expect(load).toHaveBeenCalledOnce()
  } finally {
    Object.assign(Platform, { isPhone: false })
  }
})

it.each([true, false])('restores large and interrupted chats on phone=%s', async (isPhone) => {
  Object.assign(Platform, { isPhone })
  try {
    const paths = ['Sample/Large.abchat', 'Sample/Small.abchat']
    const app = useVault(
      paths.map((path) => ({ path, content: '{"v":2,"k":"meta","type":"abele-chat"}\n' }))
    )
    app.vault.getFileByPath(paths[0])!.stat.size = 5000000
    AbeleConfig.getInstance().ai = { ...DEFAULT_AI_SETTINGS, enabled: true, agents: [] }
    ChatService.getInstance().destroy()
    const service = ChatService.getInstance()
    const load = vi.spyOn(ChatSession.prototype, 'load').mockImplementation(async function (file) {
      this.currentChatFile.value = file
    })
    const tabs = paths.map((chatFilePath) => ({ chatFilePath }))
    app.saveLocalStorage('abele-agent-tabs', { tabs, activeIndex: 0 })
    await service.restoreTabs()
    expect(load).toHaveBeenCalledTimes(isPhone ? 0 : 2)
    if (isPhone) {
      expect(service.deferredTab?.label.value).toBe('Large')
      await service.openDeferredTab(service.activeTabId.value!)
      expect(load).toHaveBeenCalledOnce()
    }
    load.mockClear()
    app.saveLocalStorage('abele-restoring-chat', paths[0])
    app.saveLocalStorage('abele-agent-tabs', { tabs, activeIndex: 1 })
    await service.restoreTabs()
    expect(load).toHaveBeenCalledTimes(isPhone ? 0 : 2)
  } finally {
    Object.assign(Platform, { isPhone: false })
  }
})
