import { afterEach, expect, it, vi } from 'vitest'
import type { TFile } from 'obsidian'
import { performance } from 'node:perf_hooks'
import { AgentsService } from '@/agents/AgentsService'
import { ChatService } from '@/ai/ChatService'
import { chatCopyPath } from '@/ai/chatCopy'
import { ChatStorage } from '@/ai/ChatStorage'
import { ChatLogWriter, serializeChat, type ChatSnapshot } from '@/ai/ChatLog'
import { AbeleConfig } from '@/services/AbeleConfig'
import { DEFAULT_AI_SETTINGS } from '@/ai/types'
import { useVault } from '../helpers/testEnv'
import { destroyChatsAfterEach } from '../helpers/chatTeardown'

destroyChatsAfterEach()
afterEach(() => {
  AgentsService.destroyCurrent()
  ChatStorage.destroy()
  vi.restoreAllMocks()
})

it.each([
  ['bytes', 'newer branch'],
  ['bytes', 'backup failure'],
  ['bytes', 'record-boundary truncation'],
  ['records', 'newer branch'],
  ['records', 'backup failure'],
  ['records', 'record-boundary truncation'],
  ['bytes', 'unknown record'],
  ['records', 'unknown record'],
  ['records', 'existing unknown record'],
  ['bytes', 'newer redundant record'],
] as const)('protects compaction by %s against %s', async (threshold, failure) => {
  const app = useVault([])
  AbeleConfig.getInstance().ai = { ...DEFAULT_AI_SETTINGS, chatHistory: [] }
  vi.spyOn(AbeleConfig.getInstance(), 'saveSettings').mockResolvedValue(undefined)
  const snapshot: ChatSnapshot = {
    metadata: { type: 'abele-chat', chatId: 'sample-chat', title: 'Sample' },
    messages: [
      { id: 'root', role: 'user', content: 'Sample question'.repeat(5000), timestamp: 1 },
      { id: 'reply', role: 'assistant', content: 'Sample reply', timestamp: 2 },
    ],
    internalMessages: [{ role: 'user', content: 'Sample model history', timestamp: 1 }],
  }
  const reply = JSON.stringify({ k: 'msg', ...snapshot.messages[1] }) + '\n'
  const original =
    threshold === 'bytes'
      ? serializeChat(snapshot).replace('Sample reply', 'x'.repeat(5_000_000)) + reply
      : serializeChat(snapshot) + reply.repeat(12)
  const future = '{"k":"sample-future","value":1}\n'
  const onDisk = failure === 'existing unknown record' ? original + future : original
  const file = await app.vault.create('Sample.abchat', onDisk)
  file.stat.size = Buffer.byteLength(original)
  const storage = ChatStorage.getInstance()
  const writer = new ChatLogWriter()
  await writer.adoptCooperatively(await storage.loadChat(file))
  snapshot.messages.push({ id: 'next', role: 'user', content: 'Next', timestamp: 3 })
  const plan = await writer.planCooperatively(snapshot)
  if (failure === 'existing unknown record') {
    expect(plan.kind).toBe('append')
    await storage.saveChat(snapshot, plan, file, (disk) => writer.matches(disk))
    expect(await app.vault.read(file)).toContain(future)
    return
  }
  expect(plan.kind).toBe('rewrite')
  let expected = original
  if (failure === 'unknown record' || failure === 'newer redundant record') {
    expected += failure === 'unknown record' ? '{"k":"sample-future","value":1}\n' : reply
    await app.vault.modify(file, expected)
    app.emit('vault', 'modify', file)
    await storage.saveChat(snapshot, plan, file, (disk) => writer.matches(disk))
    if (plan.kind !== 'append') throw new Error('Expected a safe append')
    expect(plan.data).toContain('"id":"next"')
    expect((await app.vault.read(file)) === expected + plan.data).toBe(true)
    return
  } else if (failure === 'newer branch') {
    expected +=
      JSON.stringify({
        k: 'msg',
        id: 'branch',
        parentId: 'root',
        role: 'user',
        content: 'Other branch',
        timestamp: 4,
      }) + '\n'
    await app.vault.modify(file, expected)
    await storage.loadChat(file)
    await storage.saveChat(snapshot, plan, file, (disk) => writer.matches(disk))
    if (plan.kind !== 'append') throw new Error('Expected a safe append')
    expect(plan.data).toContain('"id":"next"')
    expect((await app.vault.read(file)) === expected + plan.data).toBe(true)
    return
  } else if (failure === 'backup failure') {
    vi.spyOn(app.vault.adapter, 'write').mockRejectedValueOnce(new Error('Backup unavailable'))
  } else {
    const process = app.vault.process.bind(app.vault)
    vi.spyOn(app.vault, 'process').mockImplementationOnce((target, update) =>
      process(target, (current) => {
        const proposed = update(current)
        return proposed.slice(0, proposed.lastIndexOf('\n', proposed.length - 2) + 1)
      })
    )
  }
  await expect(
    storage.saveChat(snapshot, plan, file, (disk) => writer.matches(disk))
  ).rejects.toThrow()
  if (failure === 'record-boundary truncation') {
    expect(await app.vault.adapter.exists(chatCopyPath(app, file.path))).toBe(true)
    await storage.loadChat(file)
    expect(await app.vault.adapter.exists(chatCopyPath(app, file.path))).toBe(false)
    // The write being made held one more message than the file it was cut short in.
    expect((await storage.loadChat(file)).messages.map((m) => m.id)).toEqual([
      'root',
      'reply',
      'next',
    ])
    return
  }
  expect(await app.vault.read(file)).toBe(expected)
})
it('measures full synthetic 47MB storage load and append without a real vault', async () => {
  const app = useVault([])
  ChatStorage.destroy()
  AbeleConfig.getInstance().ai = {
    ...DEFAULT_AI_SETTINGS,
    chatFolder: 'SampleChats',
    chatHistory: [],
  }
  vi.spyOn(AbeleConfig.getInstance(), 'saveSettings').mockResolvedValue(undefined)
  const state: ChatSnapshot = {
    metadata: {
      type: 'abele-chat',
      chatId: 'sample-chat',
      title: 'Synthetic storage sample',
      created: '2034-01-01',
    },
    messages: Array.from({ length: 2000 }, (_, i) => ({
      id: `sample-${i}`,
      role: i % 2 ? 'assistant' : 'user',
      content: 'Sample '.repeat(820),
      timestamp: i + 1,
    })),
    internalMessages: Array.from({ length: 2000 }, (_, i) => ({
      role: 'user',
      content: 'Sample '.repeat(2450),
      timestamp: i + 1,
    })),
  }
  let text = serializeChat(state)
  state.messages[0].content += 'x'.repeat(47_000_000 - Buffer.byteLength(text))
  text = serializeChat(state)
  expect(Buffer.byteLength(text)).toBe(47_000_000)
  await app.vault.createFolder('SampleChats')
  const file = await app.vault.create('SampleChats/Synthetic.abchat', text)
  file.stat.size = Buffer.byteLength(text)
  text = ''
  const readStacks: (string | undefined)[] = []
  const vaultRead = app.vault.read.bind(app.vault)
  const read = vi.spyOn(app.vault, 'read').mockImplementation((target) => {
    readStacks.push(new Error('Transcript read').stack)
    return vaultRead(target)
  })
  const storage = ChatStorage.getInstance()
  const guardTimes: number[] = []
  // The vault's synchronous callback occupies this thread. Process CPU also
  // includes concurrent work such as V8's background compilation and GC.
  const guardCpuUsage = (
    process as NodeJS.Process & { threadCpuUsage(previous?: NodeJS.CpuUsage): NodeJS.CpuUsage }
  ).threadCpuUsage.bind(process)
  let navigation: ReturnType<ChatStorage['navigationCheckpoint']> | undefined
  let inspectDuringWrite = false
  let racingInspection: Promise<void> | undefined
  const processInVault = app.vault.process.bind(app.vault)
  const checkedWrite = vi.spyOn(app.vault, 'process').mockImplementation(async (target, update) => {
    const written = await processInVault(target, (current) => {
      const start = guardCpuUsage()
      try {
        return update(current)
      } finally {
        const time = guardCpuUsage(start)
        guardTimes.push((time.user + time.system) / 1000)
      }
    })
    target.stat.size = Buffer.byteLength(written)
    target.stat.mtime++
    navigation = storage.navigationCheckpoint(target)
    if (inspectDuringWrite) {
      inspectDuringWrite = false
      racingInspection = AgentsService.getInstance().updateFile(target)
    }
    return written
  })
  const before = performance.now()
  const loaded = await storage.loadChat(file as unknown as TFile)
  const loadedAt = performance.now()
  const loadReads = read.mock.calls.length
  expect(loadReads).toBe(2)
  const agents = AgentsService.getInstance()
  await agents.start()
  expect(loaded.messages).toHaveLength(2000)
  const writer = new ChatLogWriter()
  writer.adopt(loaded)
  const next: ChatSnapshot = {
    metadata: loaded.metadata!,
    messages: loaded.messages,
    internalMessages: loaded.internalMessages,
  }
  next.messages.push({
    id: 'sample-new',
    role: 'assistant',
    content: 'Sample new turn',
    timestamp: 3000,
  })
  read.mockClear()
  const plannedAt = performance.now()
  const plan = writer.plan(next)
  const saveAt = performance.now()
  expect(plan.kind).toBe('append')
  await storage.saveChat(next, plan, file as unknown as TFile)
  const savedAt = performance.now()
  expect(checkedWrite).toHaveBeenCalledOnce()
  const bytes = plan.kind === 'append' ? Buffer.byteLength(plan.data) : 0
  expect(bytes).toBeLessThan(1000)
  console.info(
    'SYNTHETIC_STORAGE',
    JSON.stringify({
      loadMs: loadedAt - before,
      planMs: saveAt - plannedAt,
      saveMs: savedAt - saveAt,
      loadReads,
      saveReads: read.mock.calls.length,
      appendBytes: bytes,
    })
  )
  writer.commit(next, plan)
  // The host can deliver the modify event after its append promise and our save finish.
  const notifyModify = () => {
    agents.scheduleFile(file)
    app.emit('vault', 'modify', file)
  }
  notifyModify()
  await expect.poll(() => agents.updating.value).toBe(false)
  read.mockClear()
  readStacks.length = 0
  inspectDuringWrite = true
  const cpu = process.cpuUsage()
  for (let turn = 0; turn < 3; turn++) {
    next.messages.push({
      id: `sample-followup-${turn}`,
      role: 'assistant',
      content: 'Sample follow-up',
      timestamp: 3001 + turn,
    })
    const delta = await writer.planCooperatively(next)
    await storage.saveChat(next, delta, file as unknown as TFile)
    writer.commit(next, delta)
    notifyModify()
  }
  const elapsed = process.cpuUsage(cpu)
  expect((await navigation)?.metadata.title).toBe('Synthetic storage sample')
  console.info('REPEATED_STORAGE', {
    cpuMs: (elapsed.user + elapsed.system) / 1000,
    reads: read.mock.calls.length,
    maxGuardCpuMs: Math.max(...guardTimes),
  })
  expect(Math.max(...guardTimes)).toBeLessThanOrEqual(50)
  await expect.poll(() => agents.updating.value).toBe(false)
  expect(racingInspection).toBeDefined()
  await racingInspection
  // Each protected whole-file write needs one independent read-back. Indexing must add none.
  if (read.mock.calls.length !== 3) console.info('Transcript reader stacks', readStacks)
  expect(read).toHaveBeenCalledTimes(3)
  await storage.discussionFiles()
  expect(read).toHaveBeenCalledTimes(3)
  // Change the bytes without changing the indexed stamp or delivering a vault event.
  const current = await app.vault.read(file)
  const external = current.replace('Sample new turn', 'Synced new turn')
  expect(external.length).toBe(current.length)
  expect(external).not.toBe(current)
  await app.vault.modify(file, external)
  read.mockClear()
  next.messages.push({
    id: 'sample-after-external-append',
    role: 'assistant',
    content: 'Save after an external revision',
    timestamp: 3004,
  })
  await storage.saveChat(next, writer.plan(next), file)
  expect(read).toHaveBeenCalled()
  const parsed = await storage.loadChat(file as unknown as TFile)
  expect(parsed.messages.at(-1)?.id).toBe('sample-after-external-append')
  expect(parsed.messages.find((message) => message.id === 'sample-new')?.content).toBe(
    'Synced new turn'
  )
  const replacement = JSON.stringify({ type: 'abele-run', id: 'sample-run' })
  await app.vault.modify(file, replacement)
  next.messages.push({
    id: 'sample-after-replacement',
    role: 'user',
    content: 'Preserve the replacement',
    timestamp: 3005,
  })
  await expect(storage.saveChat(next, writer.plan(next), file)).rejects.toThrow()
  expect(await app.vault.read(file)).toBe(replacement)
}, 30000)

it('opens an uncached linear transcript on its latest page and keeps the archive readable', async () => {
  const app = useVault([])
  AbeleConfig.getInstance().ai = { ...DEFAULT_AI_SETTINGS, chatHistory: [] }
  vi.spyOn(AbeleConfig.getInstance(), 'saveSettings').mockResolvedValue(undefined)
  const snapshot: ChatSnapshot = {
    metadata: {
      type: 'abele-chat',
      title: 'Sample transcript',
      created: '2034-01-01',
      activeLeafId: 'sample-1199',
    },
    messages: Array.from({ length: 1200 }, (_, index) => ({
      id: `sample-${index}`,
      parentId: index ? `sample-${index - 1}` : undefined,
      role: 'user',
      content: 'Sample message '.repeat(10),
      timestamp: index + 1,
    })),
    internalMessages: [{ role: 'user', content: 'Sample model input', timestamp: 1 }],
  }
  const bytes = serializeChat(snapshot)
  const file = await app.vault.create('Sample.abchat', bytes)
  file.stat.size = Buffer.byteLength(bytes)
  const chats = ChatService.getInstance()
  const tab = chats.createTab()!
  await chats.openChatInTab(tab, file as unknown as TFile)
  const session = chats.getSession(tab)!
  expect(session.messages.value.map((message) => message.id)).toEqual(
    snapshot.messages.slice(1000).map((message) => message.id)
  )
  expect(session.archivedMessageCount.value).toBe(1000)
  expect(session.hasInternalMessages()).toBe(true)
  expect(await session.loadOlderPage()).toBe(500)
  expect(session.messages.value[0].id).toBe('sample-500')
  await session.ensureCompleteHistory()
  expect(session.messages.value).toEqual(snapshot.messages)
  expect(await app.vault.read(file)).toBe(bytes)
})

it('releases the previous large checkpoint while retaining its rewrite fence', async () => {
  const app = useVault([])
  AbeleConfig.getInstance().ai = { ...DEFAULT_AI_SETTINGS, chatHistory: [] }
  vi.spyOn(AbeleConfig.getInstance(), 'saveSettings').mockResolvedValue(undefined)
  const storage = ChatStorage.getInstance()
  const snapshot: ChatSnapshot = {
    metadata: { type: 'abele-chat', chatId: 'sample-chat', title: 'Sample' },
    messages: [{ id: 'entry', role: 'user', content: 'a'.repeat(100000), timestamp: 1 }],
    internalMessages: [],
  }
  const original = serializeChat(snapshot)
  const first = await app.vault.create('First.abchat', original)
  const second = await app.vault.create('Second.abchat', original)
  first.stat.size = second.stat.size = original.length
  await storage.loadChat(first)
  await storage.loadChat(second)
  const checkpoint = storage['appendCheckpoints'].get(first)
  expect(checkpoint).toBeDefined()
  expect(JSON.stringify(checkpoint).length).toBeLessThan(2048)
  const changed = original.replace('aaaa', 'abaa')
  await app.vault.modify(first, changed)
  await expect(
    storage.saveChat(snapshot, { kind: 'rewrite', content: original, records: 2 }, first)
  ).rejects.toThrow()
  expect(await app.vault.read(first)).toBe(changed)
})

it('approves an existing tool after another large chat evicts its prefix', async () => {
  const app = useVault([])
  AbeleConfig.getInstance().ai = { ...DEFAULT_AI_SETTINGS, chatHistory: [] }
  vi.spyOn(AbeleConfig.getInstance(), 'saveSettings').mockResolvedValue(undefined)
  const storage = ChatStorage.getInstance()
  const snapshot: ChatSnapshot = {
    metadata: { type: 'abele-chat', chatId: 'sample-task', title: 'Sample' },
    messages: [
      {
        id: 'call',
        role: 'tool-call',
        content: 'x'.repeat(80000),
        timestamp: 1,
        toolName: 'read',
        toolStatus: 'pending',
      },
    ],
    internalMessages: [],
  }
  const original = serializeChat(snapshot)
  const first = await app.vault.create('Pending.abchat', original)
  const other = await app.vault.create('Other.abchat', original)
  first.stat.size = other.stat.size = original.length
  const writer = new ChatLogWriter()
  writer.adopt(await storage.loadChat(first))
  await storage.loadChat(other)
  snapshot.messages[0].toolStatus = 'approved'
  await storage.saveChat(snapshot, writer.plan(snapshot), first)
  expect((await storage.loadChat(first)).messages[0].toolStatus).toBe('approved')
})

it('confirms a large discussion without a synchronous transcript parse', async () => {
  const app = useVault([])
  const path = 'Sample/Discussion.abchat'
  const text = serializeChat({
    metadata: {
      type: 'abele-chat',
      title: 'Example',
      kind: 'comment',
      commentId: 'sample-id',
      commentLocation: path,
      anchor: { note: 'Sample.md', quote: 'Example' },
    },
    messages: [{ id: 'sample', role: 'user', timestamp: 1, content: 'a'.repeat(80000) }],
    internalMessages: [],
  })
  const file = await app.vault.create(path, text)
  const parse = vi.spyOn(await import('@/ai/ChatLog'), 'parseChat')
  const result = await ChatStorage.getInstance().prepareDiscussion(file)
  expect(result.snapshot.messages).toHaveLength(1)
  expect(parse.mock.calls.filter(([value]) => value.length > 64000)).toHaveLength(0)
})

it('yields before scanning a large append for metadata', async () => {
  const { appendedChatMetadata } = await import('@/ai/ChatLog')
  const data = '{"k":"int","role":"user","content":"Sample"}\n'.repeat(30000)
  const metadata = { type: 'abele-chat' as const, title: 'Example' }
  const pending = appendedChatMetadata(data, metadata)
  expect(pending).toBeInstanceOf(Promise)
  expect(await Promise.race([pending, Promise.resolve('yielded')])).toBe('yielded')
  expect(await pending).toEqual(metadata)
})

it.each([
  'progress result',
  'repeated result',
  'edited result',
  'edited history',
  'short result',
  'split result',
  'conflicting result',
  'missing parent',
  'rename retry',
  'changed middle',
  'renamed',
  'later append',
  'uncertain',
  'ordinary',
  'replacement',
  'external append',
  'torn',
  'torn retry',
  'same stamp',
] as const)('checks bounded tails around an ordinary append with %s', (scenario) =>
  runAppend(scenario)
)

it('reconciles seeded interruptions across progress, results and independent edits', async () => {
  for (const seed of [413, 9021, 10837, 17011]) {
    let state = seed
    const random = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32
    for (let i = 0; i < 60; i++) {
      try {
        await runAppend('random result', random)
      } catch (cause) {
        throw new Error('seed ' + seed + ' iteration ' + i, { cause })
      } finally {
        AgentsService.destroyCurrent()
        ChatStorage.destroy()
        vi.restoreAllMocks()
      }
    }
  }
}, 60000)

async function runAppend(scenario: string, random?: () => number) {
  const mode = random ? Math.floor(random() * 3) : 2
  const advance =
    scenario === 'progress result' || scenario === 'repeated result' || (random && random() < 0.75)
  const rename = random && random() < 0.5
  const edit = scenario === 'edited history' || (random && mode !== 1 && random() < 0.5)
  const foreignWrite = scenario === 'edited history' || (random && mode !== 1 && random() < 0.5)
  const interrupt = random || advance || edit
  let injected = false
  const app = useVault([])
  AbeleConfig.getInstance().ai = { ...DEFAULT_AI_SETTINGS, chatHistory: [] }
  vi.spyOn(AbeleConfig.getInstance(), 'saveSettings').mockResolvedValue(undefined)
  const storage = ChatStorage.getInstance()
  const snapshot: ChatSnapshot = {
    metadata: { type: 'abele-chat', title: 'Example', chatId: 'example-id' },
    messages: [{ id: 'one', role: 'user', timestamp: 1, content: 'a'.repeat(100000) + 'end' }],
    internalMessages: [],
  }
  if (scenario.endsWith('result'))
    snapshot.messages.push({
      id: 'call',
      role: 'tool-call',
      toolName: 'read',
      toolStatus: 'pending',
      content: '',
      timestamp: 2,
    })
  if (scenario === 'missing parent')
    snapshot.messages.push({ id: 'parent', role: 'assistant', content: 'Context', timestamp: 2 })
  const original = serializeChat(snapshot)
  const file = await app.vault.create('Sample.abchat', original)
  file.stat.size = Buffer.byteLength(original)
  file.stat.mtime = 100
  const writer = new ChatLogWriter()
  const read = app.vault.read.bind(app.vault)
  const edited = original.replace('end"', 'new"')
  const extra =
    JSON.stringify({
      k: 'msg',
      id: 'foreign',
      role: 'assistant',
      content: 'Other',
      timestamp: 2,
    }) + '\n'
  const range = vi.fn(
    async (dest: Uint8Array, offset: number, length: number, position: number) => {
      const bytes = Buffer.from(await read(file)).subarray(position, position + length)
      dest.set(bytes, offset)
      return { bytesRead: bytes.length }
    }
  )
  let inode = 1,
    change = 1
  const foreign = original.replace('example-id', 'foreign-id')
  const stamp = () => ({
    dev: 1n,
    ino: BigInt(inode),
    mtimeNs: BigInt(file.stat.mtime),
    ctimeNs: BigInt(change),
    size: BigInt(file.stat.size),
  })
  vi.spyOn(await import('@/sync/vaultPathLinks'), 'nativeChunkPort').mockReturnValue({
    fullPath: (path: string) => path,
    available: true,
    open: async () => ({
      read: range,
      stat: async () => stamp(),
      close: async () => {},
      write: async (bytes: Uint8Array) => {
        if (scenario === 'renamed') {
          inode++
          await app.vault.modify(file, foreign)
        } else await append(file.path, new TextDecoder().decode(bytes))
        return { bytesWritten: bytes.length }
      },
    }),
  } as never)
  vi.spyOn(app.vault.adapter, 'stat').mockImplementation(async () => ({
    type: 'file',
    ...file.stat,
  }))
  const append = vi.fn(async (_path: string, data: string) => {
    // Another writer wins after our final stat, before the actual append.
    if (scenario === 'renamed') await app.vault.modify(file, foreign)
    if (scenario === 'edited result')
      await app.vault.modify(file, original.replace('"pending"', '"rejected"'))
    if (interrupt && !injected) {
      injected = true
      const length =
        mode === 0 ? 0 : mode === 1 ? 1 + Math.floor(random!() * (data.length - 1)) : data.length
      if (length) await app.vault.append(file, data.slice(0, length))
      file.stat.size = Buffer.byteLength(await read(file))
      throw Error('interrupted')
    }
    if (scenario === 'replacement') await app.vault.modify(file, edited)
    if (scenario === 'external append') await app.vault.append(file, extra)
    if (scenario === 'conflicting result')
      await app.vault.append(
        file,
        JSON.stringify({ k: 'msg', ...snapshot.messages[1], toolResult: 'Other' }) + '\n'
      )
    if (scenario === 'missing parent')
      await app.vault.modify(file, original.slice(0, original.lastIndexOf('{"k":"msg"')))
    if (scenario === 'split result') {
      const encoded = new TextEncoder().encode(data)
      const cut = encoded.slice(0, encoded.indexOf(0xf0) + 2)
      const raw = new Uint8Array([...new TextEncoder().encode(original), ...cut])
      vi.spyOn(app.vault, 'readBinary').mockResolvedValue(raw.buffer)
      data = new TextDecoder().decode(cut)
    }
    if (scenario === 'short result') data = data.slice(0, data.indexOf('"toolResult"') + 6)
    await app.vault.append(file, scenario.startsWith('torn') ? data.slice(0, -8) : data)
    if (scenario === 'later append') await app.vault.append(file, extra)
    change++
    file.stat.size = Buffer.byteLength(await read(file))
    file.stat.mtime++
    if (scenario === 'uncertain' || scenario === 'rename retry') throw Error('after write')
  })
  Object.assign(app.vault.adapter, { append, reconcileInternalFile: async () => {} })
  writer.adopt(await storage.loadChat(file))
  if (scenario === 'changed middle') {
    change++
    await app.vault.modify(file, original.replace('aaaa', 'bbbb'))
    snapshot.messages[0].content = 'Local'
  }
  const fullRead = vi.spyOn(app.vault, 'read')
  const originalProcess = app.vault.process.bind(app.vault)
  const process = vi.spyOn(app.vault, 'process')
  if (scenario === 'same stamp') await app.vault.modify(file, edited)
  if (scenario.endsWith('result'))
    Object.assign(snapshot.messages[1], {
      toolStatus: 'approved',
      toolResult: random || advance ? 'Progress' : 'Local 🌱',
    })
  else
    snapshot.messages.push({
      id: 'local',
      role: 'user',
      content: 'Reply 🌱',
      timestamp: 3,
      ...(scenario === 'missing parent' ? { parentId: 'parent' } : {}),
    })
  if (scenario === 'rename retry' || interrupt)
    snapshot.internalMessages.push({ role: 'user', timestamp: 3, content: 'Model input' })
  const plan = writer.plan(snapshot)
  if (plan.kind !== 'append') throw Error('Expected append')
  const saving = storage.saveChat(snapshot, plan, file)
  if (interrupt) {
    await expect(saving).rejects.toThrow('interrupted')
    writer.interrupted()
    if (rename) await app.vault.rename(file, 'Moved.abchat')
    if (edit) await app.vault.modify(file, (await read(file)).replace('end"', 'updated"'))
    if (foreignWrite) await app.vault.append(file, extra)
    if (advance) {
      snapshot.messages[1].toolResult = 'Final'
      snapshot.internalMessages.push({ role: 'user', timestamp: 4, content: 'Final input' })
    }
    const save = async () => {
      const retry = writer.plan(snapshot)
      await storage.saveChat(snapshot, retry, file)
      writer.commit(snapshot, retry)
      expect(writer.plan(snapshot).kind).toBe('noop')
    }
    if (scenario === 'repeated result') {
      process.mockImplementationOnce(async (target, update) => {
        await originalProcess.call(app.vault, target, update)
        throw Error('second interruption')
      })
      await expect(save()).rejects.toThrow('second interruption')
      writer.interrupted()
    }
    await save()
    snapshot.messages.push({ id: 'after', role: 'assistant', content: 'Done', timestamp: 5 })
    await save()
    const parsed = await storage.loadChat(file)
    expect(parsed.damaged).toBe(0)
    expect(parsed.internalMessages).toEqual(snapshot.internalMessages)
    if (edit) expect(parsed.messages[0].content.endsWith('updated')).toBe(true)
    if (foreignWrite) expect(parsed.messages.some((m) => m.id === 'foreign')).toBe(true)
    const raw = await read(file)
    expect(raw.match(/"id":"after"/g)).toHaveLength(1)
    if (scenario.endsWith('result')) {
      const results = Array.from(raw.matchAll(/"toolResult":"([^"]+)"/g), (m) => m[1])
      expect(results).toEqual(
        advance ? (mode === 0 ? ['Final'] : ['Progress', 'Final']) : ['Progress']
      )
    }
    return
  }
  if (
    scenario === 'edited result' ||
    scenario === 'conflicting result' ||
    scenario === 'missing parent'
  ) {
    await expect(saving).rejects.toThrow()
    writer.interrupted()
    await expect(storage.saveChat(snapshot, writer.plan(snapshot), file)).rejects.toThrow()
    if (scenario === 'conflicting result')
      expect(await read(file)).toContain('"toolResult":"Other"')
    return
  }
  if (scenario === 'short result' || scenario === 'split result' || scenario === 'rename retry') {
    await expect(saving).rejects.toThrow()
    writer.interrupted()
    if (scenario === 'rename retry') await app.vault.rename(file, 'Moved.abchat')
    const retry = writer.plan(snapshot)
    await storage.saveChat(snapshot, retry, file)
    writer.commit(snapshot, retry)
    expect(writer.plan(snapshot).kind).toBe('noop')
    const parsed = await storage.loadChat(file)
    expect(parsed.internalMessages).toEqual(snapshot.internalMessages)
    expect(parsed.messages).toEqual(snapshot.messages)
    expect(parsed.damaged).toBe(0)
    if (scenario === 'rename retry') expect(process).not.toHaveBeenCalled()
    return
  }
  if (scenario === 'changed middle' || scenario === 'renamed') {
    await expect(saving).rejects.toThrow()
    expect(await read(file)).toEqual(
      scenario === 'renamed' ? foreign : original.replace('aaaa', 'bbbb')
    )
    return
  }
  if (scenario === 'later append' || scenario === 'uncertain') {
    if (scenario === 'uncertain') await expect(saving).rejects.toThrow()
    else await saving
    snapshot.messages.push({ id: 'later', role: 'assistant', content: 'Done', timestamp: 4 })
    const retry = writer.plan(snapshot)
    await storage.saveChat(snapshot, retry, file)
    writer.commit(snapshot, retry)
    expect(writer.plan(snapshot).kind).toBe('noop')
    expect((await read(file)).match(/"id":"local"/g)).toHaveLength(1)
    expect(await read(file)).toContain('"id":"later"')
    if (scenario === 'later append') expect(await read(file)).toContain(extra)
    return
  }
  if (scenario === 'torn retry') {
    await expect(saving).rejects.toThrow()
    const retry = writer.plan(snapshot)
    await storage.saveChat(snapshot, retry, file)
    writer.commit(snapshot, retry)
    expect(writer.plan(snapshot).kind).toBe('noop')
    expect((await storage.loadChat(file)).messages).toEqual(snapshot.messages)
    expect((await read(file)).match(/"id":"local"/g)).toHaveLength(1)
    return
  }
  if (scenario === 'torn') {
    await expect(saving).rejects.toThrow()
    expect(append).toHaveBeenCalledOnce()
    ChatStorage.destroy()
    const reopened = ChatStorage.getInstance()
    const parsed = await reopened.loadChat(file)
    expect(parsed.torn).toBe(true)
    writer.adopt(parsed)
    await reopened.saveChat(snapshot, writer.plan(snapshot), file)
    expect((await reopened.loadChat(file)).messages).toEqual(snapshot.messages)
    return
  }
  await saving
  if (scenario === 'same stamp') {
    expect(append).not.toHaveBeenCalled()
    expect(process).toHaveBeenCalled()
  } else {
    expect(append).toHaveBeenCalledOnce()
    expect(process).not.toHaveBeenCalled()
  }
  if (scenario === 'ordinary') {
    expect(fullRead).not.toHaveBeenCalled()
    expect(range.mock.calls.reduce((sum, c) => sum + c[2], 0)).toBeLessThan(20000)
  }
  const prior =
    scenario === 'replacement' || scenario === 'same stamp'
      ? edited
      : scenario === 'external append'
        ? original + extra
        : original
  expect((await read(file)) === prior + plan.data).toBe(true)
}

it('persists the first chat ID after eviction and reconciles a partial retry', async () => {
  const app = useVault([])
  AbeleConfig.getInstance().ai = { ...DEFAULT_AI_SETTINGS, chatHistory: [] }
  vi.spyOn(AbeleConfig.getInstance(), 'saveSettings').mockResolvedValue(undefined)
  const storage = ChatStorage.getInstance()
  const snapshot: ChatSnapshot = {
    metadata: { type: 'abele-chat', title: 'Sample' },
    messages: [{ id: 'one', role: 'user', timestamp: 1, content: 'a'.repeat(80000) }],
    internalMessages: [],
  }
  const original = serializeChat(snapshot)
  const file = await app.vault.create('First.abchat', original)
  const other = await app.vault.create('Second.abchat', original)
  file.stat.size = other.stat.size = original.length
  const writer = new ChatLogWriter()
  writer.adopt(await storage.loadChat(file))
  await storage.loadChat(other)
  snapshot.metadata.chatId = 'new-id'
  const initial = writer.plan(snapshot)
  await storage.saveChat(snapshot, initial, file)
  writer.commit(snapshot, initial)
  expect((await storage.loadChat(file)).metadata?.chatId).toBe('new-id')
  await storage.loadChat(other)
  snapshot.messages.push({ id: 'two', role: 'user', timestamp: 2, content: 'Two' })
  const partial = writer.plan(snapshot)
  if (partial.kind !== 'append') throw Error('Expected append')
  await app.vault.append(file, partial.data)
  snapshot.messages.push({ id: 'three', role: 'assistant', timestamp: 3, content: 'Three' })
  const retry = writer.plan(snapshot)
  await storage.saveChat(snapshot, retry, file)
  writer.commit(snapshot, retry)
  expect(writer.plan(snapshot).kind).toBe('noop')
  expect((await app.vault.read(file)).match(/"id":"two"/g)).toHaveLength(1)
  expect(await app.vault.read(file)).toContain('"id":"three"')
})

it('adds to the end of a long chat it has just made instead of writing it anew', async () => {
  const app = useVault([])
  AbeleConfig.getInstance().ai = { ...DEFAULT_AI_SETTINGS, chatHistory: [] }
  vi.spyOn(AbeleConfig.getInstance(), 'saveSettings').mockResolvedValue(undefined)
  const { vault } = app
  const create = vault.create.bind(vault)
  vi.spyOn(vault, 'create').mockImplementation(async (path, content) => {
    const file = await create(path, content)
    file.stat.size = Buffer.byteLength(content)
    return file
  })
  const read = vault.read.bind(vault)
  const append = vault.append.bind(vault)
  const written: string[] = []
  const port = (path: string) => {
    const file = vault.getAbstractFileByPath(path) as TFile
    const bytes = async () => Buffer.from(await read(file))
    return {
      read: async (dest: Uint8Array, offset: number, length: number, position: number) => {
        const part = (await bytes()).subarray(position, position + length)
        dest.set(part, offset)
        return { bytesRead: part.length }
      },
      stat: async () => ({
        dev: 1n,
        ino: 1n,
        mtimeNs: 1n,
        ctimeNs: BigInt(written.length + 1),
        size: BigInt((await bytes()).length),
      }),
      close: async () => {},
      write: async (added: Uint8Array) => {
        const text = new TextDecoder().decode(added)
        await append(file, text)
        written.push(text)
        file.stat.size = (await bytes()).length
        return { bytesWritten: added.length }
      },
    }
  }
  vi.spyOn(await import('@/sync/vaultPathLinks'), 'nativeChunkPort').mockImplementation(
    (adapter) => {
      // The files on disk are behind the adapter, not behind the vault.
      if (!('queue' in adapter)) throw new Error('Not an adapter')
      return {
        fullPath: (path: string) => path,
        available: true,
        open: async (path: string) => port(path),
      } as never
    }
  )
  Object.assign(vault.adapter, {
    queue: (action: () => Promise<unknown>) => action(),
    reconcileInternalFile: async () => {},
  })
  const snapshot: ChatSnapshot = {
    metadata: { type: 'abele-chat', chatId: 'sample-chat', title: 'Sample' },
    messages: [{ id: 'one', role: 'user', timestamp: 1, content: 'a'.repeat(80_000) }],
    internalMessages: [],
  }
  const storage = ChatStorage.getInstance()
  const writer = new ChatLogWriter()
  const first = writer.plan(snapshot)
  const file = (await storage.saveChat(snapshot, first))!
  writer.commit(snapshot, first)
  snapshot.messages.push({ id: 'two', role: 'assistant', timestamp: 2, content: 'Two' })
  const next = writer.plan(snapshot)
  if (next.kind !== 'append') throw new Error('Expected append')
  const process = vi.spyOn(vault, 'process')
  await storage.saveChat(snapshot, next, file)
  expect(process).not.toHaveBeenCalled()
  expect(written).toEqual([next.data])
  expect((await storage.loadChat(file)).messages.map((m) => m.id)).toEqual(['one', 'two'])
})
