import { describe, expect, it } from 'vitest'
import { chatRenderCost } from '@/ai/chatRenderCost'
import type { ChatMessage } from '@/ai/types'
import { computed, ref } from 'vue'
import { useChatRenderWindow } from '@/composables/useChatRenderWindow'

describe('collapsed rendering cost', () => {
  it('bounds bookkeeping for folded calls as well as the mounted row count', () => {
    const messages: ChatMessage[] = []
    for (let turn = 0; turn < 50; turn++) {
      for (let call = 0; call < 500; call++)
        messages.push({
          id: `sample-${turn}-${call}`,
          role: 'tool-call',
          timestamp: messages.length,
          content: '',
          toolName: 'node_read',
          toolParams: { path: 'Sample/file.ts' },
          toolStatus: 'approved',
        })
      messages.push({
        id: `answer-${turn}`,
        role: 'assistant',
        content: 'Sample answer',
        timestamp: messages.length,
      })
    }
    const window = useChatRenderWindow(
      () => messages,
      () => true,
      30,
      90,
      chatRenderCost(messages, () => false)
    )
    expect(window.visible.value.length).toBeLessThanOrEqual(600)
    expect(window.visible.value.at(-1)?.id).toBe('answer-49')
    expect(window.hasOlder.value).toBe(true)
  })
  it('keeps canonical groups across results, turn boundaries and independent tool lines', () => {
    const messages = ref<ChatMessage[]>([
      { id: 'orphan', role: 'tool-result', content: '', timestamp: 0 },
      { id: 'first', role: 'tool-call', content: '', timestamp: 1 },
      { id: 'result', role: 'tool-result', content: '', timestamp: 2 },
      { id: 'second', role: 'tool-call', content: '', timestamp: 3 },
      { id: 'other-turn', role: 'tool-call', content: '', timestamp: 4, nodeTurnId: 'other' },
      { id: 'other-result', role: 'tool-result', content: '', timestamp: 5 },
      { id: 'obsidian:letter', role: 'tool-call', content: '', timestamp: 6, toolName: 'delegate' },
      { id: 'letter-result', role: 'tool-result', content: '', timestamp: 7 },
      { id: 'summary', role: 'system', content: 'Sample summary', timestamp: 8 },
    ])
    const cost = chatRenderCost(messages.value, () => false)
    expect(messages.value.map((m) => cost.runFor(m)?.id)).toEqual([
      undefined,
      'first',
      'first',
      'first',
      'other-turn',
      'other-turn',
      undefined,
      undefined,
      undefined,
    ])
    // A cached group may be shortened, split or joined without replacing the array.
    messages.value.splice(2, 1)
    expect(cost.runFor(messages.value[2])?.calls.map((m) => m.id)).toEqual(['first', 'second'])
    messages.value[2].nodeTurnId = 'new'
    expect(cost.runFor(messages.value[2])?.id).toBe('second')
    messages.value.splice(2)
    expect(cost.runFor(messages.value[1])?.calls.map((m) => m.id)).toEqual(['first'])
  })
  it('does not inspect hidden tool payloads to locate a tail page', () => {
    let inspected = 0
    const calls = Array.from({ length: 5000 }, (_, i) => ({
      id: `sample-${i}`,
      role: i % 2 ? 'assistant' : 'tool-call',
      content: 'Sample',
      toolName: 'read',
      get toolParams() {
        inspected++
        return { path: 'Samples/shared.md' }
      },
      toolStatus: 'approved',
      toolResult: 'Sample result',
    })) as ChatMessage[]
    const cost = chatRenderCost(calls, () => false)
    expect(inspected).toBe(0)
    expect(cost(4970, 5000)).toBe(45)
    expect(inspected).toBeLessThanOrEqual(15)
    expect(cost(0, 5000, 30)).toBeGreaterThan(30)
    expect(inspected).toBeLessThanOrEqual(15)
  })
  it('updates a queried group when a tool changes without evaluating other groups', () => {
    const calls = ref<ChatMessage[]>([
      {
        id: 'first',
        role: 'tool-call',
        content: '',
        timestamp: 1,
        toolName: 'read',
        toolParams: { path: 'Sample/a.md' },
      },
      {
        id: 'second',
        role: 'tool-call',
        content: '',
        timestamp: 2,
        toolName: 'read',
        toolParams: { path: 'Sample/a.md' },
      },
    ])
    const open = ref(false)
    const cost = computed(() => chatRenderCost(calls.value, () => open.value))
    expect(cost.value(0, 2)).toBe(2)
    open.value = true
    expect(cost.value(0, 2)).toBe(3)
    open.value = false
    calls.value[1].toolParams = { path: 'Sample/b.md' }
    expect(cost.value(0, 2)).toBe(3)
  })
  it('charges folded read bookkeeping while sharing their header and file preview', () => {
    const calls = Array.from({ length: 120 }, (_, i) => ({
      id: `sample-${i}`,
      role: 'tool-call',
      content: '',
      toolName: 'read',
      toolParams: { path: 'Samples/shared.md' },
      toolStatus: 'approved',
      toolResult: 'Sample result',
    })) as ChatMessage[]
    const cost = chatRenderCost(calls, () => false)
    expect(cost(0, 120)).toBe(6)
    expect(cost(30, 100)).toBe(3.5)
    expect(cost(30, 30)).toBe(0)
    expect(chatRenderCost(calls, () => true)(0, 120)).toBe(121)
    const uniqueFiles = calls.map((call, i) => ({
      ...call,
      toolParams: { path: `Samples/file-${i}.md` },
    }))
    expect(chatRenderCost(uniqueFiles, () => false)(0, 120)).toBe(121)
    const images = calls.map((call) => ({
      ...call,
      toolName: 'read_image',
      toolParams: { path: 'Samples/image.png' },
    }))
    expect(chatRenderCost(images, () => false)(0, 120)).toBe(121)
  })
})
