import { afterEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { TFile } from 'obsidian'
import { useChatInputAttachments } from '@/composables/useChatInputAttachments'
import { GlobalStore } from '@/stores/GlobalStore'
import { importExternalFile } from '@/ai/attachments'
import type { ChatDraft } from '@/ai/types'
import type { ConversationOwner } from '@/ai/draftImports'
import { useVault } from '../helpers/testEnv'

vi.mock('@/ai/attachments', async (original) => ({
  ...(await original<typeof import('@/ai/attachments')>()),
  importExternalFile: vi.fn(),
}))
afterEach(() => vi.restoreAllMocks())

describe('composer attachment delivery', () => {
  it('keeps a delayed external import in its captured draft after a tab change', async () => {
    useVault([{ path: 'sample.txt', raw: 'Sample file' }])
    const imported = GlobalStore.getInstance().app.vault.getAbstractFileByPath(
      'sample.txt'
    ) as TFile
    let complete!: (file: TFile) => void
    vi.mocked(importExternalFile).mockImplementation(
      () =>
        new Promise((resolve) => {
          complete = resolve
        })
    )
    const origin: ConversationOwner = { sessionId: 'first', version: 0 }
    let owner = origin
    const original: ChatDraft = { text: 'Original draft', attachments: [] }
    const draft = ref(original)
    const ready = vi.fn()
    const imports = useChatInputAttachments({
      props: { ownsConversation: () => true, attachmentReady: ready },
      draft,
      owner: () => owner,
      fileInputEl: ref(null),
      emitAttachFile: vi.fn(),
    })
    const pending = imports.importFiles([new File(['sample'], 'sample.txt')])
    expect(draft.value.imports?.pending.size).toBe(1)
    const firstDraft = draft.value
    owner = { sessionId: 'second', version: 0 }
    draft.value = { text: 'Second draft', attachments: [] }
    complete(imported)
    await pending
    expect(firstDraft.attachments.map((file) => file.path)).toEqual(['sample.txt'])
    expect(draft.value.attachments).toEqual([])
    expect(ready).toHaveBeenCalledWith('sample.txt', origin)
    expect(firstDraft.imports?.pending.size).toBe(0)
  })

  it('keeps the original picture insertion point while typing', async () => {
    useVault([{ path: 'sample.png', raw: '' }, { path: 'sample-1.png', raw: '' }])
    const file = GlobalStore.getInstance().app.vault.getAbstractFileByPath('sample.png') as TFile
    vi.mocked(importExternalFile)
      .mockResolvedValueOnce(file)
      .mockRejectedValueOnce(new Error('Sample import failed'))
      .mockResolvedValueOnce(GlobalStore.getInstance().app.vault.getAbstractFileByPath('sample-1.png') as TFile)
    const draft = ref<ChatDraft>({ text: 'leftright', attachments: [] })
    const imports = useChatInputAttachments({
      props: {},
      draft,
      owner: () => undefined,
      fileInputEl: ref(null),
      emitAttachFile: vi.fn(),
      selection: () => ({ from: 4, to: 4 }),
    })
    const pending = imports.importFiles([
      new File([], 'sample.png'),
      new File([], 'missing.png'),
      new File([], 'sample.png'),
    ])
    const firstDraft = draft.value
    firstDraft.text = 'new leftright'
    firstDraft.text = 'new leftright end'
    draft.value = { text: 'Another draft', attachments: [] }
    await pending
    expect(draft.value.text).toBe('Another draft')
    expect(draft.value.attachments).toEqual([])
    expect(firstDraft.text).toBe('new left [[sample.png]] [[sample-1.png]] right end')
  })

  it('replaces the selected words and leaves adjacent punctuation alone', async () => {
    useVault([{ path: 'sample.png', raw: '' }])
    const file = GlobalStore.getInstance().app.vault.getAbstractFileByPath('sample.png') as TFile
    vi.mocked(importExternalFile).mockResolvedValueOnce(file)
    const draft = ref<ChatDraft>({ text: 'See (placeholder).', attachments: [] })
    const imports = useChatInputAttachments({
      props: {},
      draft,
      owner: () => undefined,
      fileInputEl: ref(null),
      emitAttachFile: vi.fn(),
      selection: () => ({ from: 5, to: 16 }),
    })
    await imports.importFiles([new File([], 'sample.png')])
    expect(draft.value.text).toBe('See ([[sample.png]]).')
  })

  it('ignores paste and dragover for text-only sessions', async () => {
    useVault([])
    const imports = useChatInputAttachments({
      props: { textOnly: true },
      draft: ref({ text: '', attachments: [] }),
      owner: () => undefined,
      fileInputEl: ref(null),
      emitAttachFile: vi.fn(),
    })
    const preventDefault = vi.fn()
    await imports.onPaste({ preventDefault } as unknown as ClipboardEvent)
    imports.onDragOver()
    expect(preventDefault).not.toHaveBeenCalled()
    expect(imports.isDragging.value).toBe(false)
  })
})
