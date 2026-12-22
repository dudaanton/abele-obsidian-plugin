import { afterEach, expect, it, vi } from 'vitest'
import { chatCopyPath, readChat, rewriteChat } from '@/ai/chatCopy'
import { encodeRewriteCopy } from '@/ai/chatRewriteIdentity'
import { ChatLogWriter, serializeChat, type ChatSnapshot } from '@/ai/ChatLog'
import { ChatStorage } from '@/ai/ChatStorage'
import { useVault } from '../helpers/testEnv'

afterEach(() => {
  ChatStorage.destroy()
  vi.restoreAllMocks()
})

const state: ChatSnapshot = {
  metadata: { type: 'abele-chat', title: 'Sample transcript' },
  messages: [{ id: 'root', role: 'user', content: 'Sample original'.repeat(60), timestamp: 1 }],
  internalMessages: [],
}
const original = serializeChat(state)
const target = serializeChat({
  ...state,
  messages: [{ ...state.messages[0], content: 'Sample replacement' }],
})

it('waits for another reader to restore the interrupted main file', async () => {
  const app = useVault([])
  const file = await app.vault.create('Sample.abchat', target.slice(0, target.indexOf('\n') + 1))
  const copy = chatCopyPath(app, file.path)
  await app.vault.adapter.mkdir(copy.slice(0, copy.lastIndexOf('/')))
  await app.vault.adapter.write(copy, (await encodeRewriteCopy(file.path, original, target)).raw)
  let markEntered!: () => void
  let release!: () => void
  const entered = new Promise<void>((resolve) => (markEntered = resolve))
  const gate = new Promise<void>((resolve) => (release = resolve))
  const process = app.vault.process.bind(app.vault)
  vi.spyOn(app.vault, 'process').mockImplementationOnce(async (file, update) => {
    markEntered()
    await gate
    return process(file, update)
  })
  const first = readChat(app, file)
  await entered
  const second = readChat(app, file)
  await Promise.resolve()
  await Promise.resolve()
  release()
  for (const result of await Promise.all([first, second]))
    expect(result.messages).toEqual(state.messages)
})

it('keeps the active recovery copy when a reader opens the original before publication', async () => {
  const app = useVault([])
  const file = await app.vault.create('Sample.abchat', original)
  const copy = chatCopyPath(app, file.path)
  const process = app.vault.process.bind(app.vault)
  vi.spyOn(app.vault, 'process').mockImplementationOnce(async (file, update) => {
    await readChat(app, file)
    expect(await app.vault.adapter.exists(copy)).toBe(true)
    return process(file, update)
  })
  await rewriteChat(app, file, target)
  expect(await app.vault.read(file)).toBe(target)
})

it.each(['external revision', 'same-length torn restoration', 'partial backup'] as const)(
  'reopens safely after %s',
  async (scenario) => {
    const app = useVault([])
    const file = await app.vault.create('Sample.abchat', original)
    const copy = chatCopyPath(app, file.path)
    const modify = app.vault.modify.bind(app.vault)
    const changed = serializeChat({
      ...state,
      messages: [{ ...state.messages[0], content: 'Another device' }],
    })
    const current = scenario === 'external revision' ? changed : original.slice(0, target.length)
    if (scenario === 'partial backup') {
      const journal = await encodeRewriteCopy(file.path, original, target)
      await app.vault.adapter.mkdir(copy.slice(0, copy.lastIndexOf('/')))
      await app.vault.adapter.write(copy, journal.raw.slice(0, -40))
    } else {
      vi.spyOn(app.vault, 'process').mockImplementationOnce(async (file, update) => {
        update(await app.vault.read(file))
        await modify(file, current)
        return target
      })
      await expect(rewriteChat(app, file, target, undefined, original)).rejects.toThrow()
    }
    await readChat(app, file)
    expect(await app.vault.read(file)).toBe(scenario === 'external revision' ? changed : original)
    expect(await app.vault.adapter.exists(copy)).toBe(false)
    if (scenario !== 'same-length torn restoration') {
      const { files } = await app.vault.adapter.list(copy.slice(0, copy.lastIndexOf('/')))
      expect(files).toHaveLength(1)
    }
  }
)

it('recognizes a torn UTF-8 character as part of the target byte prefix', async () => {
  const app = useVault([])
  const file = await app.vault.create('Sample.abchat', original)
  const replacement = target.replace('Sample replacement', 'Sample 🌱')
  const copy = chatCopyPath(app, file.path)
  const journal = await encodeRewriteCopy(file.path, original, replacement)
  await app.vault.adapter.mkdir(copy.slice(0, copy.lastIndexOf('/')))
  await app.vault.adapter.write(copy, journal.raw)
  const prefix = new TextEncoder().encode(replacement.slice(0, replacement.indexOf('🌱') + 2))
  await app.vault.adapter.writeBinary(file.path, prefix.slice(0, -2).buffer)
  await readChat(app, file)
  expect(await app.vault.read(file)).toBe(original)
  expect(await app.vault.adapter.exists(copy)).toBe(false)
})

it('keeps recovery evidence when checked rollback resolves with a short write', async () => {
  const app = useVault([])
  const file = await app.vault.create('Sample.abchat', original)
  const modify = app.vault.modify.bind(app.vault)
  vi.spyOn(app.vault, 'process').mockImplementationOnce(async (file, update) => {
    const replacement = update(await app.vault.read(file))
    await modify(file, replacement.slice(0, 30))
    throw new Error('Sample interruption')
  })
  const rollback = vi.mocked(app.vault.process).mockImplementationOnce(async (file, update) => {
    const content = update(await app.vault.read(file))
    await modify(file, content.slice(0, 30))
    return content
  })
  await expect(rewriteChat(app, file, target, () => {})).rejects.toThrow('Sample interruption')
  expect(await app.vault.adapter.exists(chatCopyPath(app, file.path))).toBe(true)
  rollback.mockRestore()
  await readChat(app, file)
  expect(await app.vault.read(file)).toBe(original)
})

it.each(['v1', 'v2'])('checks the owning v1 revision before migration over %s', async (version) => {
  const app = useVault([])
  const file = await app.vault.create('Sample.abchat', JSON.stringify(state))
  const storage = ChatStorage.getInstance()
  const writer = new ChatLogWriter()
  writer.adopt(await storage.loadChat(file))
  const externalState: ChatSnapshot = {
    ...state,
    messages: [
      ...state.messages,
      {
        id: 'branch',
        role: 'user',
        content: 'Other branch',
        timestamp: 2,
      },
    ],
  }
  const external = version === 'v1' ? JSON.stringify(externalState) : serializeChat(externalState)
  await app.vault.modify(file, external)
  await expect(
    storage.saveChat(state, writer.plan(state), file, (disk) => writer.matches(disk))
  ).rejects.toThrow()
  expect(await app.vault.read(file)).toBe(external)
})

it.each([
  { damaged: false, symbol: 'x', count: 4 * 1024 * 1024 - original.length - 1 },
  { damaged: true, symbol: 'x', count: 4 * 1024 * 1024 - original.length - 1 },
  { damaged: false, symbol: '界', count: 1_500_000 },
  { damaged: false, symbol: '界', count: 4_300_000 },
])(
  'bounds recovery writes and verifies the last chunk (%j)',
  async ({ damaged, symbol, count }) => {
    const app = useVault([])
    const file = await app.vault.create('Sample.abchat', original)
    const copy = chatCopyPath(app, file.path)
    const adapter = app.vault.adapter
    const write = adapter.write.bind(adapter)
    const sizes: number[] = []
    vi.spyOn(adapter, 'write').mockImplementation(async (path, data) => {
      sizes.push(Buffer.byteLength(data))
      await write(path, data)
    })
    let raw = ''
    Object.assign(adapter, {
      append: async (path: string, data: string) => {
        sizes.push(Buffer.byteLength(data))
        expect(data.isWellFormed()).toBe(true)
        raw = (await adapter.read(path)) + data
        await write(path, damaged ? raw.slice(0, -1) : raw)
      },
    })
    const next = original + symbol.repeat(count) + '🌱end'
    const publication = rewriteChat(app, file, next)
    if (damaged) {
      await expect(publication).rejects.toThrow()
      expect(await app.vault.read(file)).toBe(original)
    } else {
      await publication
      expect(Math.max(...sizes)).toBeLessThanOrEqual(4 * 1024 * 1024)
      expect(raw).toBe((await encodeRewriteCopy(file.path, original, next)).raw)
      expect(await app.vault.read(file)).toBe(next)
    }
    expect(await adapter.exists(copy)).toBe(false)
  }
)

it.each([true, false])(
  'checks large recovery bytes without decoding a second full transcript (corrupt: %s)',
  async (corrupt) => {
    const app = useVault([])
    const file = await app.vault.create('Sample.abchat', original)
    const adapter = app.vault.adapter
    const path = chatCopyPath(app, file.path)
    const read = vi.spyOn(adapter, 'read')
    const chunks: number[] = []
    Object.assign(adapter, {
      appendBinary: async (target: string, data: ArrayBuffer) => {
        chunks.push(data.byteLength)
        const prior = new Uint8Array(await adapter.readBinary(target))
        const joined = new Uint8Array(prior.length + data.byteLength)
        joined.set(prior)
        joined.set(new Uint8Array(data), prior.length)
        if (corrupt && chunks.length === 2) joined[joined.length - 1] ^= 1
        await adapter.writeBinary(target, joined.buffer)
      },
    })
    const next = original + 'x'.repeat(4 * 1024 * 1024 - original.length - 1) + '🌱end'
    const publication = rewriteChat(app, file, next)
    if (corrupt) {
      await expect(publication).rejects.toThrow()
      expect(await app.vault.read(file)).toBe(original)
    } else {
      await publication
      expect(await app.vault.read(file)).toBe(next)
    }
    expect(chunks.length).toBeGreaterThan(1)
    expect(Math.max(...chunks)).toBeLessThanOrEqual(4 * 1024 * 1024)
    expect(read).not.toHaveBeenCalledWith(path)
  }
)
