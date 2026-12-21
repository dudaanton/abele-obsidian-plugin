import { expect, it } from 'vitest'
import { ChatPages } from '@/ai/chatPages'
import type { ChatSnapshot } from '@/ai/ChatLog'

it('opens only the recent page and keeps every archived page reachable', async () => {
  const files = new Map<string, string>()
  const reads: string[] = []
  const pages = new ChatPages({
    read: async (key) => {
      reads.push(key)
      return files.get(key) ?? null
    },
    write: async (key, value) => {
      files.set(key, value)
    },
  })
  for (const count of [503, 25150, 100600]) {
    const messages = Array.from({ length: count }, (_, i) => ({
      id: `sample-${i}`,
      parentId: i ? `sample-${i - 1}` : undefined,
      role: 'user' as const,
      content: `Sample ${i}`,
      timestamp: i,
    }))
    const snapshot: ChatSnapshot = {
      metadata: {
        type: 'abele-chat',
        activeLeafId: messages.at(-1)!.id,
        attention: {
          tools: Object.fromEntries(messages.map((message) => [message.id, 'done' as const])),
        },
      },
      messages,
      internalMessages: [],
    }
    await pages.write('sample', String(count), snapshot)
    reads.length = 0
    const opened = await pages.open('sample', String(count))
    expect(opened).not.toBeNull()
    expect(reads.length).toBe(2)
    expect(opened!.snapshot.messages.length).toBeLessThanOrEqual(500)
    expect(opened!.snapshot.metadata!.attention!.tools).toEqual({})
    expect(JSON.stringify(opened!.snapshot.metadata).length).toBeLessThan(500)
    expect(opened!.snapshot.messages.at(-1)!.id).toBe(`sample-${count - 1}`)
    const restored = [...opened!.snapshot.messages]
    while (opened!.remaining) restored.unshift(...(await opened!.older()))
    expect(restored).toEqual(messages)
    expect(await pages.open('sample', 'changed')).toBeNull()
  }
})

it('does not publish an incomplete generation', async () => {
  const files = new Map<string, string>()
  let fail = false
  const pages = new ChatPages({
    read: async (key) => files.get(key) ?? null,
    write: async (key, value) => {
      if (fail && !key.endsWith('/head')) throw new Error('Sample interrupted write')
      files.set(key, value)
    },
  })
  const snapshot: ChatSnapshot = {
    metadata: { type: 'abele-chat', activeLeafId: 'sample' },
    messages: [{ id: 'sample', role: 'user', content: 'Preserved', timestamp: 1 }],
    internalMessages: [],
  }
  await pages.write('sample', 'before', snapshot)
  fail = true
  await expect(pages.write('sample', 'after', snapshot)).rejects.toThrow('interrupted')
  expect(await pages.open('sample', 'after')).toBeNull()
  expect((await pages.open('sample', 'before'))!.snapshot.messages[0].content).toBe('Preserved')
})

it('reuses unchanged archive pages when appending or saving metadata', async () => {
  const files = new Map<string, string>()
  const writes: string[] = []
  const pages = new ChatPages({
    read: async (key) => files.get(key) ?? null,
    write: async (key, value) => {
      writes.push(key)
      files.set(key, value)
    },
    remove: async (key) => {
      files.delete(key)
    },
  })
  const messages = Array.from({ length: 2050 }, (_, i) => ({
    id: `sample-${i}`,
    parentId: i ? `sample-${i - 1}` : undefined,
    role: 'user' as const,
    content: 'Sample',
    timestamp: i,
  }))
  const snapshot: ChatSnapshot = {
    metadata: { type: 'abele-chat' },
    messages,
    internalMessages: [],
  }
  await pages.write('sample', '1', snapshot)
  writes.length = 0
  messages.push({
    id: 'later',
    parentId: messages.at(-1)!.id,
    role: 'user',
    content: 'Later',
    timestamp: 3000,
  })
  await pages.write('sample', '2', snapshot, { baseRevision: '1', ids: new Set(['later']) })
  expect(writes).toHaveLength(2)
  expect(files.size).toBe(6)
  writes.length = 0
  snapshot.metadata.title = 'Sample title'
  await pages.write('sample', '3', snapshot, { baseRevision: '2', ids: new Set() })
  expect(writes).toEqual(['sample/head'])
  const opened = (await pages.open('sample', '3'))!
  const all = [...opened.snapshot.messages]
  while (opened.remaining) all.unshift(...(await opened.older()))
  expect(all).toEqual(messages)
})

it('advances the tail from committed records without reading archive pages', async () => {
  const files = new Map<string, string>()
  const reads: string[] = []
  const pages = new ChatPages({
    read: async (key) => {
      reads.push(key)
      return files.get(key) ?? null
    },
    write: async (key, value) => {
      files.set(key, value)
    },
    remove: async (key) => {
      files.delete(key)
    },
  })
  const messages = Array.from({ length: 1000 }, (_, i) => ({
    id: `sample-${i}`,
    parentId: i ? `sample-${i - 1}` : undefined,
    role: 'user' as const,
    content: 'Sample message',
    timestamp: i,
  }))
  const metadata = { type: 'abele-chat' as const }
  await pages.write('sample', 'before', { messages, metadata, internalMessages: [] })
  const edited = { ...messages[999], content: 'Sample edit' }
  const added = { ...edited, id: 'later', parentId: edited.id }
  reads.length = 0
  await pages.append('sample', 'before', 'after', metadata, [edited, added], true, () => true)
  expect(reads).toEqual(['sample/head', expect.stringMatching(/\/1$/)])
  const opened = await pages.open('sample', 'after')
  expect(opened?.snapshot.messages).toEqual([added])
  expect(opened?.hasInternalMessages).toBe(true)
  expect((await opened?.older())?.at(-1)).toEqual(edited)
  expect(await opened?.older()).toEqual(messages.slice(0, 500))
})

it('removes an unpublished generation after an interrupted cache write', async () => {
  const files = new Map<string, string>()
  let writes = 0,
    failAt = Infinity
  const pages = new ChatPages({
    read: async (key) => files.get(key) ?? null,
    write: async (key, value) => {
      if (++writes === failAt) throw new Error('Sample quota failure')
      files.set(key, value)
    },
    removePrefix: async (prefix) => {
      for (const key of files.keys()) if (key.startsWith(prefix)) files.delete(key)
    },
  })
  const messages = Array.from({ length: 501 }, (_, i) => ({
    id: `sample-${i}`,
    parentId: i ? `sample-${i - 1}` : undefined,
    role: 'user' as const,
    content: 'Sample',
    timestamp: i,
  }))
  const snapshot: ChatSnapshot = {
    metadata: { type: 'abele-chat' },
    messages,
    internalMessages: [],
  }
  await pages.write('sample', '1', snapshot)
  const held = files.size
  failAt = writes + 2
  await expect(pages.write('sample', '2', snapshot)).rejects.toThrow('quota')
  expect(files.size).toBe(held)
  expect((await pages.open('sample', '1'))!.snapshot.messages[0].id).toBe('sample-500')
})

it('does not use a tail for a branch or an interior active leaf', async () => {
  const files = new Map<string, string>()
  const pages = new ChatPages({
    read: async (key) => files.get(key) ?? null,
    write: async (key, value) => {
      files.set(key, value)
    },
  })
  const messages = [
    { id: 'root', role: 'user' as const, content: 'Sample', timestamp: 1 },
    { id: 'first', parentId: 'root', role: 'assistant' as const, content: 'First', timestamp: 2 },
    { id: 'second', parentId: 'root', role: 'assistant' as const, content: 'Second', timestamp: 3 },
  ]
  await pages.write('branch', '1', {
    metadata: { type: 'abele-chat' },
    messages,
    internalMessages: [],
  })
  expect(await pages.open('branch', '1')).toBeNull()
  await pages.write('interior', '1', {
    metadata: { type: 'abele-chat', activeLeafId: 'root' },
    messages: messages.slice(0, 2),
    internalMessages: [],
  })
  expect(await pages.open('interior', '1')).toBeNull()
})

it('projects settled attention without resurrecting archived approvals', async () => {
  const files = new Map<string, string>()
  const pages = new ChatPages({
    read: async (key) => files.get(key) ?? null,
    write: async (key, value) => {
      files.set(key, value)
    },
  })
  await pages.write('sample', '1', {
    metadata: {
      type: 'abele-chat',
      attention: {
        resolved: ['old-call', 'old-error'],
        tools: { 'old-call': 'interrupted', 'live-call': 'interrupted' },
        approvals: { 'old-call': 1, 'live-call': 2 },
        errors: [{ id: 'old-error', at: 1, text: 'Sample failure' }],
      },
      pendingToolCalls: [
        { id: 'old-call', name: 'node_read', arguments: {} },
        { id: 'live-call', name: 'node_read', arguments: {} },
      ],
    },
    messages: [{ id: 'sample', role: 'user', content: 'Sample', timestamp: 1 }],
    internalMessages: [],
  })
  const metadata = (await pages.open('sample', '1'))!.snapshot.metadata!
  const attention = metadata.attention!
  expect(metadata.pendingToolCalls?.map((call) => call.id)).toEqual(['live-call'])
  expect(attention.resolved).toBeUndefined()
  expect(attention.tools).toEqual({ 'live-call': 'interrupted' })
  expect(attention.approvals).toEqual({ 'live-call': 2 })
  expect(attention.errors![0].seen).toBe(true)
})
