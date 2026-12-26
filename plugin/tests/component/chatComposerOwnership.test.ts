/** Dictated words and attached files reach the chat they were meant for, whole. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { TFile } from 'obsidian'
import AiChat from '@/components/AiChat.vue'
import AiChatInput from '@/components/AiChatInput.vue'
import AiChatMessage from '@/components/AiChatMessage.vue'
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
  const app = useVault([
    { path: 'sample-image.png', content: '' },
    { path: 'sample-other.png', content: '' },
  ])
  image = app.vault.getAbstractFileByPath('sample-image.png') as TFile
  resetFakeNoteEditors()
  AbeleConfig.getInstance().ai = { ...DEFAULT_AI_SETTINGS }
  service = ChatService.getInstance()
  service.tabOrder.value = ['tab-a', 'tab-b']
  service.activeTabId.value = 'tab-a'
  service.pendingInput.value = null
  service.unsentWords.value = ''
  service.unsentFiles.value = []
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

it('leaves dictated words unsent in the field when their chat was replaced in its tab', async () => {
  await wrapper.get('[aria-label="Dictate a message"]').trigger('click')
  const recorder = wrapper.getComponent(VoiceRecorder)
  recorder.vm.$emit('transcribing')
  a.conversationVersion.value++
  await flushPromises()
  recorder.vm.$emit('send', 'spoken words')
  await flushPromises()

  expect(a.sendMessage).not.toHaveBeenCalled()
  expect(a.draft.value.text).toBe('spoken words')
  expect(fakeNoteEditors.at(-1)!.value).toBe('spoken words')
})

/** Closes the first tab the way the service does: the session is over, the next tab is shown. */
const closeFirst = () => {
  Object.assign(a, { isDestroyed: true })
  a.conversationVersion.value++
  service.tabOrder.value = ['tab-b']
  return show('tab-b')
}

it('leaves dictated words unsent in the chat in front when their tab was closed', async () => {
  b.draft.value.text = 'Sample other draft'
  await wrapper.get('[aria-label="Dictate a message"]').trigger('click')
  const recorder = wrapper.getComponent(VoiceRecorder)
  recorder.vm.$emit('transcribing')
  await closeFirst()
  recorder.vm.$emit('send', 'spoken words')
  await flushPromises()

  expect(b.sendMessage).not.toHaveBeenCalled()
  expect(b.draft.value.text).toBe('Sample other draft\nspoken words')
})

it.each(['open', 'closed'])(
  'keeps words that arrive after the composer has gone, their chat still %s',
  async (chat) => {
    a.draft.value.text = 'Typed before'
    await wrapper.get('[aria-label="Dictate a message"]').trigger('click')
    const recorder = wrapper.getComponent(VoiceRecorder)
    const heir = recorder.props('heir') as () => ((text: string) => void) | null
    expect(heir()).toBeNull()
    recorder.vm.$emit('transcribing')
    wrapper.unmount()
    const take = heir()!
    if (chat === 'closed') await closeFirst()
    take('spoken words')

    if (chat === 'open') expect(a.draft.value.text).toBe('Typed before spoken words')
    else {
      // No composer is left to show them: the next one that opens does, once.
      expect(service.unsentWords.value).toBe('spoken words')
      b.draft.value.text = 'Sample other draft'
      wrapper = mount(AiChat, {
        attachTo: document.body,
        global: { stubs: { AiRunView: true, VoiceRecorder: true } },
      })
      await flushPromises()
      expect(b.draft.value.text).toBe('Sample other draft\nspoken words')
      expect(service.unsentWords.value).toBe('')
    }
  }
)

it.each(['Sample words', ''])(
  'takes the files of a message whose chat is gone (%j)',
  async (text) => {
    a.draft.value.attachments = [image]
    service.keepUnsent(text, ['sample-image.png', 'sample-other.png', 'sample-gone.png'])
    await flushPromises()
    expect(a.draft.value.text).toBe(text)
    expect(a.draft.value.attachments.map((file) => file.path)).toEqual([
      'sample-image.png',
      'sample-other.png',
    ])
    expect(service.unsentWords.value).toBe('')
    expect(service.unsentFiles.value).toEqual([])
  }
)

it('still sends dictated words from the chat in front', async () => {
  await wrapper.get('[aria-label="Dictate a message"]').trigger('click')
  const recorder = wrapper.getComponent(VoiceRecorder)
  recorder.vm.$emit('transcribing')
  recorder.vm.$emit('send', 'spoken words')
  await flushPromises()
  expect(a.sendMessage).toHaveBeenCalledExactlyOnceWith('spoken words', [])
})

it.each(['This one', ''])('sends the files of an answer to a question (%j)', async (text) => {
  const answerCurrentQuestion = vi.fn()
  Object.assign(a, { answerCurrentQuestion })
  a.pendingQuestions.value = { questions: [], currentIndex: 0, answers: [] }
  input().vm.setText(text)
  input().vm.addAttachment(image)
  await send()
  expect(a.sendMessage).toHaveBeenCalledExactlyOnceWith('', ['sample-image.png'])
  expect(answerCurrentQuestion.mock.calls[0][0]).toContain(text)
  expect(answerCurrentQuestion.mock.calls[0][0]).toContain('sample-image.png')
})

it('keeps files added to a held draft', async () => {
  const updateDraftContent = vi.fn()
  Object.assign(a, { updateDraftContent })
  a.draft.value.editingDraftId = 'sample-draft'
  input().vm.setText('Edited')
  input().vm.addAttachment(image)
  await send()
  expect(updateDraftContent).toHaveBeenCalledExactlyOnceWith(
    'sample-draft',
    'Edited [[sample-image.png]]',
    undefined,
    ['sample-image.png']
  )
})

it('brings back the files of a sent message being edited, and takes them away on cancel', async () => {
  a.messages.value = [
    {
      id: 'q1',
      role: 'user',
      content: 'Describe this',
      attachments: ['sample-image.png'],
      timestamp: 1,
    },
  ]
  await flushPromises()
  const files = () => a.draft.value.attachments.map((file) => file.path)
  wrapper.getComponent(AiChatMessage).vm.$emit('edit-message', 'q1')
  await flushPromises()
  expect(files()).toEqual(['sample-image.png'])
  await wrapper.get('[aria-label="Cancel editing"]').trigger('click')
  await flushPromises()
  expect(files()).toEqual([])

  wrapper.getComponent(AiChatMessage).vm.$emit('edit-message', 'q1')
  await flushPromises()
  await send()
  expect(a.sendMessage).toHaveBeenCalledExactlyOnceWith('Describe this', ['sample-image.png'])
})

it('takes the words after /new to the new chat, still to be sent', async () => {
  vi.spyOn(service, 'newTab').mockImplementation(async () => {
    await Promise.resolve()
    service.activeTabId.value = 'tab-b'
    return 'tab-b'
  })
  input().vm.setText('/new write a plan for the sample trip')
  await send()

  expect(b.draft.value.text).toBe('write a plan for the sample trip')
  expect(a.draft.value.text).toBe('')
  expect(b.sendMessage).not.toHaveBeenCalled()
})

it.each([
  ['no new chat could be opened', null, ''],
  ['the new chat has a draft of its own', 'tab-b', 'sample draft'],
])('leaves the words after /new where they were when %s', async (_name, opened, draft) => {
  b.draft.value.text = draft
  vi.spyOn(service, 'newTab').mockImplementation(async () => {
    if (opened) service.activeTabId.value = opened
    return opened
  })
  input().vm.setText('/new write a plan')
  await send()

  expect(a.draft.value.text).toBe('write a plan')
  expect(b.draft.value.text).toBe(draft)
})
