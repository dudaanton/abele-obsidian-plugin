import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ChatSession } from '@/ai/ChatSession'
import { ChatService } from '@/ai/ChatService'
import { AbeleConfig } from '@/services/AbeleConfig'
import { DEFAULT_AI_SETTINGS } from '@/ai/types'
import { parseChat, serializeChat } from '@/ai/ChatLog'
import { useVault } from '../helpers/testEnv'
import { TFile } from 'obsidian'

let sessions: ChatSession[]
let app: ReturnType<typeof useVault>
beforeEach(() => {
  app = useVault([{ path: 'sample-note.md', content: 'Sample body' }])
  AbeleConfig.getInstance().ai = { ...DEFAULT_AI_SETTINGS, chatHistory: [] }
  vi.spyOn(AbeleConfig.getInstance(), 'saveSettings').mockResolvedValue(undefined)
  vi.spyOn(ChatService.getInstance(), 'saveTabs').mockImplementation(() => {})
  sessions = []
})
afterEach(async () => {
  for (const session of sessions) {
    await session.flush()
    session.destroy()
  }
  vi.restoreAllMocks()
})
const createSession = () => {
  const session = new ChatSession(ChatService.getInstance())
  sessions.push(session)
  return session
}
const queue = async () => {
  const session = createSession()
  session.isStreaming.value = true
  await session.sendMessage('Sample deferred question', [
    'sample-note.md',
    'sample-image.png',
    'sample-file.pdf',
  ])
  return session
}
const fileOf = (session: ChatSession) => {
  expect(session.currentChatFile.value).toBeInstanceOf(TFile)
  return session.currentChatFile.value!
}

it('stores deferred text and attachment paths in the chat, even before its first bubble', async () => {
  const session = await queue()
  const parsed = parseChat(await app.vault.read(fileOf(session)))
  expect(parsed.metadata?.queuedMessages).toEqual(session.queuedMessages.value)
  expect(parsed.messages).toEqual([])
})

it('restores attachments after disposal and reopening without sending them automatically', async () => {
  const session = await queue()
  const queued = session.queuedMessages.value.slice()
  const file = fileOf(session)
  session.destroy()
  const restored = createSession()
  await restored.load(file)
  expect(restored.queuedMessages.value).toEqual(queued)
  expect(restored.messages.value).toEqual([])
})

it('persists removal without deleting the referenced note', async () => {
  const session = await queue()
  const file = fileOf(session)
  session.removeQueuedMessage(session.queuedMessages.value[0].id)
  await session.flush()
  const restored = createSession()
  await restored.load(file)
  expect(restored.queuedMessages.value).toEqual([])
  expect(app.vault.getAbstractFileByPath('sample-note.md')).toBeInstanceOf(TFile)
})

it('saves the old queue before resetting the tab', async () => {
  const session = await queue()
  const queued = session.queuedMessages.value.slice()
  const file = fileOf(session)
  await session.reset()
  const restored = createSession()
  await restored.load(file)
  expect(restored.queuedMessages.value).toEqual(queued)
})

it('writes a saved local entry back on the next save after an older file arrives', async () => {
  const session = await queue()
  const file = fileOf(session)
  const saved = parseChat(await app.vault.read(file))
  const queued = saved.metadata!.queuedMessages
  const older = serializeChat({
    ...saved,
    metadata: { ...saved.metadata!, queuedMessages: undefined },
  })
  await app.vault.modify(file, older)
  file.stat = { ...file.stat, size: older.length, mtime: file.stat.mtime + 1 }
  app.emit('vault', 'modify', file)
  await session.persistence.checkQueueOnDisk()
  expect(session.queuedMessages.value).toEqual(queued)
  await session.save()
  expect(parseChat(await app.vault.read(file)).metadata?.queuedMessages).toEqual(queued)
})

it('checkpoints an idle queue after replacement without another edit', async () => {
  const session = await queue()
  session.isStreaming.value = false
  const file = fileOf(session)
  const saved = parseChat(await app.vault.read(file))
  const older = serializeChat({
    ...saved,
    metadata: { ...saved.metadata!, queuedMessages: undefined },
  })
  await app.vault.modify(file, older)
  file.stat = { ...file.stat, size: older.length, mtime: file.stat.mtime + 1 }
  app.emit('vault', 'modify', file)
  await session.persistence.checkQueueOnDisk()
  session.destroy()
  await vi.waitFor(async () =>
    expect(parseChat(await app.vault.read(file)).metadata?.queuedMessages).toEqual(
      saved.metadata?.queuedMessages
    )
  )
  const restored = createSession()
  await restored.load(file)
  expect(restored.queuedMessages.value).toEqual(saved.metadata?.queuedMessages)
})

it('merges a queued entry present on disk before writing a local queue change', async () => {
  const session = await queue()
  const file = fileOf(session)
  const saved = parseChat(await app.vault.read(file))
  const remote = {
    id: 'sample-remote-entry',
    ownerDeviceId: 'sample-other-device',
    content: 'Sample remote text',
  }
  const changed = serializeChat({
    ...saved,
    metadata: {
      ...saved.metadata!,
      queuedMessages: [...saved.metadata!.queuedMessages!, remote],
      withdrawnQueue: [{ id: 'sample-remote-withdrawal', at: Date.now() }],
    },
  })
  await app.vault.modify(file, changed)
  file.stat = { ...file.stat, size: changed.length, mtime: file.stat.mtime + 1 }
  await session.sendMessage('Sample local addition')
  const metadata = parseChat(await app.vault.read(file)).metadata
  expect(metadata?.queuedMessages).toContainEqual(remote)
  expect(metadata?.queuedMessages?.map(({ content }) => content)).toContain('Sample local addition')
  expect(metadata?.withdrawnQueue).toContainEqual(
    expect.objectContaining({ id: 'sample-remote-withdrawal' })
  )
})

it('persists a withdrawal when Stop returns a queued entry to the composer', async () => {
  const session = await queue()
  const [entry] = session.takeQueuedMessages()
  session.abort()
  await session.flush()
  const metadata = parseChat(await app.vault.read(fileOf(session))).metadata
  expect(metadata?.queuedMessages ?? []).toEqual([])
  expect(metadata?.withdrawnQueue).toContainEqual(expect.objectContaining({ id: entry.id }))
})

it('keeps every entry taken back by Stop out of the committed queue', async () => {
  const session = await queue()
  for (let index = 1; index < 201; index++) {
    session.queuedMessages.value.push({
      id: `sample-stop-${index}`,
      content: `Sample text ${index}`,
      ownerDeviceId: session.queueDeviceId,
    })
  }
  await session.save()
  expect(session.takeQueuedMessages()).toHaveLength(201)
  session.abort()
  await session.flush()
  expect(parseChat(await app.vault.read(fileOf(session))).metadata?.queuedMessages ?? []).toEqual(
    []
  )
})

it('does not apply a withdrawal from an opened conflict copy to the original chat', async () => {
  const original = await queue()
  const file = fileOf(original)
  const saved = parseChat(await app.vault.read(file))
  const [entry] = original.queuedMessages.value
  const conflict = await app.vault.create(
    'Sample conflict.abchat',
    serializeChat({
      ...saved,
      metadata: { ...saved.metadata!, withdrawnQueue: [{ id: entry.id, at: Date.now() }] },
    })
  )
  const other = createSession()
  await other.load(conflict)
  expect(other.queuedMessages.value).toEqual([])
  expect(original.queuedMessages.value).toEqual([entry])
})
