import { expect, it, vi } from 'vitest'
import { Notice, TFile, type Plugin } from 'obsidian'
import { registerEditorImageImports } from '@/media/editorImageImports'

vi.mock('@/media/importImageFile', async (original) => ({
  ...(await original<typeof import('@/media/importImageFile')>()),
  externalImageSize: () => 2000,
  storeIncoming: vi.fn(),
}))
vi.mock('@/media/imageImport', () => ({
  canCompressImport: () => true,
  normalizeImageImport: vi.fn(async (name: string, blob: Blob) => ({ name, blob })),
}))
import { storeIncoming } from '@/media/importImageFile'

function fixture() {
  const note = Object.assign(new TFile(), { path: 'Sample.md' })
  const info: { file: TFile | null } = { file: note }
  const doc = 'Before after'
  const view = {
    state: { doc: { toString: () => doc }, selection: { main: { from: 7, to: 7 } } },
    dom: { isConnected: true },
    dispatch: vi.fn(),
  }
  const handlers = new Map<string, (...args: any[]) => void>()
  const vault = { process: vi.fn(), getAbstractFileByPath: () => note }
  const plugin = {
    app: {
      vault,
      workspace: {
        getLeavesOfType: () => [],
        on: (name: string, fn: (...args: any[]) => void) => handlers.set(name, fn),
      },
      fileManager: {
        getAvailablePathForAttachment: async (name: string) => name,
        generateMarkdownLink: () => '[[sample.png]]',
      },
    },
    registerEvent: vi.fn(),
    registerEditorExtension: vi.fn(),
  }
  registerEditorImageImports(plugin as unknown as Plugin)
  return {
    note,
    info,
    view,
    vault,
    doc,
    paste: (...names: string[]) =>
      handlers.get('editor-paste')!(
        {
          clipboardData: { files: names.map((name) => new File(['image'], name)) },
          preventDefault: vi.fn(),
        },
        { activeCM: view },
        info
      ),
    drop: (name: string) => {
      Object.assign(view, { posAtCoords: () => 7 })
      handlers.get('editor-drop')!(
        { dataTransfer: { files: [new File(['image'], name)] }, preventDefault: vi.fn() },
        { activeCM: view },
        info
      )
    },
  }
}

it('reports a failed save and embeds the remaining files', async () => {
  Notice.shown.length = 0
  const { paste, view } = fixture()
  vi.mocked(storeIncoming)
    .mockRejectedValueOnce(new Error('Disk is full'))
    .mockResolvedValueOnce(new TFile())
  paste('failed.png', 'sample.png')
  await vi.waitFor(() => expect(view.dispatch).toHaveBeenCalledOnce())
  expect(Notice.shown).toContainEqual(expect.stringContaining('Disk is full'))
})

it.each([false, true])(
  'embeds in the original closed note when its text changed=%s',
  async (changed) => {
    const { paste, view, vault, note, info, doc } = fixture()
    vi.mocked(storeIncoming).mockImplementationOnce(async () => {
      info.file = changed ? Object.assign(new TFile(), { path: 'Other.md' }) : null
      return new TFile()
    })
    const text = changed ? doc + ' edited' : doc
    vault.process.mockImplementation(async (_file, edit) => edit(text))
    paste('sample.png')
    await vi.waitFor(() => expect(vault.process).toHaveBeenCalledWith(note, expect.any(Function)))
    expect(view.dispatch).not.toHaveBeenCalled()
    const edit = vault.process.mock.calls[0][1]
    expect(edit(text)).toBe(changed ? text + '\n![[sample.png]]' : 'Before ![[sample.png]]after')
  }
)

it('names a pasted picture as the host does and keeps the name of a dropped file', async () => {
  const { paste, drop, view } = fixture()
  vi.mocked(storeIncoming).mockClear().mockResolvedValue(new TFile())
  paste('image.png')
  await vi.waitFor(() => expect(view.dispatch).toHaveBeenCalledTimes(1))
  drop('holiday.png')
  await vi.waitFor(() => expect(view.dispatch).toHaveBeenCalledTimes(2))
  const names = vi.mocked(storeIncoming).mock.calls.map(([, incoming]) => incoming.name)
  expect(names[0]).toMatch(/^Pasted image \d{14}\.png$/)
  expect(names[1]).toBe('holiday.png')
})
