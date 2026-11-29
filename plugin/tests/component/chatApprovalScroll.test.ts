import { afterEach, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h, nextTick, ref } from 'vue'
import { useChatScroll } from '@/composables/useChatScroll'
import type { ChatMessage } from '@/ai/types'

let wrapper: ReturnType<typeof mount> | undefined
afterEach(() => wrapper?.unmount())

it.each(['mousedown', 'touchstart', 'keydown'])(
  'keeps following after an approval %s and replacement card',
  async (type) => {
    const box = document.createElement('div')
    Object.defineProperty(box, 'win', { value: window })
    let height = 1600
    let top = 800
    Object.defineProperties(box, {
      clientHeight: { get: () => 800 },
      scrollHeight: { get: () => height },
      scrollTop: {
        get: () => top,
        set: (value: number) => {
          top = Math.min(value, height - 800)
        },
      },
    })
    const card = document.createElement('section')
    card.className = 'abele-tool-approval'
    const action = document.createElement('button')
    card.append(action)
    box.append(card)
    let scroll!: ReturnType<typeof useChatScroll>
    wrapper = mount(
      defineComponent({
        setup() {
          scroll = useChatScroll({
            messagesContainer: ref(box),
            messages: ref([{ id: 'sample-request', role: 'tool-call' }] as ChatMessage[]),
            streamingContent: ref(''),
            streamingThinking: ref(''),
            isStreaming: ref(false),
            composing: ref(false),
          })
          return () => h('div')
        },
      })
    )
    scroll.doScroll()
    await nextTick()
    box.addEventListener(type, (event) => {
      if (type === 'touchstart') scroll.fingerOn(event)
      else scroll.readerTakesOver(event)
    })
    action.dispatchEvent(
      type === 'keydown'
        ? new KeyboardEvent(type, { bubbles: true, key: 'Enter' })
        : new Event(type, { bubbles: true })
    )
    expect(scroll.shouldAutoScroll).toBe(true)
    if (type === 'touchstart') scroll.fingerOff()
    height += 300
    scroll.doScroll()
    await nextTick()
    expect(top).toBe(1100)
    scroll.shouldAutoScroll = false
    top = height - 800 - 40
    action.dispatchEvent(
      type === 'keydown'
        ? new KeyboardEvent(type, { bubbles: true, key: 'Enter' })
        : new Event(type, { bubbles: true })
    )
    if (type === 'touchstart') scroll.fingerOff()
    height += 300
    scroll.doScroll()
    await nextTick()
    expect(top).toBe(height - 800)
    scroll.shouldAutoScroll = false
    top = 400
    action.dispatchEvent(
      type === 'keydown'
        ? new KeyboardEvent(type, { bubbles: true, key: 'Enter' })
        : new Event(type, { bubbles: true })
    )
    if (type === 'touchstart') scroll.fingerOff()
    height += 300
    scroll.doScroll()
    await nextTick()
    expect(top).toBe(400)
  }
)
