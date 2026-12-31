/** Words that waited for a key's address go to the chat they were spoken in. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import AiChat from '@/components/AiChat.vue'
import VoiceRecorder from '@/components/VoiceRecorder.vue'
import type { RecorderState } from '@/audio/useRecorder'
import { ChatService } from '@/ai/ChatService'
import { DEFAULT_AI_SETTINGS } from '@/ai/types'
import { KeyAddressWaits } from '@/secrets/destinations'
import { AbeleConfig } from '@/services/AbeleConfig'
import { useVault } from '../helpers/testEnv'
import { fakeChatSession } from '../helpers/fakeChatSession'
import { resetFakeNoteEditors } from '../helpers/fakeNoteEditor'

const { options, allow } = vi.hoisted(() => ({ options: vi.fn(), allow: vi.fn() }))

vi.mock('@/editor/embeddedEditor', () => import('../helpers/fakeNoteEditor'))
vi.mock('@/audio/useRecorder', () => ({
  useRecorder: () => ({
    state: { value: 'recorded' satisfies RecorderState },
    levels: { value: [] },
    elapsed: { value: 0 },
    recording: { value: new Blob(['sample']) },
    error: { value: '' },
    start: vi.fn(),
    reset: vi.fn(),
    dispose: vi.fn(),
  }),
}))
vi.mock('@/audio/wav', () => ({ toWav: async () => new Uint8Array([1]) }))
vi.mock('@/ai/transcription', () => ({ transcribe: async () => 'spoken words' }))
vi.mock('@/ai/transcriptionSettings', () => ({ transcriptionOptions: options }))
vi.mock('@/secrets/manualConsent', () => ({
  allowWaitingService: allow,
  keyConsentError: () => 'Could not save key permission',
}))

let service: ChatService
let a: ReturnType<typeof fakeChatSession>
let b: ReturnType<typeof fakeChatSession>
let wrapper: ReturnType<typeof mount>

beforeEach(async () => {
  useVault([])
  resetFakeNoteEditors()
  AbeleConfig.getInstance().ai = { ...DEFAULT_AI_SETTINGS }
  service = ChatService.getInstance()
  service.tabOrder.value = ['tab-a', 'tab-b']
  service.activeTabId.value = 'tab-a'
  a = fakeChatSession({ kind: 'chat', overrides: { sendMessage: vi.fn() } })
  b = fakeChatSession({ kind: 'chat', overrides: { sendMessage: vi.fn() } })
  vi.spyOn(service, 'ensureInitialized').mockImplementation(() => {})
  vi.spyOn(service, 'activeSession', 'get').mockImplementation(
    () => ({ value: service.activeTabId.value === 'tab-a' ? a : b }) as never
  )
  wrapper = mount(AiChat, { attachTo: document.body, global: { stubs: { AiRunView: true } } })
  await flushPromises()
})

afterEach(() => {
  wrapper.unmount()
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

it('keeps the words with their chat when another is opened while the address is saved', async () => {
  options.mockImplementation(() => {
    throw new KeyAddressWaits(
      { keyId: 'sample-key', name: 'Sample speech', origin: 'https://speech.example' },
      'unconfirmed'
    )
  })
  let saved!: () => void
  allow.mockImplementation(() => new Promise<void>((resolve) => (saved = resolve)))
  const press = async (text: string) => {
    await wrapper
      .getComponent(VoiceRecorder)
      .findAll('button')
      .find((button) => button.text() === text)!
      .trigger('click')
    await flushPromises()
  }

  await wrapper.get('[aria-label="Dictate a message"]').trigger('click')
  await press('Send')
  await press('Allow and continue')
  service.activeTabId.value = 'tab-b'
  await flushPromises()
  options.mockReturnValue({ apiKey: 'sample-value', modelId: 'sample-model' })
  saved()
  await flushPromises()

  expect(b.sendMessage).not.toHaveBeenCalled()
  expect(b.draft.value.text).toBe('')
  expect(a.draft.value.text).toBe('spoken words')
})
