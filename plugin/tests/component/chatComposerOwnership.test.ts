/** Dictated words and attached files reach the chat they were meant for, whole. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { TFile } from 'obsidian'
import AiChat from '@/components/AiChat.vue'
import AiChatInput from '@/components/AiChatInput.vue'
import VoiceRecorder from '@/components/VoiceRecorder.vue'
import { ChatService } from '@/ai/ChatService'
import { AbeleConfig } from '@/services/AbeleConfig'
import { DEFAULT_AI_SETTINGS } from '@/ai/types'
import { useVault } from '../helpers/testEnv'
import { fakeChatSession } from '../helpers/fakeChatSession'
import { fakeNoteEditors, resetFakeNoteEditors } from '../helpers/fakeNoteEditor'

vi.mock('@/editor/embeddedEditor', () => import('../helpers/fakeNoteEditor'))

let service: ChatService
let a: ReturnType<typeof fakeChatSession>
let b: ReturnType<typeof fakeChatSession>
let image: TFile
let wrapper: ReturnType<typeof mount>

beforeEach(async () => {
  const app = useVault([{ path: 'sample-image.png', content: '' }])
  image = app.vault.getAbstractFileByPath('sample-image.png') as TFile
  resetFakeNoteEditors()
  AbeleConfig.getInstance().ai = { ...DEFAULT_AI_SETTINGS }
  service = ChatService.getInstance()
  service.tabOrder.value = ['tab-a', 'tab-b']
  service.activeTabId.value = 'tab-a'
  service.pendingInput.value = null
  a = fakeChatSession({ kind: 'chat', overrides: { sendMessage: vi.fn() } })
  b = fakeChatSession({ kind: 'chat', overrides: { sendMessage: vi.fn() } })
  vi.spyOn(service, 'ensureInitialized').mockImplementation(() => {})
  vi.spyOn(service, 'activeSession', 'get').mockImplementation(
    () => ({ value: service.activeTabId.value === 'tab-a' ? a : b }) as never
  )
  wrapper = mount(AiChat, {
    attachTo: document.body,
    global: { stubs: { AiRunView: true, VoiceRecorder: true } },
  })
  await flushPromises()
})

afterEach(() => {
  wrapper.unmount()
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

const input = () => wrapper.getComponent(AiChatInput)
const send = async () => {
  fakeNoteEditors.at(-1)!.press('Shift-Enter')
  await flushPromises()
}
const show = async (id: string) => {
  service.activeTabId.value = id
  await flushPromises()
}

it('keeps dictated words with the chat they were spoken in', async () => {
  a.draft.value.text = 'Typed before'
  b.draft.value.text = 'Sample other draft'
  await wrapper.get('[aria-label="Dictate a message"]').trigger('click')
  const recorder = wrapper.getComponent(VoiceRecorder)
  recorder.vm.$emit('transcribing')
  await show('tab-b')
  recorder.vm.$emit('send', 'spoken words')
  await flushPromises()

  expect(b.sendMessage).not.toHaveBeenCalled()
  expect(b.draft.value.text).toBe('Sample other draft')
  expect(a.draft.value.text).toBe('Typed before spoken words')
})

it('still sends dictated words from the chat in front', async () => {
  await wrapper.get('[aria-label="Dictate a message"]').trigger('click')
  const recorder = wrapper.getComponent(VoiceRecorder)
  recorder.vm.$emit('transcribing')
  recorder.vm.$emit('send', 'spoken words')
  await flushPromises()
  expect(a.sendMessage).toHaveBeenCalledExactlyOnceWith('spoken words', [])
})
