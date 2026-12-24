/** What was typed and not sent, after the app was ended in the background. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { mount } from '@vue/test-utils'
import { TFile } from 'obsidian'
import AiChatInput from '@/components/AiChatInput.vue'
import { ChatService } from '@/ai/ChatService'
import { ChatSession } from '@/ai/ChatSession'
import { AgentRegistry } from '@/ai/agents/AgentRegistry'
import { AbeleConfig } from '@/services/AbeleConfig'
import { DEFAULT_AI_SETTINGS } from '@/ai/types'
import { useVault } from '../helpers/testEnv'

vi.mock('@/editor/embeddedEditor', () => import('../helpers/fakeNoteEditor'))
vi.mock('obsidian', async (importOriginal) => ({
  ...(await importOriginal<typeof import('obsidian')>()),
  debounce: (await import('../helpers/deferredDebounce')).deferredDebounce,
}))

const KEY = 'abele-agent-tabs'
const CHAT = 'SampleChats/sample.abchat'
let app: ReturnType<typeof useVault>

/** The process gone with no goodbye: what is on the device is all there is. */
async function killAndReopen(): Promise<ChatService> {
  const kept = structuredClone(app.loadLocalStorage(KEY))
  ChatService.getInstance().destroy()
  app.saveLocalStorage(KEY, kept)
  const service = ChatService.getInstance()
  await service.restoreTabs()
  return service
}
const hide = async () => {
  await nextTick()
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
  document.dispatchEvent(new Event('visibilitychange'))
}
const drafts = () => (app.loadLocalStorage(KEY) as { tabs: { draft?: unknown }[] }).tabs
const session = (service: ChatService, at = 0) => service.getSession(service.tabOrder.value[at])!
const photo = () => app.vault.getAbstractFileByPath('sample-image.png') as TFile

beforeEach(() => {
  ChatService.getInstance().destroy()
  app = useVault([
    { path: CHAT, content: '' },
    { path: 'sample-image.png' },
    { path: 'sample-note.md' },
  ])
  AgentRegistry.destroy()
  AbeleConfig.getInstance().ai = { ...DEFAULT_AI_SETTINGS, enabled: true, agents: [] }
  vi.spyOn(ChatSession.prototype, 'load').mockImplementation(async function (file) {
    this.currentChatFile.value = file
  })
})
afterEach(() => {
  ChatService.getInstance().destroy()
  vi.restoreAllMocks()
})

it('is back in its own tab with its files, for a saved chat and for one with no file', async () => {
  app.saveLocalStorage(KEY, { tabs: [{ chatFilePath: CHAT }], activeIndex: 0 })
  const service = ChatService.getInstance()
  await service.restoreTabs()
  service.createTab()
  session(service, 0).draft.value.text = 'Long sample message'
  session(service, 0).draft.value.attachments = [photo()]
  session(service, 1).draft.value.text = 'Another one'
  await hide()

  const again = await killAndReopen()
  expect(session(again, 0).currentChatFile.value?.path).toBe(CHAT)
  expect(session(again, 0).draft.value.text).toBe('Long sample message')
  expect(session(again, 0).draft.value.attachments).toEqual([photo()])
  expect(session(again, 1).draft.value.text).toBe('Another one')
})

it('is not written on every key, and goes from the device as soon as it is sent', async () => {
  const service = ChatService.getInstance()
  await service.restoreTabs()
  const write = vi.spyOn(app, 'saveLocalStorage')
  for (const text of ['S', 'Sa', 'Sam']) {
    session(service).draft.value.text = text
    await nextTick()
  }
  expect(write).not.toHaveBeenCalled()
  await hide()
  expect(write).toHaveBeenCalledOnce()
  expect(drafts()[0].draft).toEqual({ text: 'Sam' })

  session(service).draft.value.text = ''
  await nextTick()
  expect(drafts()[0].draft).toBeUndefined()
})

it('still lets the agent read the attached note of a chat that has no file', async () => {
  const service = ChatService.getInstance()
  await service.restoreTabs()
  session(service).draft.value.attachments = [
    app.vault.getAbstractFileByPath('sample-note.md') as TFile,
  ]
  await hide()
  const again = await killAndReopen()
  expect(session(again).scopeResolver.entries.value).toContainEqual({
    type: 'file',
    path: 'sample-note.md',
  })
})

it.each(['Sample words', ''])('does not bring back a file taken off it (%j)', async (text) => {
  const service = ChatService.getInstance()
  await service.restoreTabs()
  const draft = session(service).draft.value
  draft.text = text
  draft.attachments = [photo()]
  await hide()
  expect(drafts()[0].draft).toMatchObject({ attachments: ['sample-image.png'] })

  const composer = mount(AiChatInput, {
    props: {
      isStreaming: false,
      isBusy: false,
      canContinue: false,
      tokenDisplay: '',
      scopeLabel: '',
      conversationDraft: draft,
    },
  })
  await composer.get('.abele-chat-input__attachment-remove').trigger('click')
  await hide()
  composer.unmount()
  const again = await killAndReopen()
  expect(session(again).draft.value.text).toBe(text)
  expect(session(again).draft.value.attachments).toEqual([])
})

it('waits in the chat in front when its own is no longer there', async () => {
  app.saveLocalStorage(KEY, {
    tabs: [{ chatFilePath: 'SampleChats/gone.abchat', draft: { text: 'Sample words' } }],
    activeIndex: 0,
  })
  const service = ChatService.getInstance()
  await service.restoreTabs()
  expect(service.unsentWords.value).toBe('Sample words')
})

it('is still there after a second restart when no chat was opened to take it', async () => {
  const draft = { text: 'Sample words', attachments: ['sample-image.png'] }
  app.saveLocalStorage(KEY, {
    tabs: [{ chatFilePath: 'SampleChats/gone.abchat', draft }],
    activeIndex: 0,
  })
  await ChatService.getInstance().restoreTabs()
  for (let restart = 0; restart < 2; restart++) {
    const service = await killAndReopen()
    expect(service.unsentWords.value).toBe('Sample words')
    expect(service.unsentFiles.value).toEqual(['sample-image.png'])
  }
})

it('is gone from the device once a chat has taken it', async () => {
  const service = ChatService.getInstance()
  await service.restoreTabs()
  service.keepUnsent('Sample words', ['sample-image.png'])
  await nextTick()
  expect(app.loadLocalStorage(KEY)).toMatchObject({ unsent: { text: 'Sample words' } })

  session(service).draft.value.text = 'Sample words'
  service.unsentWords.value = ''
  service.unsentFiles.value = []
  await nextTick()
  expect(app.loadLocalStorage(KEY)).not.toHaveProperty('unsent')
  expect(drafts()[0].draft).toEqual({ text: 'Sample words' })
})

it('keeps the tabs when a draft is too long or the device has no room for it', async () => {
  const service = ChatService.getInstance()
  await service.restoreTabs()
  service.createTab()
  session(service, 0).draft.value.text = 'x'.repeat(1_000_000)
  session(service, 1).draft.value.text = 'Short'
  await hide()
  expect(drafts().map((tab) => tab.draft)).toEqual([undefined, { text: 'Short' }])

  const real = app.saveLocalStorage.bind(app)
  vi.spyOn(app, 'saveLocalStorage').mockImplementation((key, value) => {
    if (/"(draft|unsent)"/.test(JSON.stringify(value))) throw new Error('QuotaExceededError')
    real(key, value)
  })
  service.saveTabs()
  expect(drafts()).toHaveLength(2)
  session(service, 1).draft.value.text = ''
  service.keepUnsent('Sample words')
  await nextTick()
  expect(drafts()).toHaveLength(2)
})
