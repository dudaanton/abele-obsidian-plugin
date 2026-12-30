/**
 * The `.abchat` log format: what a file holds, and what a save has to write.
 *
 * The point of the format is that a save costs what changed rather than what the conversation
 * weighs, so most of these are about the *plan* — whether a change appends one line, rewrites
 * the file, or does nothing at all.
 */
import { describe, it, expect, vi } from 'vitest'
import {
  serializeChat,
  serializeMetadata,
  parseChat,
  parseChatMetadata,
  ChatLogWriter,
  writtenChatMessages,
  CHAT_FORMAT_VERSION,
  type ChatSnapshot,
} from '@/ai/ChatLog'
import type { ChatMessage, ChatMetadata } from '@/ai/types'
import type { Message } from '@/ai/client'
import { cloneChatPath } from '@/ai/chatClone'

const metadata = (over: Partial<ChatMetadata> = {}): ChatMetadata =>
  ({ type: 'abele-chat', title: 'A chat', created: '2026-08-24', ...over }) as ChatMetadata

const message = (id: string, content = 'hello'): ChatMessage =>
  ({ id, role: 'user', content, timestamp: 1 }) as ChatMessage

const internal = (content: string): Message =>
  ({ role: 'assistant', content, timestamp: 1 }) as Message

const snapshot = (over: Partial<ChatSnapshot> = {}): ChatSnapshot => ({
  metadata: metadata(),
  messages: [message('m1')],
  internalMessages: [internal('one')],
  ...over,
})

it('compares committed records without allocating key arrays for the history', () => {
  const messages = Array.from({ length: 3000 }, (_, index) => message('sample-' + index))
  const writer = new ChatLogWriter()
  writer.adopt(parseChat(serializeChat(snapshot({ messages }))))
  const keys = vi.spyOn(Object, 'keys')
  let changed: boolean[]
  try {
    changed = messages.map((row) => writer.pageChanged(row))
  } finally {
    const calls = keys.mock.calls.length
    keys.mockRestore()
    expect(calls).toBe(0)
  }
  expect(changed).not.toContain(true)
})

it('yields during the first save of a large legacy branch and migrates it once', async () => {
  const opening = message('sample-opening')
  const active = { ...message('sample-active'), parentId: opening.id }
  const original = snapshot({
    messages: [
      opening,
      active,
      ...Array.from({ length: 64 }, (_, index) => ({
        ...message(`sample-sibling-${index}`, 'Sample archived tool output. '.repeat(32000)),
        parentId: opening.id,
      })),
    ],
    internalMessages: [],
  })
  const copy = cloneChatPath(original, active.id)!
  const originalWriter = new ChatLogWriter()
  originalWriter.adopt(parseChat(JSON.stringify(original)))
  const copyWriter = new ChatLogWriter()
  copyWriter.adopt(parseChat(serializeChat(copy)))

  const archived = original.messages[2]
  const content = archived.content
  const readContent = vi.fn(() => content)
  Object.defineProperty(archived, 'content', { enumerable: true, get: readContent })
  const started = performance.now()
  const pending = originalWriter.planCooperatively(original)
  const originalBlockingMs = performance.now() - started
  const readsBeforeYield = readContent.mock.calls.length
  const plan = await pending
  expect(readsBeforeYield).toBe(0)
  expect(plan.kind).toBe('rewrite')
  if (plan.kind !== 'rewrite') throw new Error('Expected legacy migration')
  expect(parseChat(plan.content).messages).toEqual(original.messages)
  await originalWriter.commitCooperatively(original, plan)
  original.messages.push(message('sample-next'))
  copy.messages.push(message('sample-copy-next'))
  const copyStarted = performance.now()
  const copyPlan = await copyWriter.planCooperatively(copy)
  console.info('LEGACY_CHAT_MIGRATION', {
    rewriteBytes: Buffer.byteLength(plan.content),
    originalBlockingMs,
    copyPlanMs: performance.now() - copyStarted,
    copyAppendBytes: copyPlan.kind === 'append' ? Buffer.byteLength(copyPlan.data) : 0,
  })
  expect(originalWriter.plan(original).kind).toBe('append')
  expect(copyPlan.kind).toBe('append')
})

describe('the file', () => {
  it('compacts obsolete large records even when their count is small', async () => {
    const opening = message('sample-opening')
    const reply = { ...message('sample-reply', 'Final sample response'), parentId: opening.id }
    const original = snapshot({ messages: [opening, reply] })
    const old =
      serializeChat({
        ...original,
        messages: [opening, { ...reply, content: 'Sample obsolete output. '.repeat(220000) }],
      }) +
      JSON.stringify({ k: 'msg', ...reply }) +
      '\n'
    const loaded = parseChat(old)
    const copy = cloneChatPath(original, reply.id)!
    const originalWriter = new ChatLogWriter()
    await originalWriter.adoptCooperatively(loaded)
    const copyWriter = new ChatLogWriter()
    copyWriter.adopt(parseChat(serializeChat(copy)))
    const next = { ...original, messages: [...original.messages, message('sample-next')] }
    copy.messages.push(message('sample-copy-next'))
    const compact = await originalWriter.planCooperatively(next)
    expect(compact.kind).toBe('rewrite')
    if (compact.kind !== 'rewrite') throw new Error('Expected obsolete records to be compacted')
    expect(parseChat(compact.content).messages).toEqual(next.messages)
    expect(copyWriter.plan(copy).kind).toBe('append')
    await originalWriter.commitCooperatively(next, compact)
    expect(originalWriter.plan(next).kind).toBe('noop')
    next.messages.push(message('sample-after-compaction'))
    expect(originalWriter.plan(next).kind).toBe('append')
    console.info('AGED_CHAT_COMPACTION', {
      originalLength: old.length,
      compactLength: compact.content.length,
    })
  })

  it('does not append a metadata delta when only object property order changed', () => {
    const state = snapshot({
      metadata: {
        type: 'abele-chat',
        title: 'Sample title',
        attention: { tools: {}, approvals: {} },
      },
    })
    const writer = new ChatLogWriter()
    writer.adopt(parseChat(serializeChat(state)))
    state.metadata = {
      attention: { approvals: {}, tools: {} },
      title: 'Sample title',
      type: 'abele-chat',
    }
    expect(writer.plan(state)).toEqual({ kind: 'noop' })
  })

  it('extracts display updates from committed plan bytes rather than later edits', async () => {
    const state = snapshot()
    const writer = new ChatLogWriter()
    writer.commit(state, writer.plan(state))
    state.messages[0].content = 'Committed sample'
    state.internalMessages.push(internal('Private sample context'))
    const plan = writer.plan(state)
    expect(plan.kind).toBe('append')
    if (plan.kind === 'noop') throw new Error('Expected a write')
    state.messages[0].content = 'Later sample edit'
    const written = await writtenChatMessages(plan)
    expect(written.messages.map((message) => message.content)).toEqual(['Committed sample'])
    expect(written.hasInternalMessages).toBe(true)
  })

  it('is one record per line, starting with the version', () => {
    const lines = serializeChat(snapshot()).trim().split('\n')

    expect(lines).toHaveLength(3)
    expect(JSON.parse(lines[0])).toMatchObject({
      v: CHAT_FORMAT_VERSION,
      k: 'meta',
      title: 'A chat',
    })
    expect(JSON.parse(lines[1])).toMatchObject({ k: 'msg', id: 'm1' })
    expect(JSON.parse(lines[2])).toMatchObject({ k: 'int', content: 'one' })
  })

  it('reads back what it wrote', () => {
    const original = snapshot({
      messages: [message('m1'), message('m2', 'second')],
      internalMessages: [internal('one'), internal('two')],
    })

    const parsed = parseChat(serializeChat(original))

    expect(parsed.version).toBe(2)
    expect(parsed.metadata).toEqual(original.metadata)
    expect(parsed.messages).toEqual(original.messages)
    expect(parsed.internalMessages).toEqual(original.internalMessages)
  })

  it('lets a later record for a message win, in the message-s original place', () => {
    const content = serializeChat(
      snapshot({ messages: [message('m1', 'first'), message('m2', 'second')] })
    )
    const edited = content + JSON.stringify({ k: 'msg', ...message('m1', 'edited') }) + '\n'

    const parsed = parseChat(edited)

    expect(parsed.messages.map((m) => m.content)).toEqual(['edited', 'second'])
  })

  it('lets a later metadata record win', () => {
    const content =
      serializeChat(snapshot()) +
      JSON.stringify({ v: CHAT_FORMAT_VERSION, k: 'meta', ...metadata({ title: 'Renamed' }) }) +
      '\n'

    expect(parseChat(content).metadata?.title).toBe('Renamed')
  })

  it('reads both records where one was added straight after another', () => {
    const message = (id: string) => ({ id, role: 'user' as const, content: id, timestamp: 1 })
    const lines = serializeChat({
      metadata: { type: 'abele-chat' },
      messages: [message('one'), message('two'), message('three')],
      internalMessages: [],
    }).split('\n')
    const parsed = parseChat(lines[0] + '\n' + lines.slice(1).join(''))
    expect(parsed.messages.map(({ id }) => id)).toEqual(['one', 'two', 'three'])
  })

  it('loses only the torn line when a write was cut short', () => {
    // The whole point of appending: a crash costs one record, not the conversation.
    const content = serializeChat(snapshot()) + '{"k":"int","content":"half w'

    const parsed = parseChat(content)

    expect(parsed.damaged).toBe(1)
    expect(parsed.messages).toHaveLength(1)
    expect(parsed.internalMessages).toHaveLength(1)
  })
})

describe('a file written by an older build', () => {
  const legacy = {
    metadata: metadata({ title: 'Old chat' }),
    messages: [message('m1')],
    internalMessages: [internal('one')],
  }

  it('is read as version 1 when pretty-printed, as it was written', () => {
    const parsed = parseChat(JSON.stringify(legacy, null, 2))

    expect(parsed.version).toBe(1)
    expect(parsed.metadata?.title).toBe('Old chat')
    expect(parsed.messages).toEqual(legacy.messages)
    expect(parsed.internalMessages).toEqual(legacy.internalMessages)
  })

  it('is read as version 1 even on a single line', () => {
    const parsed = parseChat(JSON.stringify(legacy))

    expect(parsed.version).toBe(1)
    expect(parsed.messages).toEqual(legacy.messages)
  })

  it('yields while adopting a long older-format conversation', async () => {
    const parsed = parseChat(
      JSON.stringify({
        ...legacy,
        messages: Array.from({ length: 100 }, (_, i) => message(`m${i}`, 'x'.repeat(1000))),
      })
    )
    const writer = new ChatLogWriter()
    let settled = false
    const adopting = writer.adoptCooperatively(parsed).then(() => {
      settled = true
    })
    await Promise.resolve()
    expect(settled).toBe(false)
    await adopting
  })

  it('reports an unreadable file as empty rather than throwing', () => {
    expect(parseChat('not json at all').messages).toEqual([])
  })
})

describe('planning a save', () => {
  it('writes the whole conversation when the file is new', () => {
    const writer = new ChatLogWriter()

    const plan = writer.plan(snapshot())

    expect(plan.kind).toBe('rewrite')
  })

  it.each(['rewrite', 'append'] as const)(
    'commits only serialized state when live data changes during a %s write',
    (kind) => {
      const writer = new ChatLogWriter()
      const state = snapshot({ metadata: metadata({ anchor: { note: 'sample-note.md' } }) })
      let file = ''
      if (kind === 'append') {
        file = serializeChat(state)
        writer.adopt(parseChat(file))
        state.messages[0].content = 'Sample revised question'
      }
      const planned = writer.plan(state)
      expect(planned.kind).toBe(kind)

      // The file operation has the serialized bytes already, but live objects keep changing.
      state.messages[0].interceptorChat = [
        { id: 'sample-review', role: 'assistant', content: 'Sample review', timestamp: 2 },
      ]
      state.metadata.anchor!.note = 'sample-renamed-note.md'
      state.internalMessages.push(internal('Sample later answer'))
      if (planned.kind === 'rewrite') file = planned.content
      else if (planned.kind === 'append') file += planned.data
      writer.commit(state, planned)

      const pending = writer.plan(state)
      expect(pending.kind).not.toBe('noop')
      if (pending.kind === 'rewrite') file = pending.content
      else if (pending.kind === 'append') file += pending.data
      writer.commit(state, pending)
      const reopened = parseChat(file)
      expect(reopened.messages).toEqual(state.messages)
      expect(reopened.metadata).toEqual(state.metadata)
      expect(reopened.internalMessages).toEqual(state.internalMessages)
      expect(writer.plan(state).kind).toBe('noop')
    }
  )

  it('writes nothing at all when nothing changed', () => {
    const writer = new ChatLogWriter()
    const state = snapshot()
    writer.commit(state, writer.plan(state))

    expect(writer.plan(state).kind).toBe('noop')
  })

  it('appends only the new internal messages', () => {
    const writer = new ChatLogWriter()
    const before = snapshot()
    writer.commit(before, writer.plan(before))

    const after = { ...before, internalMessages: [...before.internalMessages, internal('two')] }
    const plan = writer.plan(after)

    expect(plan.kind).toBe('append')
    expect(plan.kind === 'append' && plan.data.trim().split('\n')).toEqual([
      JSON.stringify({ k: 'int', ...internal('two') }),
    ])
  })

  it('appends only the message that changed', () => {
    const writer = new ChatLogWriter()
    const before = snapshot({ messages: [message('m1'), message('m2')] })
    writer.commit(before, writer.plan(before))

    const after = { ...before, messages: [message('m1'), message('m2', 'answered')] }
    const plan = writer.plan(after)

    expect(plan.kind === 'append' && plan.data.trim().split('\n')).toHaveLength(1)
    expect(plan.kind === 'append' && plan.data).toContain('answered')
  })

  it('appends one line when only the metadata moved', () => {
    // Switching branch changes a single field; it used to rewrite the entire file.
    const writer = new ChatLogWriter()
    const before = snapshot()
    writer.commit(before, writer.plan(before))

    const after = { ...before, metadata: metadata({ activeLeafId: 'm1' }) }
    const plan = writer.plan(after)

    expect(plan.kind === 'append' && plan.data.trim().split('\n')).toHaveLength(1)
  })

  it('rewrites the file once the log outgrows the conversation', () => {
    const writer = new ChatLogWriter()
    let state = snapshot()
    writer.commit(state, writer.plan(state))

    // Repeatedly rewriting the same message piles up records without adding anything live.
    let plan = writer.plan(state)
    for (let i = 0; i < 20; i++) {
      state = { ...state, messages: [message('m1', `edit ${i}`)] }
      plan = writer.plan(state)
      writer.commit(state, plan)
      if (plan.kind === 'rewrite') break
    }

    expect(plan.kind).toBe('rewrite')
    expect(parseChat(plan.kind === 'rewrite' ? plan.content : '').records).toBe(3)
  })

  it('builds a readable file out of the writes it planned', () => {
    // The plans are only correct if the file they produce reads back as the conversation.
    const writer = new ChatLogWriter()
    let state = snapshot()
    let file = ''

    const apply = (next: ChatSnapshot) => {
      state = next
      const plan = writer.plan(state)
      if (plan.kind === 'rewrite') file = plan.content
      else if (plan.kind === 'append') file += plan.data
      writer.commit(state, plan)
    }

    apply(state)
    apply({ ...state, internalMessages: [...state.internalMessages, internal('two')] })
    apply({ ...state, messages: [...state.messages, message('m2', 'second')] })
    apply({ ...state, messages: [message('m1', 'edited'), message('m2', 'second')] })
    apply({ ...state, metadata: metadata({ title: 'Renamed', activeLeafId: 'm2' }) })

    const parsed = parseChat(file)

    expect(parsed.metadata?.title).toBe('Renamed')
    expect(parsed.messages.map((m) => [m.id, m.content])).toEqual([
      ['m1', 'edited'],
      ['m2', 'second'],
    ])
    expect(parsed.internalMessages.map((m) => m.content)).toEqual(['one', 'two'])
  })

  it('appends to a file it has just read', () => {
    const writer = new ChatLogWriter()
    const state = snapshot()
    writer.adopt(parseChat(serializeChat(state)))

    const after = { ...state, internalMessages: [...state.internalMessages, internal('two')] }

    expect(writer.plan(after).kind).toBe('append')
  })

  it.each(['reopened file', 'cached file'] as const)(
    'keeps comparison state and appends safely after an interrupted write to a %s',
    (source) => {
      const writer = new ChatLogWriter()
      const state = snapshot()
      const content = serializeChat(state)
      const parsed = parseChat(content)
      if (source === 'reopened file') writer.adopt(parsed)
      else writer.commit(state, writer.plan(state))
      expect(writer.matches(parsed)).toBe(true)
      expect(writer.plan(state).kind).toBe('noop')

      // Only intact main-file records are adopted; a failed append still needs a line break.
      writer.interrupted()
      expect(writer.matches(parsed)).toBe(true)
      state.internalMessages.push(internal('two'))
      const plan = writer.plan(state)
      expect(plan.kind).toBe('append')
      if (plan.kind !== 'append') throw new Error('Expected an append after reopening')
      expect(plan.data.startsWith('\n')).toBe(true)
      expect(parseChat(content + plan.data).internalMessages).toEqual(state.internalMessages)
      writer.commit(state, plan)
      expect(writer.plan(state).kind).toBe('noop')
    }
  )

  it('rewrites a file written by an older build, migrating it', () => {
    const writer = new ChatLogWriter()
    const state = snapshot()
    writer.adopt(parseChat(JSON.stringify(state, null, 2)))

    const plan = writer.plan(state)

    expect(plan.kind).toBe('rewrite')
    expect(parseChat(plan.kind === 'rewrite' ? plan.content : '').version).toBe(2)
  })
})

describe('a comment chat', () => {
  it('round-trips its kind and anchor through the log', () => {
    const snap = snapshot({
      metadata: metadata({ kind: 'comment', anchor: { note: 'Notes/A.md', quote: 'a passage' } }),
    })

    const parsed = parseChat(serializeChat(snap))

    expect(parsed.metadata?.kind).toBe('comment')
    expect(parsed.metadata?.anchor).toEqual({ note: 'Notes/A.md', quote: 'a passage' })
  })

  it('leaves a cursor comment without a quote', () => {
    const snap = snapshot({
      metadata: metadata({ kind: 'comment', anchor: { note: 'Notes/A.md' } }),
    })

    const parsed = parseChat(serializeChat(snap))

    expect(parsed.metadata?.anchor).toEqual({ note: 'Notes/A.md' })
  })

  it('takes a new metadata record rather than a rewrite when its note moves', () => {
    const original = serializeChat(
      snapshot({ metadata: metadata({ kind: 'comment', anchor: { note: 'Old.md' } }) })
    )

    const updated =
      original + serializeMetadata(metadata({ kind: 'comment', anchor: { note: 'New.md' } }))

    expect(parseChatMetadata(updated)?.anchor).toEqual({ note: 'New.md' })
    expect(parseChat(updated).messages).toHaveLength(1)
  })
})

describe('append preparation work', () => {
  it.each([Infinity, -Infinity, NaN])(
    'keeps JSON-normalized numeric tool parameters clean: %s',
    (value) => {
      const state = snapshot({ messages: [message('sample-old')] })
      state.messages[0].toolParams = { value }
      const writer = new ChatLogWriter()
      writer.adopt(parseChat(serializeChat(state)))
      expect(writer.plan(state).kind).toBe('noop')
    }
  )

  it('detects changes to nested discriminator-named tool parameters', () => {
    const state = snapshot({ messages: [message('sample-old')] })
    state.messages[0].toolParams = { nested: { k: 'before' } }
    const writer = new ChatLogWriter()
    writer.adopt(parseChat(serializeChat(state)))
    ;(state.messages[0].toolParams.nested as { k: string }).k = 'after'
    const plan = writer.plan(state)
    expect(plan.kind).toBe('append')
    if (plan.kind === 'append') expect(plan.data).toContain('after')
  })

  it('does not serialize unchanged historical visible messages', () => {
    const state = snapshot({
      messages: Array.from({ length: 2000 }, (_, i) =>
        message(`sample-${i}`, 'sample '.repeat(820))
      ),
    })
    const writer = new ChatLogWriter()
    writer.adopt(parseChat(serializeChat(state)))
    state.messages.push(message('sample-new', 'Sample new turn'))
    const stringify = vi.spyOn(JSON, 'stringify')
    try {
      const plan = writer.plan(state)
      expect(plan.kind).toBe('append')
      const visible = stringify.mock.calls.filter(
        ([value]) => value && typeof value === 'object' && 'k' in value && value.k === 'msg'
      )
      expect(visible).toHaveLength(1)
    } finally {
      stringify.mockRestore()
    }
  })

  it('detects in-place nested edits after a pending append has committed', () => {
    const state = snapshot({ messages: [message('sample-old')] })
    const writer = new ChatLogWriter()
    writer.adopt(parseChat(serializeChat(state)))
    state.messages[0].toolParams = { sample: { text: 'before' } }
    const pending = writer.plan(state)
    ;(state.messages[0].toolParams.sample as { text: string }).text = 'after'
    writer.commit(state, pending)
    const next = writer.plan(state)
    expect(next.kind).toBe('append')
    if (next.kind === 'append') expect(next.data).toContain('after')
  })
})

it('yields before planning a large private append with few visible messages', async () => {
  const writer = new ChatLogWriter()
  const original = snapshot()
  const bytes = serializeChat(original)
  writer.adopt(parseChat(bytes))
  const readContent = vi.fn(() => 'Sample private output')
  const pendingMessages = Array.from({ length: 600 }, () => ({
    ...internal(''),
    get content() {
      return readContent()
    },
  }))
  const next = snapshot({ internalMessages: [...original.internalMessages, ...pendingMessages] })

  const pending = writer.planCooperatively(next)
  const readsBeforeYield = readContent.mock.calls.length
  const plan = await pending

  expect(readsBeforeYield).toBe(0)
  if (plan.kind !== 'append') throw Error('Expected private records to append')
  const committed = parseChat(bytes + plan.data)
  expect(committed.internalMessages).toEqual(next.internalMessages)
  writer.commit(next, plan)
  expect(writer.plan(next).kind).toBe('noop')
})

it('yields before checkpointing a large append and publishes only committed records', async () => {
  const writer = new ChatLogWriter()
  const original = snapshot()
  const before = parseChat(serializeChat(original))
  writer.adopt(before)
  const next = snapshot({
    metadata: metadata({ title: 'Sample continuation' }),
    messages: [
      ...original.messages,
      ...Array.from({ length: 500 }, (_, i) =>
        message('sample-' + i, 'Sample output '.repeat(100))
      ),
    ],
    internalMessages: [...original.internalMessages, internal('Sample summary')],
  })
  const plan = writer.plan(next)
  if (plan.kind !== 'append') throw new Error('Expected an append')
  const pending = writer.commitCooperatively(next, plan)
  await Promise.resolve()
  const unchanged = writer.matches(before)
  next.messages.push(message('sample-in-flight'))
  await pending
  expect(unchanged).toBe(true)
  expect(writer.matches(parseChat(serializeChat(original) + plan.data))).toBe(true)
  const remaining = writer.plan(next)
  if (remaining.kind !== 'append') throw new Error('Expected outstanding work')
  expect(remaining.data.trim().split('\n')).toHaveLength(1)
  expect(remaining.data).toContain('sample-in-flight')
})

it('keeps bounded writer evidence for large private records and detects same-length edits', () => {
  const snapshot: ChatSnapshot = {
    metadata: metadata(),
    messages: [message('sample')],
    internalMessages: [{ role: 'user', content: 'A'.repeat(500_000), timestamp: 1 }],
  }
  const writer = new ChatLogWriter()
  const original = serializeChat(snapshot)
  writer.adopt(parseChat(original))
  const changed = original.replace('AAAA', 'ABAA')
  expect(writer.matches(parseChat(changed))).toBe(false)
  expect(writer.matches(parseChat(original))).toBe(true)
  expect(JSON.stringify(writer).length).toBeLessThan(8192)
  snapshot.internalMessages.push({ role: 'user', content: 'B'.repeat(500_000), timestamp: 2 })
  const plan = writer.plan(snapshot)
  writer.commit(snapshot, plan)
  expect(writer.matches(parseChat(serializeChat(snapshot)))).toBe(true)
  expect(JSON.stringify(writer).length).toBeLessThan(8192)
})

describe('private rows two sessions of a chat add to one file', () => {
  const said = (id: string, parentId?: string): ChatMessage => ({
    id,
    parentId,
    role: 'user',
    content: `said ${id}`,
    timestamp: 1,
  })
  const row = (id: string): Message => ({
    role: 'user',
    content: `said ${id}`,
    timestamp: 1,
    chatMessageId: id,
  })
  const messages = [said('m1'), said('m2', 'm1'), said('m3', 'm1')]
  const metadata = { type: 'abele-chat' as const, title: 'Sample' }

  it.each([
    ['the same row', 'm1', true],
    ['the answer to it', 'm2', true],
    ['a row of a message it has nothing to do with', 'm3', false],
  ])('refuses one after %s: %s', (_name, there, refused) => {
    const file = parseChat(serializeChat({ metadata, messages, internalMessages: [] }))
    const log = new ChatLogWriter()
    log.adopt(file)
    const added = there === 'm3' ? 'm2' : 'm1'
    const plan = log.plan({ metadata, messages, internalMessages: [row(added)] })
    const now = parseChat(serializeChat({ metadata, messages, internalMessages: [row(there)] }))
    expect(log.wouldRepeat(now, plan)).toBe(refused)
  })
})
