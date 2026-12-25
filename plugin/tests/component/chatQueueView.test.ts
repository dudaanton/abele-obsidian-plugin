/**
 * What the chat shows for a message that is waiting.
 *
 * A queued message is not in the conversation — the agent has not been shown it — so it is
 * drawn apart from the transcript, with a way out of the queue. The other half is stopping:
 * that cancels what was lined up behind the answer, and the text goes back to the box it was
 * typed in rather than disappearing.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { ref, nextTick } from 'vue'
import AiChat from '@/components/AiChat.vue'
import { ChatService } from '@/ai/ChatService'
import { AbeleConfig } from '@/services/AbeleConfig'
import { DEFAULT_AI_SETTINGS, type ChatMessage, type QueuedMessage } from '@/ai/types'
import { useVault } from '../helpers/testEnv'
import { fakeChatSession } from '../helpers/fakeChatSession'

const messages = ref<ChatMessage[]>([])
const queued = ref<QueuedMessage[]>([])
const withdrawals = ref<{ id: string; at: number }[]>([])
const streaming = ref(false)
const interceptorStreaming = ref(false)
const replyReviews = ref<
  Record<string, { streaming: boolean; streamingContent: string; error: string | null }>
>({})
let aborted = false

beforeEach(() => {
  useVault([])
  AbeleConfig.getInstance().ai = { ...DEFAULT_AI_SETTINGS }
  messages.value = []
  queued.value = []
  withdrawals.value = []
  streaming.value = false
  interceptorStreaming.value = false
  replyReviews.value = {}
  aborted = false

  const service = ChatService.getInstance()
  service.tabOrder.value = ['tab-a']
  service.activeTabId.value = 'tab-a'
  vi.spyOn(service, 'ensureInitialized').mockImplementation(() => {})
  vi.spyOn(service, 'activeSession', 'get').mockReturnValue({
    value: fakeChatSession({
      messages,
      queuedMessages: queued,
      kind: 'chat',
      overrides: {
        queueDeviceId: 'sample-local-device',
        isLocalQueueEntry: (entry: QueuedMessage) => entry.id !== 'sample-foreign',
        queueWithdrawals: withdrawals.value,
        isStreaming: streaming,
        interceptor: {
          streaming: interceptorStreaming,
          streamingContent: ref(''),
          error: ref(null),
          replyReviews,
        },
        abort: () => {
          interceptorStreaming.value = false
          aborted = true
          queued.value = []
        },
      },
    }),
  } as never)
})

afterEach(() => {
  vi.restoreAllMocks()
})

const open = () => mount(AiChat, { attachTo: document.body })

const queuedTexts = (wrapper: ReturnType<typeof open>) =>
  wrapper.findAll('.abele-ai-chat__queued-text').map((el) => el.text())

const textarea = (wrapper: ReturnType<typeof open>) =>
  wrapper.get('.abele-chat-input__textarea').element as HTMLTextAreaElement

describe('a message waiting its turn', () => {
  it('shows an automatic wake as a system row without exposing or editing its model instructions', () => {
    queued.value = [
      {
        id: 'sample-wake',
        content: 'Read node_command_status for sample-hidden-id',
        delegationWake: { sessionId: 'sample-session', generation: 1, stopEpoch: 0 },
      },
    ]
    const wrapper = open()
    try {
      expect(wrapper.find('.abele-session-mark_notice').exists()).toBe(true)
      expect(wrapper.text()).not.toContain('sample-hidden-id')
      expect(wrapper.find('.abele-ai-chat__queued-edit').exists()).toBe(false)
      expect(wrapper.find('.abele-ai-chat__queued-remove').exists()).toBe(false)
    } finally {
      wrapper.unmount()
    }
  })
  it.each([undefined, 'sample-local-device'])(
    'offers manual actions without claiming a device will send (owner %s)',
    (ownerDeviceId) => {
      queued.value = [{ id: 'sample-foreign', content: 'Sample message', ownerDeviceId }]
      const wrapper = open()
      try {
        expect(wrapper.find('.abele-ai-chat__queued-status').exists()).toBe(false)
        expect(wrapper.find('.abele-ai-chat__queued-send-here').exists()).toBe(true)
        expect(wrapper.find('.abele-ai-chat__queued-remove').exists()).toBe(true)
        expect(wrapper.find('.abele-ai-chat__queued-edit').exists()).toBe(false)
      } finally {
        wrapper.unmount()
      }
    }
  )

  it('shows the waiting status for an entry owned by another device', () => {
    queued.value = [
      {
        id: 'sample-foreign',
        content: 'Sample message',
        ownerDeviceId: 'sample-other-device',
      },
    ]
    const wrapper = open()
    try {
      expect(wrapper.get('.abele-ai-chat__queued-status').text()).toBe('Waiting on another device')
    } finally {
      wrapper.unmount()
    }
  })

  it('is shown, so nobody is left wondering where it went', () => {
    queued.value = [{ id: 'q1', content: 'and also check the dates' }]

    expect(queuedTexts(open())).toEqual(['and also check the dates'])
  })

  it('is shown apart from the conversation, not as a message already sent', () => {
    messages.value = [
      { id: 'm1', role: 'user', content: 'summarise', timestamp: 1 },
    ] as ChatMessage[]
    queued.value = [{ id: 'q1', content: 'and also check the dates' }]

    const wrapper = open()

    expect(wrapper.findAll('.abele-ai-chat__queued-item')).toHaveLength(1)
    expect(wrapper.find('.abele-ai-chat__queued-item').text()).not.toContain('summarise')
  })

  it('can be taken back out of the queue', async () => {
    queued.value = [
      { id: 'q1', content: 'keep this' },
      { id: 'q2', content: 'drop this' },
    ]
    const wrapper = open()

    await wrapper.findAll('.abele-ai-chat__queued-remove')[1].trigger('click')

    expect(queuedTexts(wrapper)).toEqual(['keep this'])
  })

  it('keeps the composer text when a withdrawal arrives after taking the entry back to edit', async () => {
    const id = 'sample-editing'
    const content = 'Sample follow-up to edit'
    queued.value = [{ id, content, ownerDeviceId: 'sample-local-device' }]
    const wrapper = open()
    try {
      await wrapper.get('.abele-ai-chat__queued-edit').trigger('click')
      expect(textarea(wrapper).value).toBe(content)
      withdrawals.value.push({ id, at: Date.now() })
      await nextTick()
      expect(queuedTexts(wrapper)).toEqual([])
      expect(textarea(wrapper).value).toBe(content)
    } finally {
      wrapper.unmount()
    }
  })

  it('leaves nothing behind when there is nothing queued', () => {
    expect(open().find('.abele-ai-chat__queued').exists()).toBe(false)
  })
})

describe('stopping a holding review', () => {
  it('offers Stop while Send/Edit are hidden, and restores draft actions after cancellation', async () => {
    interceptorStreaming.value = true
    messages.value = [
      { id: 'sample-draft', role: 'user', content: 'Sample question', timestamp: 1, draft: true },
    ]
    const wrapper = open()
    expect(wrapper.find('.abele-chat-msg__draft-actions').exists()).toBe(false)
    expect(wrapper.find('.abele-chat-input__stop').exists()).toBe(true)
    await wrapper.get('.abele-chat-input__stop').trigger('click')
    await nextTick()
    expect(aborted).toBe(true)
    expect(wrapper.find('.abele-chat-input__stop').exists()).toBe(false)
    expect(messages.value[0].draft).toBe(true)
    expect(wrapper.findAll('.abele-chat-msg__draft-actions button').map((b) => b.text())).toEqual([
      'Send',
      'Edit',
    ])
    wrapper.unmount()
  })

  it('does not make a reply-only review block the composer or show main-turn Stop', () => {
    replyReviews.value = { 'sample-user': { streaming: true, streamingContent: '', error: null } }
    messages.value = [{ id: 'sample-user', role: 'user', content: 'Sample question', timestamp: 1 }]
    const wrapper = open()
    expect(wrapper.find('.abele-chat-input__stop').exists()).toBe(false)
    expect(wrapper.find('.abele-chat-msg__draft-actions').exists()).toBe(false)
    wrapper.unmount()
  })
})

describe('stopping the agent', () => {
  it('gives what was queued back to the input rather than dropping it', async () => {
    streaming.value = true
    queued.value = [
      { id: 'q1', content: 'and also check the dates' },
      { id: 'q2', content: 'and the totals' },
    ]
    const wrapper = open()

    await wrapper.get('.abele-chat-input__stop').trigger('click')
    await nextTick()

    expect(aborted).toBe(true)
    expect(textarea(wrapper).value).toBe('and also check the dates\nand the totals')
  })

  it('keeps what was already typed, putting the queue in front of it', async () => {
    streaming.value = true
    queued.value = [{ id: 'q1', content: 'queued first' }]
    const wrapper = open()
    await wrapper.get('.abele-chat-input__textarea').setValue('typed since')

    await wrapper.get('.abele-chat-input__stop').trigger('click')
    await nextTick()

    expect(textarea(wrapper).value).toBe('queued first\ntyped since')
  })
})
