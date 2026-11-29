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
    const actions = document.createElement('div')
    actions.className = 'abele-tool-approval__actions'
    const action = document.createElement('button')
    const menu = document.createElement('button')
    menu.className = 'abele-tool-approval__more'
    actions.append(action)
    card.append(menu, actions)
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
    if (type === 'touchstart') box.addEventListener('touchmove', scroll.fingerOn)
    menu.dispatchEvent(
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
    if (type === 'touchstart') {
      const touch = (kind: string, y: number) => {
        const event = new Event(kind, { bubbles: true })
        Object.defineProperty(event, 'touches', { value: [{ clientY: y }] })
        return event
      }
      scroll.shouldAutoScroll = true
      top = height - 800
      action.dispatchEvent(touch('touchstart', 400))
      action.dispatchEvent(touch('touchmove', 520))
      expect(scroll.shouldAutoScroll).toBe(false)
      top -= 200
      scroll.fingerOff()
      height += 300
      scroll.doScroll()
      await nextTick()
      expect(top).toBe(height - 800 - 500)
    }
  }
)

it('lets a command justification expand from the bottom without following its end', async () => {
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
  const justification = document.createElement('button')
  justification.className = 'abele-command-justification'
  card.append(justification)
  box.append(card)
  let scroll!: ReturnType<typeof useChatScroll>
  wrapper = mount(
    defineComponent({
      setup() {
        scroll = useChatScroll({
          messagesContainer: ref(box),
          messages: ref([{ id: 'sample-command', role: 'tool-call' }] as ChatMessage[]),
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
  box.addEventListener('mousedown', scroll.readerTakesOver)
  justification.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
  height += 900
  scroll.doScroll()
  await nextTick()
  expect(top).toBe(800)
})
