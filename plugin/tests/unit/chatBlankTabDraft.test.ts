/** A tab with nothing in it but words not sent yet is not an empty one to start over in. */
import { afterEach, beforeEach, expect, it } from 'vitest'
import { Notice } from 'obsidian'
import { ChatService, MAX_TABS } from '@/ai/ChatService'
import { AgentRegistry } from '@/ai/agents/AgentRegistry'
import { AbeleConfig } from '@/services/AbeleConfig'
import { DEFAULT_AI_SETTINGS } from '@/ai/types'
import { useVault } from '../helpers/testEnv'
import type { FakeApp } from '../helpers/fakeVault'

let app: FakeApp
let service: ChatService

beforeEach(() => {
  app = useVault([
    { path: 'AI/Chats/sample.abchat', content: '' },
    { path: 'sample-note.md', content: 'Sample' },
  ])
  AgentRegistry.destroy()
  AbeleConfig.getInstance().ai = { ...DEFAULT_AI_SETTINGS, enabled: true, agents: [] }
  ;(ChatService as unknown as { instance: ChatService | null }).instance = null
  service = ChatService.getInstance()
  Notice.shown.length = 0
})
afterEach(() => service.destroy())

it('asks about something beside a draft, not over it', async () => {
  const drafted = service.getSession(service.createTab()!)!
  drafted.draft.value.text = 'words not sent yet'

  const asked = await service.openBlankChat()

  expect(asked).not.toBe(drafted)
  expect(service.activeSession.value).toBe(asked)
  expect(drafted.draft.value.text).toBe('words not sent yet')
  expect(service.tabOrder.value).toContain(drafted.id)
})

it('keeps a draft of files only as well', async () => {
  const drafted = service.getSession(service.createTab()!)!
  drafted.draft.value.attachments = [app.vault.getFileByPath('sample-note.md')!]

  expect(await service.openBlankChat()).not.toBe(drafted)
  expect(drafted.draft.value.attachments).toHaveLength(1)
})

it('still starts over in a tab with nothing in it', async () => {
  const empty = service.getSession(service.createTab()!)!
  expect(await service.openBlankChat()).toBe(empty)
  expect(service.tabOrder.value).toHaveLength(1)
})

it('says there is no room rather than clear a draft', async () => {
  const ids = Array.from({ length: MAX_TABS }, () => service.createTab()!)
  for (const id of ids) service.getSession(id)!.draft.value.text = `draft ${id}`

  expect(await service.openBlankChat()).toBeNull()

  expect(Notice.shown).toContain(ChatService.TABS_FULL)
  for (const id of ids) expect(service.getSession(id)!.draft.value.text).toBe(`draft ${id}`)
})

it('opens a chat from a link beside a draft', async () => {
  const drafted = service.getSession(service.createTab()!)!
  drafted.draft.value.text = 'words not sent yet'

  await service.openChatFile(app.vault.getFileByPath('AI/Chats/sample.abchat')!)

  expect(service.getSessionByFile('AI/Chats/sample.abchat')).not.toBeNull()
  expect(drafted.draft.value.text).toBe('words not sent yet')
  expect(drafted.currentChatFile.value).toBeNull()
})
