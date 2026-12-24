import { expect, it } from 'vitest'
import { projectInterruptedTools } from '@/ai/client/toolInterruption'
import type { Message } from '@/ai/client'

const user = (content: string): Message => ({ role: 'user', content, timestamp: 1 })
const call = (id: string) =>
  ({
    role: 'assistant',
    content: [{ type: 'toolCall', id, name: 'sample', arguments: {} }],
    timestamp: 2,
  }) as unknown as Message
const result = (toolCallId: string, text: string): Message => ({
  role: 'toolResult',
  toolCallId,
  toolName: 'sample',
  content: [{ type: 'text', text }],
  isError: false,
  timestamp: 3,
})
const results = (messages: Message[]) => messages.filter((m) => m.role === 'toolResult')
const stopped = new Map([['call-1', 'interrupted' as const]])

it('answers a stopped call once when its result comes after the next message', () => {
  const history = [user('first'), call('call-1'), user('second'), result('call-1', 'stopped')]
  const projected = projectInterruptedTools(history, stopped)
  expect(results(projected)).toHaveLength(1)
  expect(projected.map((m) => m.role)).toEqual(['user', 'assistant', 'toolResult', 'user'])
  // What is projected twice, as a compaction does with what it keeps, stays the same.
  expect(projectInterruptedTools(projected, stopped)).toEqual(projected)
})

it('still answers a later call that repeats the id', () => {
  const history = [
    call('call-1'),
    user('second'),
    result('call-1', 'stopped'),
    call('call-1'),
    result('call-1', 'done'),
  ]
  expect(results(projectInterruptedTools(history, stopped))).toHaveLength(2)
})
