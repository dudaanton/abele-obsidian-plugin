import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AgentsService } from '@/agents/AgentsService'
import { ChatStorage } from '@/ai/ChatStorage'
import { serializeChat } from '@/ai/ChatLog'
import { DEFAULT_AI_SETTINGS } from '@/ai/types'
import { AbeleConfig } from '@/services/AbeleConfig'
import { useAttentionVault } from '../helpers/attentionVault'

const chat = (resolved: string[], waiting: string[] = []) =>
  serializeChat({
    metadata: {
      type: 'abele-chat',
      providerId: '',
      modelId: '',
      created: '',
      attention: { resolved },
      pendingToolCalls: waiting.map((id) => ({ id, name: 'sample_tool', args: {} })),
    },
    messages: [],
    internalMessages: [],
  })

beforeEach(() => {
  AbeleConfig.getInstance().ai = structuredClone(DEFAULT_AI_SETTINGS)
})
afterEach(() => {
  AgentsService.destroyCurrent()
  ChatStorage.destroy()
  vi.restoreAllMocks()
})

it('writes the checked chats out only when one of them changed', async () => {
  const path = 'Chats/sample-one.abchat'
  const app = useAttentionVault([
    { path, content: chat(['sample-a']) },
    { path: 'Chats/sample-two.abchat', content: chat(['sample-b']) },
  ])
  const agents = AgentsService.getInstance()
  await agents.start()
  const encode = vi.spyOn(JSON, 'stringify')
  const save = vi.spyOn(app, 'saveLocalStorage')
  /** How often the whole list of checked chats was serialised. */
  const written = () =>
    encode.mock.calls.filter(([value]) => Array.isArray(value) && value[0]?.[0] === path).length
  const publish = () => (agents as unknown as { publish(): void }).publish()

  for (let i = 0; i < 5; i++) publish()
  expect(written()).toBe(0)
  expect(save).not.toHaveBeenCalled()

  const file = app.vault.getFileByPath(path)!
  await app.vault.modify(file, chat(['sample-a', 'sample-c']))
  await agents.updateFile(file)
  expect(JSON.stringify(save.mock.calls)).toContain('sample-c')

  // A failed save is tried again rather than taken for done.
  await app.vault.modify(file, chat(['sample-a', 'sample-c', 'sample-d']))
  save.mockImplementationOnce(() => {
    throw new Error('sample storage failure')
  })
  await agents.updateFile(file)
  save.mockClear()
  publish()
  expect(JSON.stringify(save.mock.calls)).toContain('sample-d')
})

const revisionsOf = (app: ReturnType<typeof useAttentionVault>) =>
  app.loadLocalStorage('abele-agents-revisions-v1') as [string, { resolved: string[] }][]
const calls = (count: number) => Array.from({ length: count }, (_, n) => `sample-call-${n}`)

it('keeps a small stamp of a chat, however many tools it ran, and still trusts it', async () => {
  const path = 'Chats/sample-long.abchat'
  const app = useAttentionVault([{ path, content: chat(calls(5000)) }])
  await AgentsService.getInstance().start()
  expect(JSON.stringify(revisionsOf(app)[0]).length).toBeLessThan(1024)

  AgentsService.destroyCurrent()
  const read = vi.spyOn(ChatStorage.getInstance(), 'readNavigationFile')
  await AgentsService.getInstance().start()
  expect(read).not.toHaveBeenCalled()
  expect(AgentsService.getInstance().rows.value).toEqual([])
})

it('remembers the latest calls after a restart, so an older copy asks for none of them', async () => {
  const path = 'Chats/sample-long.abchat'
  const app = useAttentionVault([{ path, content: chat(calls(100)) }])
  const file = app.vault.getFileByPath(path)!
  const latest = () => revisionsOf(app)[0][1].resolved
  await AgentsService.getInstance().start()
  expect(latest()).toEqual(calls(100).slice(-10))

  AgentsService.destroyCurrent()
  await AgentsService.getInstance().start()
  await app.vault.modify(file, chat(calls(101)))
  await AgentsService.getInstance().updateFile(file)
  expect(latest()).toEqual(calls(101).slice(-10))

  AgentsService.destroyCurrent()
  await AgentsService.getInstance().start()
  await app.vault.modify(file, chat(calls(99), ['sample-call-99']))
  await AgentsService.getInstance().updateFile(file)
  expect(AgentsService.getInstance().rows.value).toEqual([])
  // What the older copy does not know of is the newest there is.
  expect(latest().slice(-2)).toEqual(['sample-call-99', 'sample-call-100'])
})

it('makes the stamp an earlier version left small without reading the chat again', async () => {
  const path = 'Chats/sample-long.abchat'
  const app = useAttentionVault([{ path, content: chat(calls(5000)) }])
  const { mtime, size } = app.vault.getFileByPath(path)!.stat
  app.saveLocalStorage('abele-agents-revisions-v1', [
    [
      path,
      {
        mtime,
        size,
        resolved: calls(5000),
        tools: { 'sample-call-1': 'executing' },
        reasons: '[]',
        discussion: false,
      },
    ],
  ])
  const read = vi.spyOn(ChatStorage.getInstance(), 'readNavigationFile')
  await AgentsService.getInstance().start()
  expect(read).not.toHaveBeenCalled()
  expect(JSON.stringify(revisionsOf(app)[0]).length).toBeLessThan(1024)

  // The call it had seen running is long finished; no later start may take it for interrupted.
  AgentsService.destroyCurrent()
  await AgentsService.getInstance().start()
  expect(JSON.stringify(revisionsOf(app)[0])).not.toContain('executing')
  expect(AgentsService.getInstance().rows.value).toEqual([])
})

it('tries a list the device has no room for once more, and then waits for a change', async () => {
  const path = 'Chats/sample-one.abchat'
  const app = useAttentionVault([{ path, content: chat(['sample-a']) }])
  const agents = AgentsService.getInstance()
  await agents.start()
  const publish = () => (agents as unknown as { publish(): void }).publish()
  const save = vi.spyOn(app, 'saveLocalStorage').mockImplementation(() => {
    throw new Error('sample storage full')
  })
  const file = app.vault.getFileByPath(path)!
  await app.vault.modify(file, chat(['sample-a', 'sample-b']))
  await agents.updateFile(file)
  for (let i = 0; i < 10; i++) publish()
  expect(save).toHaveBeenCalledTimes(2)
  expect(agents.incomplete.value).toBe(true)

  await app.vault.modify(file, chat(['sample-a', 'sample-b', 'sample-c']))
  await agents.updateFile(file)
  expect(save).toHaveBeenCalledTimes(3)
})
