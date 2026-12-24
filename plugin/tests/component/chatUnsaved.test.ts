/** A chat that is not saved says so for as long as that is true, with a way out of it. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { nextTick, shallowRef } from 'vue'
import AiChat from '@/components/AiChat.vue'
import { ChatService } from '@/ai/ChatService'
import { AbeleConfig } from '@/services/AbeleConfig'
import { DEFAULT_AI_SETTINGS } from '@/ai/types'
import { useVault } from '../helpers/testEnv'
import { fakeChatSession } from '../helpers/fakeChatSession'

beforeEach(() => {
  useVault([])
  AbeleConfig.getInstance().ai = { ...DEFAULT_AI_SETTINGS, enabled: true }
})
afterEach(() => vi.restoreAllMocks())

it('stays until the chat is saved, and offers a copy', async () => {
  const unsaved = shallowRef<{ reason: string; copy?: string } | null>(null)
  const saveCopy = vi.fn(async () => {
    unsaved.value = null
    return 'Samples/Copy.abchat'
  })
  const session = fakeChatSession({ kind: 'chat', overrides: { unsaved, saveCopy } })
  const service = ChatService.getInstance()
  vi.spyOn(service, 'ensureInitialized').mockImplementation(() => {})
  vi.spyOn(service, 'activeSession', 'get').mockReturnValue({ value: session } as never)
  const wrapper = mount(AiChat)
  try {
    await flushPromises()
    expect(wrapper.find('.abele-ai-chat__unsaved').exists()).toBe(false)

    unsaved.value = { reason: 'Sample disk is full' }
    await nextTick()
    const line = wrapper.get('.abele-ai-chat__unsaved')
    expect(line.text()).toContain('This chat is not saved')
    await line
      .findAll('button')
      .find((button) => button.text() === 'Save a copy')!
      .trigger('click')
    await flushPromises()
    expect(saveCopy).toHaveBeenCalledOnce()
    expect(wrapper.find('.abele-ai-chat__unsaved').exists()).toBe(false)

    unsaved.value = { reason: 'Sample disk is full', copy: 'Samples/Kept.abchat' }
    await nextTick()
    expect(wrapper.get('.abele-ai-chat__unsaved').text()).toContain('Samples/Kept.abchat')
  } finally {
    wrapper.unmount()
  }
})
