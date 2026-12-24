import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AgentsService } from '@/agents/AgentsService'
import { ChatStorage } from '@/ai/ChatStorage'
import { serializeChat } from '@/ai/ChatLog'
import { DEFAULT_AI_SETTINGS } from '@/ai/types'
import { AbeleConfig } from '@/services/AbeleConfig'
import { useAttentionVault } from '../helpers/attentionVault'

const chat = (resolved: string[]) =>
  serializeChat({
    metadata: {
      type: 'abele-chat',
      providerId: '',
      modelId: '',
      created: '',
      attention: { resolved },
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
