import { ChatSession } from '@/ai/ChatSession'
import { ChatLogWriter } from '@/ai/ChatLog'
import { afterEach, expect, it, vi } from 'vitest'
import { Platform } from 'obsidian'
import { ChatStorage } from '@/ai/ChatStorage'
import { ChatService } from '@/ai/ChatService'
import { AgentsService } from '@/agents/AgentsService'
import { AbeleConfig } from '@/services/AbeleConfig'
import { DEFAULT_AI_SETTINGS } from '@/ai/types'
import { useVault } from '../helpers/testEnv'

afterEach(() => {
  Object.assign(Platform, { isPhone: false })
  AgentsService.destroyCurrent()
  ChatService.getInstance().destroy()
  ChatStorage.destroy()
  vi.restoreAllMocks()
})

function fixture() {
  Object.assign(Platform, { isPhone: true })
  const path = 'SampleChats/Large.abchat'
  const app = useVault([{ path, content: '{"v":2,"k":"meta","type":"abele-chat"}\n' }])
  const file = app.vault.getFileByPath(path)!
  file.stat.size = 63_100_000
  AbeleConfig.getInstance().ai = {
    ...DEFAULT_AI_SETTINGS,
    chatFolder: 'SampleChats',
    chatHistory: [],
  }
  vi.spyOn(AbeleConfig.getInstance(), 'saveSettings').mockResolvedValue(undefined)
  return { app, file, path }
}

it('defers whole phone inventory reads for missing and stale large chat entries', async () => {
  const { app, file, path } = fixture()
  const read = vi.spyOn(app.vault, 'read')
  const cached = vi.spyOn(app.vault, 'cachedRead')
  const storage = ChatStorage.getInstance()
  await storage.refreshHistory()
  AbeleConfig.getInstance().ai.chatHistory = [{ path, title: 'Sample', created: '', mtime: -1 }]
  await storage.refreshEntry(file)
  await ChatService.getInstance().folders.reload()
  await ChatService.getInstance().tree.refresh()
  await AgentsService.getInstance().refresh()
  expect(read.mock.calls.filter(([f]) => f.path === path)).toHaveLength(0)
  expect(cached.mock.calls.filter(([f]) => f.path === path)).toHaveLength(0)
  expect(storage.getHistory()[0]).toMatchObject({ title: 'Sample', mtime: -1 })
})
it('keeps desktop inventory reads for missing and stale large chat entries', async () => {
  const { app, file, path } = fixture()
  Object.assign(Platform, { isPhone: false })
  const read = vi.spyOn(app.vault, 'read')
  const cached = vi.spyOn(app.vault, 'cachedRead')
  const storage = ChatStorage.getInstance()
  await storage.refreshHistory()
  AbeleConfig.getInstance().ai.chatHistory = [{ path, title: 'Sample', created: '', mtime: -1 }]
  await storage.refreshEntry(file)
  await ChatService.getInstance().folders.reload()
  await ChatService.getInstance().tree.refresh()
  await AgentsService.getInstance().refresh()
  expect(read.mock.calls.filter(([f]) => f.path === path)).toHaveLength(5)
  expect(cached.mock.calls.filter(([f]) => f.path === path)).toHaveLength(0)
  expect(storage.getHistory()[0].mtime).toBe(file.stat.mtime)
})
it.each([true, false])('keeps large migration readable on phone=%s', async (isPhone) => {
  const { app, file } = fixture()
  Object.assign(Platform, { isPhone })
  const original =
    '{"v":2,"k":"meta","type":"abele-chat"}\n' +
    '{"k":"msg","id":"a","role":"user","content":"Sample","timestamp":1}\n' +
    '{"k":"msg","id":"b","role":"assistant","content":"Reply","timestamp":2}\n'
  await app.vault.modify(file, original)
  file.stat.size = 5000000
  const session = new ChatSession(ChatService.getInstance())
  const save = vi.spyOn(ChatStorage.getInstance(), 'saveChat')
  try {
    await session.load(file)
    if (isPhone) expect(save).not.toHaveBeenCalled()
    else expect(save).toHaveBeenCalledOnce()
    if (isPhone) expect(await app.vault.read(file)).toEqual(original)
    expect(session.messages.value[1].parentId).toBe('a')
  } finally {
    session.destroy()
  }
})

it.each([true, false])('plans a write of an aged large log on phone=%s', async (isPhone) => {
  const { app, file } = fixture()
  Object.assign(Platform, { isPhone })
  const original =
    '{"v":2,"k":"meta","type":"abele-chat"}\n' +
    JSON.stringify({ k: 'msg', id: 'a', role: 'user', content: 'a'.repeat(5_000_000) }) +
    '\n' +
    '{"k":"msg","id":"a","role":"user","content":"Sample","timestamp":1}\n'
  await app.vault.modify(file, original)
  file.stat.size = original.length
  const writer = new ChatLogWriter()
  const parsed = await ChatStorage.getInstance().loadChat(file)
  await writer.adoptCooperatively(parsed)
  const plan = await writer.planCooperatively({
    metadata: { ...parsed.metadata!, title: 'Updated' },
    messages: parsed.messages,
    internalMessages: parsed.internalMessages,
  })
  expect(plan.kind).toBe(isPhone ? 'append' : 'rewrite')
  expect(await app.vault.read(file)).toEqual(original)
})
