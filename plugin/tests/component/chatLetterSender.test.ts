/** Another chat's agent wrote this, and nobody should take it for the person's own message. */
import { beforeEach, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import { compileString } from 'sass'
import AiChatMessage from '@/components/AiChatMessage.vue'
import type { ChatMessage } from '@/ai/types'
import { useVault } from '../helpers/testEnv'

const chat = { id: 'asking', title: 'Sample request', path: 'Chats/Sample request.chat' }
const INCOMING = 'abele-chat-msg_incoming'

beforeEach(() => {
  useVault([])
})

const render = (message: Partial<ChatMessage>) =>
  mount(AiChatMessage, {
    props: {
      message: { id: 'm1', role: 'user', content: 'Sample words', timestamp: 1, ...message },
    },
  })

it('says that the agent of the other chat asks, apart from the person’s own bubble', () => {
  const view = render({ fromSession: chat })
  expect(view.classes()).toContain(INCOMING)
  expect(view.get('.abele-chat-msg__from').text()).toBe('Asked by the agent in Sample request')
  view.unmount()
})

it('says that the answer went to the agent that asked', () => {
  const view = render({ role: 'assistant', sentTo: chat })
  expect(view.get('.abele-chat-msg__sent-to').text()).toBe(
    'Reply sent to the agent in Sample request'
  )
  expect(view.classes()).not.toContain(INCOMING)
  view.unmount()
})

it('does not call the late answer to a handoff a question', () => {
  const view = render({
    role: 'system',
    fromSession: chat,
    sessionMark: { kind: 'notice', text: 'Sample words' },
  })
  expect(view.get('.abele-chat-msg__from').text()).toBe('From the agent in Sample request')
  expect(view.classes()).not.toContain(INCOMING)
  view.unmount()
})

it('keeps a long title whole in the tooltip and in one element that can be cut', () => {
  const title = 'Sample documentation with a very long descriptive title '.repeat(4).trim()
  for (const message of [
    { fromSession: { ...chat, title } },
    { role: 'assistant' as const, sentTo: { ...chat, title } },
  ]) {
    const view = render(message)
    const line = view.get('.abele-chat-msg__from')
    expect(line.attributes('aria-label')).toBe(`Open ${title}`)
    expect(line.get('.abele-chat-msg__from-text').text()).toContain(title)
    view.unmount()
  }
})

it('leaves the wording of a node session’s message, in the same bubble as another agent’s', () => {
  const view = render({ fromSession: { id: 'node', title: 'Sample review', agent: 'Tester' } })
  expect(view.get('.abele-chat-msg__from').text()).toBe('Tester · Sample review')
  expect(view.classes()).toContain(INCOMING)
  view.unmount()
})

it('leaves the person’s own message as it was', () => {
  const view = render({})
  expect(view.classes()).toContain('abele-chat-msg_user')
  expect(view.classes()).not.toContain(INCOMING)
  expect(view.find('.abele-chat-msg__from').exists()).toBe(false)
  view.unmount()
})

it('outlines the incoming bubble on the other side and cuts a long sender line', () => {
  const style = document.createElement('style')
  // The test DOM drops a colour it cannot resolve, so the variables get one here.
  style.textContent = compileString(readFileSync('src/styles/chatMessage/body.scss', 'utf8'))
    .css.replaceAll('var(--background-secondary)', 'rgb(1, 2, 3)')
    .replaceAll('var(--text-normal)', 'rgb(4, 5, 6)')
  document.head.append(style)
  const own = mount(AiChatMessage, {
    attachTo: document.body,
    props: { message: { id: 'own', role: 'user', content: 'Mine', timestamp: 1 } },
  })
  const incoming = mount(AiChatMessage, {
    attachTo: document.body,
    props: {
      message: { id: 'in', role: 'user', content: 'Theirs', timestamp: 1, fromSession: chat },
    },
  })
  try {
    const css = (view: typeof own, selector: string) =>
      getComputedStyle(view.get(selector).element as HTMLElement)
    const mine = css(own, '.abele-chat-msg__body')
    const theirs = css(incoming, '.abele-chat-msg__body')
    expect(mine.marginInlineStart).toBe('auto')
    expect(mine.backgroundColor).toBe('rgb(1, 2, 3)')
    expect(theirs.marginInlineStart).toBe('0')
    expect(theirs.backgroundColor).not.toBe('rgb(1, 2, 3)')
    expect(css(incoming, '.abele-chat-msg__from').color).toBe('rgb(4, 5, 6)')
    expect(css(incoming, '.abele-chat-msg__from-text').textOverflow).toBe('ellipsis')
  } finally {
    own.unmount()
    incoming.unmount()
    style.remove()
  }
})
