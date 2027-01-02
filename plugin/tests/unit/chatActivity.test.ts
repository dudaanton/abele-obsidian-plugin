import { expect, it, vi } from 'vitest'
import { ChatActivityIndex } from '@/chats/ChatActivityIndex'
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
  expect(chatActivity({ completionId: 'reply', seen: 'reply' }).kind).toBe('idle')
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
  const index = new ChatActivityIndex([], save)
  const row = index.retain('sample-chat')
  index.publish('sample-chat', { completionId: 'sample-reply', question: true })
  index.acknowledge('sample-chat', 'sample-reply')
  expect(row.value).toMatchObject({ kind: 'question', unread: false })
  expect(save).toHaveBeenCalledWith(['sample-reply'])
  index.release('sample-chat')
  const renamed = index.retain('sample-renamed')
  index.publish('sample-renamed', { completionId: 'sample-reply' })
  expect(renamed.value).toMatchObject({ kind: 'idle', unread: false })
})
