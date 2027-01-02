import {
  canAcknowledgeHistory,
  pendingApproval,
  terminalNodeActivity,
  assistantCompletion,
} from '@/chats/ChatActivity'
import { formatChatActivity } from '@/components/chatTree/formatChatActivity'
import { expect, it, vi } from 'vitest'
import { ChatActivityIndex, type SeenMark } from '@/chats/ChatActivityIndex'
import { chatActivity, compactElapsed } from '@/chats/ChatActivity'

it('keeps actionable prompts above work and counts the queue', () => {
  expect(chatActivity({ question: true, tool: true, queued: 2 })).toMatchObject({
    kind: 'question',
    queued: 2,
  })
  expect(chatActivity({ offline: true, approval: true }).kind).toBe('offline')
})

it('keeps unread completion independent of the current phase', () => {
  expect(chatActivity({ working: true, completionId: 'reply' })).toMatchObject({
    kind: 'working',
    unread: true,
  })
  expect(chatActivity({ completionId: 'reply', seen: 'reply', excerpt: 'Sample reply' }).kind).toBe(
    'idle'
  )
})

it('clamps clock skew and keeps missing timestamps unknown', () => {
  expect(compactElapsed(200, 100)).toEqual({ value: 0, unit: 'minute' })
  expect(compactElapsed(undefined, 100)).toBeUndefined()
  expect(compactElapsed(100, 7_200_100)).toEqual({ value: -2, unit: 'hour' })
})

it('bounds streamed time publications to the affected activity slot', () => {
  const index = new ChatActivityIndex()
  const streaming = index.retain('sample-stream')
  const idle = index.retain('sample-idle')
  const before = idle.value
  expect(index.retain('sample-stream')).toBe(streaming)

  vi.useFakeTimers()
  try {
    vi.setSystemTime(1000)
    index.publish('sample-stream', { at: 1000, writing: true })
    let last = streaming.value
    let publications = 1
    for (let i = 1; i <= 100; i++) {
      vi.setSystemTime(1000 + i * 10)
      index.publish('sample-stream', { at: Date.now(), writing: true })
      if (streaming.value !== last) publications++
      last = streaming.value
    }
    expect(publications).toBe(5)
    expect(idle.value).toBe(before)
    index.publish('sample-stream', { approval: true })
    expect(streaming.value.kind).toBe('approval')
  } finally {
    vi.useRealTimers()
  }
})

it('preserves the event time when a pane starts observing an existing state', () => {
  const index = new ChatActivityIndex()
  const activity = index.retain('sample-chat')
  index.publish('sample-chat', { at: 1000, working: true })
  index.publish('sample-chat', { at: 2000, approval: true }, false)
  expect(activity.value).toMatchObject({ kind: 'approval', at: 2000 })
})

it('shares a seen result without resolving a live question', () => {
  const save = vi.fn<(ids: string[]) => void>()
  const index = new ChatActivityIndex([], save, 1)
  const row = index.retain('sample-chat')
  index.publish('sample-chat', { completionId: 'sample-reply', question: true })
  index.acknowledge('sample-chat', 'sample-reply')
  expect(row.value).toMatchObject({ kind: 'question', unread: false })
  index.flush()
  expect(save).toHaveBeenCalledWith(['sample-reply'])
  index.release('sample-chat')
  const renamed = index.retain('sample-renamed')
  index.publish('sample-renamed', { completionId: 'sample-reply', excerpt: 'Sample reply' })
  expect(renamed.value).toMatchObject({ kind: 'idle', unread: false })
})

it('treats pre-pane results and helper results as seen', () => {
  const index = new ChatActivityIndex([], undefined, 2000)
  const chat = index.retain('sample-chat')
  index.publish('sample-chat', { completionId: 'old', completionAt: 1000 })
  expect(chat.value.unread).toBe(false)
  const helper = index.retain('run:sample-helper')
  index.publish('run:sample-helper', { completionId: 'recent', completionAt: 3000 })
  expect(helper.value.unread).toBe(false)
})

it('retains the first seen result after 256 more acknowledgements and reload', () => {
  let saved: string[] = []
  const index = new ChatActivityIndex([], (ids) => (saved = ids), 1)
  for (let i = 0; i <= 256; i++) index.acknowledge('sample-' + i, 'result-' + i)
  index.flush()
  const restored = new ChatActivityIndex(saved)
  const row = restored.retain('sample-0')
  restored.publish('sample-0', { completionId: 'result-0' })
  expect(row.value.unread).toBe(false)
})

it('describes an empty transcript without repeating a title', () => {
  expect(formatChatActivity(chatActivity({ empty: true }))).toBe('No messages yet')
})

it('shares a durable watermark across different openings of one chat', () => {
  let marks: SeenMark[] = []
  const index = new ChatActivityIndex([], undefined, 1, [], (next) => (marks = next))
  index.acknowledge('old-tab', 'answer', 'sample-identity', 2000)
  for (let i = 0; i < 257; i++)
    index.acknowledge('other-' + i, 'answer-' + i, 'other-chat-' + i, 3000)
  index.flush()
  const restored = new ChatActivityIndex([], undefined, 0, marks)
  const row = restored.retain('new-tab')
  restored.publish('new-tab', {
    identity: 'sample-identity',
    completionId: 'answer',
    completionAt: 2000,
  })
  expect(row.value.unread).toBe(false)
  restored.publish('new-tab', {
    identity: 'sample-identity',
    completionId: 'new-answer',
    completionAt: 2001,
  })
  expect(row.value.unread).toBe(true)
})

it('uses the head approval only while its message really awaits consent', () => {
  const calls = [{ id: 'first' }, { id: 'second' }]
  expect(
    pendingApproval(calls, [
      { toolCallId: 'first', toolStatus: 'approved' },
      { toolCallId: 'second', toolStatus: 'pending' },
    ])
  ).toBeUndefined()
  expect(pendingApproval(calls, [{ toolCallId: 'first', toolStatus: 'pending' }])).toEqual(calls[0])
})

it('classifies admitted failures and interruptions without inventing terminal prompts', () => {
  expect(terminalNodeActivity('needs-attention', 'interrupted')).toBe('interrupted')
  expect(terminalNodeActivity('needs-attention', 'failed')).toBe('error')
  expect(terminalNodeActivity('needs-attention', undefined)).toBeUndefined()
})

it('does not acknowledge the latest reply for a history search jump', () => {
  expect(canAcknowledgeHistory({ messageId: 'older' })).toBe(false)
  expect(canAcknowledgeHistory(undefined)).toBe(true)
})

it('never treats a stopped partial reply as completion', () => {
  expect(
    assistantCompletion([
      { id: 'partial', role: 'assistant', content: 'partial', incompleteReply: true },
    ])
  ).toBeUndefined()
})

it('skips unused pane storage and coalesces writes after first use', () => {
  vi.useFakeTimers()
  try {
    const save = vi.fn()
    const index = new ChatActivityIndex([], undefined, 0, [], save)
    index.acknowledge('sample', 'before', 'sample', 2)
    index.start(3)
    index.acknowledge('sample', 'after', 'sample', 4)
    index.acknowledge('sample', 'newer', 'sample', 5)
    expect(save).not.toHaveBeenCalled()
    vi.runAllTimers()
    expect(save).toHaveBeenCalledExactlyOnceWith([['sample', 5]])
  } finally {
    vi.useRealTimers()
  }
})

it('prunes missing conversations only when the pending batch is flushed', () => {
  const save = vi.fn()
  const index = new ChatActivityIndex([], undefined, 1, [], save, (id) => id === 'kept')
  index.acknowledge('old', 'old-result', 'old', 2, 'old.abchat')
  index.acknowledge('kept', 'kept-result', 'kept', 2, 'kept.abchat')
  expect(save).not.toHaveBeenCalled()
  index.flush()
  expect(save).toHaveBeenCalledExactlyOnceWith([['kept', 2, 'kept.abchat']])
})

it('shows a known completion without transcript text in the ordinary style', () => {
  const index = new ChatActivityIndex()
  const row = index.retain('run:sample-helper')
  index.publish('run:sample-helper', { completionId: 'sample-helper' })
  expect(row.value.unread).toBe(false)
  expect(formatChatActivity(row.value)).toBe('Finished')
  expect(
    formatChatActivity(chatActivity({ completionId: 'sample-result', seen: 'sample-result' }))
  ).toBe('Finished')
})

it('leaves an unknown unloaded conversation blank', () => {
  expect(formatChatActivity(chatActivity({}))).toBe('')
})
