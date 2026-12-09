import { afterEach, expect, it, vi } from 'vitest'
import 'obsidian'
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

it('replaces a streaming reading hold on navigation with slow animation frames', async () => {
  const box = document.createElement('div')
  document.body.append(box)
  let top = 0,
    growth = 0
  Object.defineProperties(box, {
    win: { value: window },
    clientHeight: { get: () => 800 },
    scrollHeight: { get: () => 3000 + growth },
    scrollTop: {
      get: () => top,
      set: (value: number) => {
        top = Math.max(0, Math.min(value, 2200 + growth))
      },
    },
  })
  box.getBoundingClientRect = () => ({ top: 0, bottom: 800 }) as DOMRect
  const messages = Array.from({ length: 20 }, (_, index) => {
    const el = document.createElement('div')
    el.className = 'abele-chat-msg'
    el.dataset.messageId = 'sample-' + index
    el.getBoundingClientRect = () =>
      ({ top: index * 100 - top, bottom: (index + 1) * 100 - top }) as DOMRect
    box.append(el)
    return {
      id: el.dataset.messageId,
      role: 'assistant',
      content: 'Sample',
      timestamp: index,
    } as ChatMessage
  })
  let scroll!: ReturnType<typeof useChatScroll>
  wrapper = mount(
    defineComponent({
      setup() {
        scroll = useChatScroll({
          messagesContainer: ref(box),
          messages: ref(messages),
          streamingContent: ref('Sample stream'),
          streamingThinking: ref(''),
          isStreaming: ref(true),
          composing: ref(false),
        })
        return () => h('div')
      },
    })
  )
  await nextTick()
  await advance(100)
  let frameId = -1
  const timers = new Map<number, number>()
  const cancelFrame = window.cancelAnimationFrame.bind(window)
  const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    const id = frameId--
    timers.set(
      id,
      window.setTimeout(() => {
        timers.delete(id)
        callback(performance.now())
      }, 250)
    )
    return id
  })
  const cancel = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
    const timer = timers.get(id)
    if (timer === undefined) cancelFrame(id)
    else {
      window.clearTimeout(timer)
      timers.delete(id)
    }
  })
  try {
    scroll.readerTakesOver(new WheelEvent('wheel', { deltaY: -120 }))
    box.scrollTop = 420
    scroll.onMessagesScroll()
    box.dispatchEvent(new Event('scrollend'))
    await advance(50)
    scroll.holdInView(box.firstElementChild as HTMLElement, 12)
    expect(box.scrollTop).toBe(0)
    growth += 200
    box.lastElementChild!.append(document.createElement('span'))
    await advance(1800)
    expect(box.scrollTop).toBe(0)
    // The destination hold must still yield immediately to ordinary reader input.
    scroll.readerTakesOver(new WheelEvent('wheel', { deltaY: 120 }))
    box.scrollTop = 120
    scroll.onMessagesScroll()
    await advance(300)
    expect(box.scrollTop).toBe(120)
  } finally {
    for (const timer of timers.values()) window.clearTimeout(timer)
    cancel.mockRestore()
    raf.mockRestore()
  }
})
