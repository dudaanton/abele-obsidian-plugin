import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { nextTick, ref } from 'vue'
import { fakeNoteEditors } from '../helpers/fakeNoteEditor'
import { TFile } from 'obsidian'
import AiChat from '@/components/AiChat.vue'
import AiChatInput from '@/components/AiChatInput.vue'
import AiChatMessage from '@/components/AiChatMessage.vue'
import { CommentService } from '@/ai/CommentService'
import { ChatService } from '@/ai/ChatService'
import { AbeleConfig } from '@/services/AbeleConfig'
import { DEFAULT_AI_SETTINGS } from '@/ai/types'
import { useVault } from '../helpers/testEnv'
import { fakeChatSession } from '../helpers/fakeChatSession'

vi.mock('@/editor/embeddedEditor', () => import('../helpers/fakeNoteEditor'))
const convert = vi.hoisted(() => vi.fn())
const external = vi.hoisted(() => vi.fn())
vi.mock('@/ai/attachments', async (original) => ({ ...await original<any>(), importExternalFile: external }))
vi.mock('@/media/importImageFile', () => ({ imageFileForImport: convert, createImportedBinary: vi.fn() }))
let finish: (file: TFile) => void
let finishExternal: (file: TFile) => void
let source: TFile
let png: TFile
let service: ChatService
type DraftSession = ReturnType<typeof fakeChatSession> & {
  updateDraftContent?: (id: string, content: string) => void
}
let a: DraftSession
let b: DraftSession
let wrapper: ReturnType<typeof mount>
beforeEach(async () => {
  const app = useVault([
    { path: 'Pictures/sample.heic', content: '' },
    { path: 'Pictures/sample.png', content: '' },
    { path: 'Pictures/sample-drawn.png', content: '' },
  ])
  source = app.vault.getAbstractFileByPath('Pictures/sample.heic') as TFile
  png = app.vault.getAbstractFileByPath('Pictures/sample.png') as TFile
  convert.mockReset().mockImplementation(() => new Promise<TFile>((resolve) => { finish = resolve }))
  external.mockReset().mockImplementation(() => new Promise<TFile>((resolve) => { finishExternal = resolve }))
  AbeleConfig.getInstance().ai = { ...DEFAULT_AI_SETTINGS }
  service = ChatService.getInstance()
  service.tabOrder.value = ['tab-a', 'tab-b']
  service.activeTabId.value = 'tab-a'
  service.pendingInput.value = null
  a = fakeChatSession({ kind: 'chat', overrides: { conversationVersion: ref(0) } })
  b = fakeChatSession({ kind: 'chat', overrides: { conversationVersion: ref(0) } })
  a.sendMessage = vi.fn()
  b.sendMessage = vi.fn()
  a.scopeResolver.addFile = vi.fn()
  b.scopeResolver.addFile = vi.fn()
  vi.spyOn(service, 'ensureInitialized').mockImplementation(() => {})
  vi.spyOn(service, 'activeSession', 'get').mockImplementation(() => ({ value: service.activeTabId.value === 'tab-a' ? a : b }) as never)
  vi.spyOn(service, 'getSession').mockImplementation((id) => (id === 'tab-a' ? a : id === 'tab-b' ? b : undefined) as never)
  wrapper = mount(AiChat, { attachTo: document.body, global: { stubs: { AiRunView: true } } })
  await nextTick()
})
afterEach(() => { wrapper.unmount(); vi.restoreAllMocks() })
const input = () => wrapper.getComponent(AiChatInput)
async function switchTo(id: string) {
  service.activeTabId.value = id
  await nextTick(); await nextTick()
}

it('keeps the interceptor editing target with its text when the whole panel is reopened', async () => {
  a.allMessages.value = [{ id: 'sample-edit', role: 'user', content: 'Original sample draft', timestamp: 1, draft: true }]
  a.updateDraftContent = vi.fn((id, content) => {
    const message = a.allMessages.value.find((m) => m.id === id)
    if (message) message.content = content
  })
  await nextTick()
  wrapper.getComponent(AiChatMessage).vm.$emit('edit-draft', 'sample-edit')
  input().vm.setText('Edited sample draft')
  wrapper.unmount()
  wrapper = mount(AiChat, { attachTo: document.body })
  await nextTick(); await nextTick()
  fakeNoteEditors.at(-1)!.press('Shift-Enter')
  expect(a.updateDraftContent).toHaveBeenCalledWith('sample-edit', 'Edited sample draft')
  expect(a.sendMessage).not.toHaveBeenCalled()
  expect(a.allMessages.value).toHaveLength(1)
  expect(a.allMessages.value[0].content).toBe('Edited sample draft')
})

it('does not apply another session editing target when tabs change', async () => {
  a.allMessages.value = [{ id: 'sample-edit', role: 'user', content: 'Original sample draft', timestamp: 1, draft: true }]
  b.updateDraftContent = vi.fn()
  await nextTick()
  wrapper.getComponent(AiChatMessage).vm.$emit('edit-draft', 'sample-edit')
  await switchTo('tab-b')
  input().vm.setText('A new sample message')
  fakeNoteEditors.at(-1)!.press('Shift-Enter')
  expect(b.updateDraftContent).not.toHaveBeenCalled()
  expect(b.sendMessage).toHaveBeenCalledWith('A new sample message', [])
})

it.each(['vault', 'external'])('finishes a %s import after a live comment session is handed back to CommentService', async (kind) => {
  let pending: Promise<void> | undefined
  if (kind === 'vault') input().vm.addAttachment(source)
  else pending = input().vm.importFiles([new File(['sample'], 'sample.heic')])
  const comments = CommentService.getInstance()
  comments.sessions.set('sample-comment-a', a as never)
  await switchTo('tab-b')
  // hideFromSidebar releases the tab without destroying this CommentService-owned session.
  service.tabOrder.value = ['tab-b']
  vi.mocked(service.getSession).mockImplementation((id) => id === 'tab-b' ? b as never : undefined)
  if (kind === 'vault') finish(png)
  else finishExternal(png)
  if (pending) await pending
  await flushPromises()
  expect(a.draft.value.attachments.map((f: TFile) => f.path)).toEqual([png.path])
  expect(a.scopeResolver.addFile).toHaveBeenCalledWith(png.path)
  expect(b.scopeResolver.addFile).not.toHaveBeenCalled()
  service.tabOrder.value.push('tab-a')
  vi.mocked(service.getSession).mockImplementation((id) => (id === 'tab-a' ? a : b) as never)
  await switchTo('tab-a')
  expect(input().vm.takeDraft().attachments.map((f: TFile) => f.path)).toEqual([png.path])
  comments.sessions.delete('sample-comment-a')
})

it.each(['destroyed', 'replaced'])('rejects completion for a %s comment conversation even after handoff', async (reason) => {
  input().vm.addAttachment(source)
  const comments = CommentService.getInstance()
  comments.sessions.set('sample-comment-a', a as never)
  await switchTo('tab-b')
  service.tabOrder.value = ['tab-b']
  vi.mocked(service.getSession).mockImplementation((id) => id === 'tab-b' ? b as never : undefined)
  if (reason === 'replaced') a.conversationVersion.value++
  else (a as any).isDestroyed = true
  finish(png)
  await flushPromises()
  expect(a.scopeResolver.addFile).not.toHaveBeenCalled()
  expect(b.scopeResolver.addFile).not.toHaveBeenCalled()
  comments.sessions.delete('sample-comment-a')
})

it('keeps a pending HEIC in its originating draft and grants only that session access', async () => {
  input().vm.addAttachment(source)
  await switchTo('tab-b')
  finish(png)
  await flushPromises()
  expect(input().vm.takeDraft().attachments).toEqual([])
  expect(b.scopeResolver.addFile).not.toHaveBeenCalled()
  expect(a.scopeResolver.addFile).toHaveBeenCalledWith(png.path)
  await switchTo('tab-a')
  expect(input().vm.takeDraft().attachments.map((f: TFile) => f.path)).toEqual([png.path])
  expect(convert).toHaveBeenCalledOnce()
})

it('keeps a delayed disk or clipboard import in its originating draft too', async () => {
  const pending = input().vm.importFiles([new File(['sample'], 'sample.heic')])
  await switchTo('tab-b')
  finishExternal(png)
  await pending
  expect(input().vm.takeDraft().attachments).toEqual([])
  expect(b.scopeResolver.addFile).not.toHaveBeenCalled()
  expect(a.scopeResolver.addFile).toHaveBeenCalledWith(png.path)
  await switchTo('tab-a')
  expect(input().vm.takeDraft().attachments.map((f: TFile) => f.path)).toEqual([png.path])
})

it('does not submit the previous conversation draft before a tab switch has painted', async () => {
  input().vm.addAttachment(png)
  service.activeTabId.value = 'tab-b'
  fakeNoteEditors.at(-1)!.press('Shift-Enter')
  expect(b.sendMessage).not.toHaveBeenCalled()
})

it('keeps a just-completed import when returning to a tab with a pending drawing replacement', async () => {
  input().vm.addAttachment(png)
  input().vm.addAttachment(source)
  await switchTo('tab-b')
  service.pendingInput.value = { text: '', tabId: 'tab-a', replaceAttachment: png.path, attachments: ['Pictures/sample-drawn.png'] }
  service.activeTabId.value = 'tab-a'
  finish(png)
  await flushPromises()
  expect(input().vm.takeDraft().attachments.map((f: TFile) => f.path)).toEqual([png.path, 'Pictures/sample-drawn.png'])
  expect(b.scopeResolver.addFile).not.toHaveBeenCalled()
})

it('rejects a queued picture return for an earlier conversation in the same tab', async () => {
  a.conversationVersion.value++
  service.pendingInput.value = { text: '', tabId: 'tab-a', conversationVersion: 0, attachments: [png.path] } as never
  await flushPromises()
  expect(input().vm.takeDraft().attachments).toEqual([])
  expect(a.scopeResolver.addFile).not.toHaveBeenCalled()
  expect(service.pendingInput.value).toBeNull()
})

it.each(['load', 'reset'])('invalidates imports when %s replaces the conversation inside one tab', async () => {
  input().vm.addAttachment(source)
  a.conversationVersion.value++
  await nextTick(); await nextTick()
  finish(png)
  await flushPromises()
  expect(input().vm.takeDraft().attachments).toEqual([])
  expect(a.scopeResolver.addFile).not.toHaveBeenCalled()
})

it.each(['vault', 'external'])('preserves another %s import and its send barrier when a drawing returns', async (kind) => {
  input().vm.addAttachment(png)
  let pending: Promise<void> | undefined
  if (kind === 'vault') input().vm.addAttachment(source)
  else pending = input().vm.importFiles([new File(['sample'], 'sample.heic')])
  service.pendingInput.value = { text: '', tabId: 'tab-a', replaceAttachment: png.path, attachments: ['Pictures/sample-drawn.png'] }
  await nextTick(); await nextTick()
  fakeNoteEditors.at(-1)!.press('Shift-Enter')
  expect(a.sendMessage).not.toHaveBeenCalled()
  if (kind === 'vault') finish(png)
  else finishExternal(png)
  if (pending) await pending
  await flushPromises()
  // Vault conversion keeps its placeholder's slot; an external import appends on completion.
  expect(input().vm.takeDraft().attachments.map((f: TFile) => f.path)).toEqual(kind === 'vault'
    ? [png.path, 'Pictures/sample-drawn.png']
    : ['Pictures/sample-drawn.png', png.path])
  expect(a.scopeResolver.addFile).toHaveBeenCalledWith(png.path)
})

it.each(['vault', 'external'])('retains a pending %s import when incoming text replaces the draft after a run visit', async (kind) => {
  vi.spyOn(service, 'activeRun', 'get').mockImplementation(() => service.activeTabId.value === 'run:sample' ? ({ runId: 'sample' } as never) : null)
  service.tabOrder.value.push('run:sample')
  let pending: Promise<void> | undefined
  if (kind === 'vault') input().vm.addAttachment(source)
  else pending = input().vm.importFiles([new File(['sample'], 'sample.heic')])
  await switchTo('run:sample')
  service.pendingInput.value = { text: 'Incoming sample passage', tabId: 'tab-a', focus: true }
  await switchTo('tab-a')
  expect(input().vm.takeDraft().text).toBe('Incoming sample passage')
  fakeNoteEditors.at(-1)!.press('Shift-Enter')
  expect(a.sendMessage).not.toHaveBeenCalled()
  if (kind === 'vault') finish(png)
  else finishExternal(png)
  if (pending) await pending
  await flushPromises()
  expect(input().vm.takeDraft().attachments.map((f: TFile) => f.path)).toEqual([png.path])
  expect(a.scopeResolver.addFile).toHaveBeenCalledWith(png.path)
  fakeNoteEditors.at(-1)!.press('Shift-Enter')
  expect(a.sendMessage).toHaveBeenCalledWith(`[[${png.path}]] Incoming sample passage`, [png.path])
})

it.each(['vault', 'external'])('keeps the pending %s import and send barrier after the entire chat panel is remounted', async (kind) => {
  input().vm.setText('An unfinished sample message')
  let pending: Promise<void> | undefined
  if (kind === 'vault') input().vm.addAttachment(source)
  else pending = input().vm.importFiles([new File(['sample'], 'sample.heic')])
  wrapper.unmount()
  wrapper = mount(AiChat, { attachTo: document.body, global: { stubs: { AiRunView: true } } })
  await nextTick(); await nextTick()
  input().vm.setText('Sending must wait')
  fakeNoteEditors.at(-1)!.press('Shift-Enter')
  expect(a.sendMessage).not.toHaveBeenCalled()
  if (kind === 'vault') finish(png)
  else finishExternal(png)
  if (pending) await pending
  await flushPromises()
  expect(input().vm.takeDraft().attachments.map((f: TFile) => f.path)).toEqual([png.path])
  expect(a.scopeResolver.addFile).toHaveBeenCalledWith(png.path)
})

it('shows an import completed while the whole panel was closed in the newly opened panel', async () => {
  input().vm.setText('A preserved sample draft')
  input().vm.addAttachment(source)
  wrapper.unmount()
  finish(png)
  await flushPromises()
  wrapper = mount(AiChat, { attachTo: document.body, global: { stubs: { AiRunView: true } } })
  await nextTick(); await nextTick()
  expect(input().vm.takeDraft().text).toBe(`A preserved sample draft [[${png.path}]]`)
  expect(input().vm.takeDraft().attachments.map((f: TFile) => f.path)).toEqual([png.path])
  expect(a.scopeResolver.addFile).toHaveBeenCalledWith(png.path)
})

it('keeps the send barrier and completion through a delegated-run composer remount', async () => {
  vi.spyOn(service, 'activeRun', 'get').mockImplementation(() => service.activeTabId.value === 'run:sample' ? ({ runId: 'sample' } as never) : null)
  service.tabOrder.value.push('run:sample')
  const original = input().vm
  original.addAttachment(source)
  await switchTo('run:sample')
  expect(wrapper.findComponent(AiChatInput).exists()).toBe(false)
  await switchTo('tab-a')
  expect(input().vm).not.toBe(original)
  fakeNoteEditors.at(-1)!.press('Shift-Enter')
  expect(a.sendMessage).not.toHaveBeenCalled()
  finish(png)
  await flushPromises()
  expect(input().vm.takeDraft().attachments.map((f: TFile) => f.path)).toEqual([png.path])
  expect(a.scopeResolver.addFile).toHaveBeenCalledWith(png.path)
})

it('delivers a completed import while the composer is still unmounted on a run tab', async () => {
  vi.spyOn(service, 'activeRun', 'get').mockImplementation(() => service.activeTabId.value === 'run:sample' ? ({ runId: 'sample' } as never) : null)
  service.tabOrder.value.push('run:sample')
  input().vm.addAttachment(source)
  await switchTo('run:sample')
  finish(png)
  await flushPromises()
  expect(a.scopeResolver.addFile).toHaveBeenCalledWith(png.path)
  await switchTo('tab-a')
  expect(input().vm.takeDraft().attachments.map((f: TFile) => f.path)).toEqual([png.path])
})

it('preserves import ownership and the send barrier when aborted queued messages restore the draft', async () => {
  input().vm.addAttachment(source)
  a.isStreaming.value = true
  a.takeQueuedMessages = () => [{ id: 'sample-queued', content: 'queued words', attachments: [] }]
  await nextTick()
  await wrapper.get('[data-icon="square"]').trigger('click')
  a.isStreaming.value = false
  await nextTick()
  fakeNoteEditors.at(-1)!.press('Shift-Enter')
  expect(a.sendMessage).not.toHaveBeenCalled()
  finish(png)
  await flushPromises()
  expect(input().vm.takeDraft().attachments.map((f: TFile) => f.path)).toEqual([png.path])
  expect(input().vm.takeDraft().text).toBe(`[[${png.path}]] queued words`)
})

it('handles a drop in the composer exactly once, without bubbling into the chat', async () => {
  const event = new Event('drop', { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'dataTransfer', { value: {
    types: ['text/plain'], files: [], getData: (type: string) => type === 'text/plain' ? source.path : '',
  } })
  input().element.dispatchEvent(event)
  expect(convert).toHaveBeenCalledOnce()
  finish(png)
  await flushPromises()
  expect(input().vm.takeDraft().attachments.map((f: TFile) => f.path)).toEqual([png.path])
})

it('still accepts an Obsidian file URI dropped into the composer', async () => {
  const event = new Event('drop', { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'dataTransfer', { value: {
    types: ['text/plain'], files: [],
    getData: (type: string) => type === 'text/plain' ? `obsidian://open?file=${encodeURIComponent(source.path)}` : '',
  } })
  input().element.dispatchEvent(event)
  expect(convert).toHaveBeenCalledOnce()
  finish(png)
  await flushPromises()
  expect(input().vm.takeDraft().attachments.map((f: TFile) => f.path)).toEqual([png.path])
})

it('deduplicates an in-flight conversion and does not restore a removed attachment', async () => {
  input().vm.addAttachment(source)
  input().vm.addAttachment(source)
  expect(convert).toHaveBeenCalledOnce()
  input().vm.putDraft({ text: '', attachments: [] })
  finish(png)
  await flushPromises()
  expect(input().vm.takeDraft().attachments).toEqual([])
  expect(a.scopeResolver.addFile).not.toHaveBeenCalled()
})

it('waits for draft edit consent before replacing the composer on a phone', async () => {
  const prepareDraftEdit = vi.fn().mockRejectedValue(new DOMException('Cancelled', 'AbortError'))
  Object.assign(a, { phoneHistoryPaged: true, prepareDraftEdit })
  a.allMessages.value = [
    { id: 'sample-edit', role: 'user', content: 'Sample draft', timestamp: 1, draft: true },
  ]
  await nextTick()
  input().vm.setText('Keep these words')
  wrapper.getComponent(AiChatMessage).vm.$emit('edit-draft', 'sample-edit')
  await flushPromises()
  expect(prepareDraftEdit).toHaveBeenCalledOnce()
  expect(a.draft.value.text).toBe('Keep these words')
  expect(a.draft.value.editingDraftId).toBeUndefined()
})


it('removes a single untouched picture link when its attachment is removed', async () => {
  input().vm.setText('Compare')
  input().vm.addAttachment(png)
  await flushPromises()
  expect(input().vm.takeDraft().text).toBe(`Compare [[${png.path}]]`)
  await wrapper.get('.abele-chat-input__attachment-remove').trigger('click')
  expect(input().vm.takeDraft().text).toBe('Compare')
  expect(input().vm.takeDraft().attachments).toEqual([])
})
