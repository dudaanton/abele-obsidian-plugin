import { afterEach, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h, nextTick, ref } from 'vue'
import { useChatScroll } from '@/composables/useChatScroll'
import type { ChatMessage } from '@/ai/types'
import { useFakeClock } from '../helpers/fakeClock'

const advance = useFakeClock()
let wrapper: ReturnType<typeof mount> | undefined
afterEach(() => {
  wrapper?.unmount()
  document.body.replaceChildren()
})

it('keeps archive pages closed until the reader asks for older messages', async () => {
  const box = document.createElement('div')
  document.body.append(box)
  Object.defineProperties(box, {
    win: { value: window },
    clientHeight: { value: 800 },
    scrollHeight: { value: 200 },
  })
  box.getBoundingClientRect = () => ({ top: 0, bottom: 800 }) as DOMRect
  const messages = ref<ChatMessage[]>([])
  const archived = ref(0)
  const load = vi.fn(async () => {
    messages.value = [
      { id: 'older', role: 'user', content: 'Earlier sample', timestamp: 1 },
      ...messages.value,
    ]
    archived.value = 0
    return 1
  })
  let scroll!: ReturnType<typeof useChatScroll>
  wrapper = mount(
    defineComponent({
      setup() {
        scroll = useChatScroll({
          messagesContainer: ref(box),
          messages,
          streamingContent: ref(''),
          streamingThinking: ref(''),
          isStreaming: ref(false),
          composing: ref(false),
          archivedCount: () => archived.value,
          loadArchivePage: load,
        })
        return () => h('div')
      },
    })
  )
  messages.value = [{ id: 'recent', role: 'assistant', content: 'Recent sample', timestamp: 2 }]
  archived.value = 1
  await nextTick()
  await advance(64)
  expect(load).not.toHaveBeenCalled()
  scroll.loadOlder(new Event('click'))
  await advance(64)
  expect(load).toHaveBeenCalledTimes(1)
  expect(messages.value.map((message) => message.id)).toEqual(['older', 'recent'])
})

it('retries a restored viewport offset after the first scroll write is clamped by layout', async () => {
  const box = document.createElement('div')
  const message = document.createElement('div')
  message.dataset.messageId = 'sample-message'
  message.className = 'abele-chat-msg'
  box.append(message)
  document.body.append(box)
  let height = 800
  let top = 0
  Object.defineProperties(box, {
    win: { value: window },
    clientHeight: { get: () => 800 },
    scrollHeight: { get: () => height },
    scrollTop: {
      get: () => top,
      set: (value: number) => {
        top = Math.max(0, Math.min(value, height - 800))
      },
    },
  })
  box.getBoundingClientRect = () => ({ top: 0, bottom: 800 }) as DOMRect
  message.getBoundingClientRect = () => ({ top: 400 - top, bottom: 500 - top }) as DOMRect
  let scroll!: ReturnType<typeof useChatScroll>
  wrapper = mount(
    defineComponent({
      setup() {
        scroll = useChatScroll({
          messagesContainer: ref(box),
          messages: ref([{ id: 'sample-message' }] as ChatMessage[]),
          streamingContent: ref(''),
          streamingThinking: ref(''),
          isStreaming: ref(false),
          composing: ref(false),
        })
        return () => h('div')
      },
    })
  )
  scroll.shouldAutoScroll = false
  await nextTick()
  await scroll.returnTo({ messageId: 'sample-message', offset: -40, hidden: 0 })
  expect(top).toBe(0)
  // WebKit reports the clamped position before late content has filled the range.
  scroll.onMessagesScroll()
  height = 2000
  await advance(80)
  expect(message.getBoundingClientRect().top).toBe(-40)
  // A later native layout adjustment is still not a request to abandon that place.
  box.scrollTop = 398
  expect(message.getBoundingClientRect().top).toBe(2)
  scroll.onMessagesScroll()
  expect(message.getBoundingClientRect().top).toBe(-40)
  // Real input must still release the restoration hold immediately.
  scroll.readerTakesOver(new WheelEvent('wheel', { deltaY: -10 }))
  box.scrollTop = 300
  scroll.onMessagesScroll()
  await advance(80)
  expect(top).toBe(300)
})

it('keeps the current archive request pending when an old conversation fails', async () => {
  const box = document.createElement('div')
  document.body.append(box)
  Object.defineProperties(box, {
    win: { value: window },
    clientHeight: { value: 800 },
    scrollHeight: { value: 2000 },
  })
  box.getBoundingClientRect = () => ({ top: 0, bottom: 800 }) as DOMRect
  const archived = ref(1)
  const pending: { resolve: (count: number) => void; reject: (error: Error) => void }[] = []
  const load = vi.fn(
    () => new Promise<number>((resolve, reject) => pending.push({ resolve, reject }))
  )
  let scroll!: ReturnType<typeof useChatScroll>
  wrapper = mount(
    defineComponent({
      setup() {
        scroll = useChatScroll({
          messagesContainer: ref(box),
          messages: ref<ChatMessage[]>([
            { id: 'recent', role: 'user', content: 'Sample', timestamp: 1 },
          ]),
          streamingContent: ref(''),
          streamingThinking: ref(''),
          isStreaming: ref(false),
          composing: ref(false),
          archivedCount: () => archived.value,
          loadArchivePage: load,
        })
        return () => h('div')
      },
    })
  )
  await nextTick()
  scroll.loadOlder(new Event('click'))
  scroll.resetWindow()
  scroll.loadOlder(new Event('click'))
  expect(load).toHaveBeenCalledTimes(2)
  pending[0].reject(new Error('Sample old page failure'))
  await advance(16)
  scroll.loadOlder(new Event('click'))
  expect(load).toHaveBeenCalledTimes(2)
  archived.value = 0
  for (const request of pending.slice(1)) request.resolve(0)
  await advance(16)
})
