import { registerTextComments } from '@/comments/register'
import * as kit from '@/components/obsidian/mount'
import type { Plugin } from 'obsidian'
import { describe, it, expect, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import type { App } from 'obsidian'
import { TextComments } from '@/comments/TextComments'
import { subscribeCommentsChanged } from '@/editor/CommentPlugin'
import { GlobalStore } from '@/stores/GlobalStore'
import { ChatStorage } from '@/ai/ChatStorage'
import { AbeleConfig } from '@/services/AbeleConfig'
import { DEFAULT_AI_SETTINGS } from '@/ai/types'
import { buildFakeVault } from '../helpers/fakeVault'
import { encodeThread, type CommentThread } from '@/comments/model'

function setup() {
  AbeleConfig.getInstance().ai = {
    ...DEFAULT_AI_SETTINGS,
    enabled: false,
    commentFolder: 'System/Comments',
  }
  const folder = ChatStorage.commentsFolder()
  const thread: CommentThread = {
    version: 1,
    id: 'aaaaaa',
    anchor: { note: 'Notes/sample.md', quote: 'words' },
    appearance: 'yellow',
    entries: [{ id: 'bbbbbb', body: 'First', createdAt: '2025-01-02T03:04:05.000Z' }],
  }
  const fake = buildFakeVault([
    { path: 'Notes/sample.md', content: 'words%%c:aaaaaa%%' },
    { path: folder + '/aaaaaa.abcomment', content: encodeThread(thread) },
  ])
  const app = Object.assign(fake, { workspace: { iterateAllLeaves() {} } }) as unknown as App
  ;(GlobalStore.getInstance() as unknown as { _app: unknown })._app = app
  const comments = new TextComments(app)
  return { app, comments, thread, folder }
}
describe('vault human comment presentation adapter', () => {
  it('choosing the same selection reopens its persisted orphan instead of allocating a new thread', async () => {
    const m = setup()
    await m.app.vault.modify(m.app.vault.getFileByPath('Notes/sample.md')!, 'words')
    const show = vi.spyOn(m.comments, 'show').mockResolvedValue()
    const selection = { note: 'Notes/sample.md', source: 'words', from: 0, to: 5 }
    const beforeWrite = async () => {}
    await m.comments.add(selection, beforeWrite)
    expect(show).toHaveBeenCalledWith(
      expect.objectContaining({
        initial: expect.objectContaining({ thread: expect.objectContaining({ id: 'aaaaaa' }) }),
        selection,
        beforeWrite,
      })
    )
    expect(await m.comments.repository.ids()).toEqual(['aaaaaa'])
    m.comments.destroy()
  })
  it('repaints the new note paths after a folder rename', async () => {
    const m = setup()
    m.comments.touch('Notes/sample.md', ['aaaaaa'])
    await flushPromises()
    const changes: string[] = []
    const stop = subscribeCommentsChanged((note) => changes.push(note))
    m.comments.followRename('Notes', 'Archive')
    expect(changes).toContain('Archive/sample.md')
    stop()
    m.comments.destroy()
  })
  it('invalidates external changes, missing/restored files and malformed revisions without losing kind', async () => {
    const m = setup()
    m.comments.touch('Notes/sample.md', ['aaaaaa'])
    await flushPromises()
    expect(m.comments.get('aaaaaa')).toMatchObject({
      kind: 'human',
      appearance: 'yellow',
      messages: 1,
    })
    const file = m.app.vault.getFileByPath(m.folder + '/aaaaaa.abcomment')!
    await m.app.vault.modify(file, encodeThread({ ...m.thread, appearance: 'pink' }))
    m.comments.invalidate('aaaaaa')
    m.comments.touch('Notes/sample.md', ['aaaaaa'])
    await flushPromises()
    expect(m.comments.get('aaaaaa')?.appearance).toBe('pink')
    await m.app.vault.delete(file)
    m.comments.invalidate('aaaaaa')
    m.comments.touch('Notes/sample.md', ['aaaaaa'])
    await flushPromises()
    expect(m.comments.get('aaaaaa')).toMatchObject({ kind: 'human', messages: 0 })
    const restored = await m.app.vault.create(m.folder + '/aaaaaa.abcomment', '{broken')
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    m.comments.invalidate('aaaaaa')
    m.comments.touch('Notes/sample.md', ['aaaaaa'])
    await flushPromises()
    expect(m.comments.get('aaaaaa')?.state).toBe('error')
    expect(log).toHaveBeenCalled()
    log.mockRestore()
    await m.app.vault.modify(restored, encodeThread(m.thread))
    m.comments.invalidate('aaaaaa')
    m.comments.touch('Notes/sample.md', ['aaaaaa'])
    await flushPromises()
    expect(m.comments.get('aaaaaa')).toMatchObject({
      appearance: 'yellow',
      state: 'idle',
      messages: 1,
    })
    m.comments.destroy()
  })
})

it('releases pointer listeners on window close and unload', () => {
  const { comments } = setup()
  const first = document.implementation.createHTMLDocument()
  const closed = vi.spyOn(first, 'removeEventListener')
  const main = vi.spyOn(document, 'removeEventListener')
  try {
    comments.listen(document)
    comments.listen(first)
    comments.unlisten(first)
    expect(closed).toHaveBeenCalledWith('pointerdown', comments.onPress, true)
    comments.destroy()
    expect(closed).toHaveBeenCalledTimes(1)
    expect(main).toHaveBeenCalledWith('pointerdown', comments.onPress, true)
  } finally {
    main.mockRestore()
  }
})

it('listens in pop-outs already open at registration', () => {
  const { app } = setup()
  const doc = document.implementation.createHTMLDocument()
  const listen = vi.spyOn(doc, 'addEventListener')
  const cleanups: (() => void)[] = []
  Object.assign(app.workspace, {
    on: vi.fn(),
    iterateAllLeaves: (visit: (leaf: unknown) => void) =>
      visit({ view: { containerEl: doc.body } }),
  })
  try {
    const comments = registerTextComments({
      app,
      register: (fn: () => void) => cleanups.push(fn),
      registerEvent: vi.fn(),
      registerMarkdownPostProcessor: vi.fn(),
      addCommand: vi.fn(),
    } as unknown as Plugin)
    expect(listen).toHaveBeenCalledWith('pointerdown', comments.onPress, true)
  } finally {
    cleanups.forEach((fn) => fn())
  }
})

it.each([true, false])(
  'closes comment cards and drops pending mounts on window close (pending %s)',
  async (pending) => {
    const { comments, thread } = setup()
    const unmount = vi.fn()
    const mount = vi.spyOn(kit, 'mountKit').mockReturnValue({ unmount } as unknown as kit.KitMount)
    comments.listen(document)
    try {
      const shown = comments.show({ initial: { thread, revision: 'sample' } })
      if (!pending) await shown
      comments.unlisten(document)
      await shown
      expect(mount).toHaveBeenCalledTimes(pending ? 0 : 1)
      expect(unmount).toHaveBeenCalledTimes(pending ? 0 : 1)
    } finally {
      comments.destroy()
      mount.mockRestore()
    }
  }
)

it('keeps the original marker when another window receives a press during the read', async () => {
  const { comments, thread } = setup()
  const other = document.implementation.createHTMLDocument()
  const marker = document.body.createDiv()
  marker.classList.add('abele-comment-marker')
  marker.getBoundingClientRect = () => ({ top: 20, bottom: 40 }) as DOMRect
  const mount = vi
    .spyOn(kit, 'mountKit')
    .mockReturnValue({ unmount: vi.fn() } as unknown as kit.KitMount)
  try {
    comments.listen(document)
    comments.listen(other)
    marker.dispatchEvent(new Event('pointerdown'))
    const opening = comments.open([thread.id])
    vi.stubGlobal('activeDocument', other)
    other.body.dispatchEvent(new Event('pointerdown'))
    await opening
    expect(mount.mock.calls[0]?.[2]).toMatchObject({ anchor: { top: 20, bottom: 40 } })
  } finally {
    comments.destroy()
    mount.mockRestore()
    vi.unstubAllGlobals()
    marker.remove()
  }
})

it('does not open a pending modal in a different active window', async () => {
  const { comments, thread } = setup()
  const mount = vi
    .spyOn(kit, 'mountKit')
    .mockReturnValue({ unmount: vi.fn() } as unknown as kit.KitMount)
  try {
    const opening = comments.open([thread.id])
    vi.stubGlobal('activeDocument', document.implementation.createHTMLDocument())
    await opening
    expect(mount).not.toHaveBeenCalled()
  } finally {
    vi.unstubAllGlobals()
    comments.destroy()
    mount.mockRestore()
  }
})

describe('a thread whose marker stands in quoted code', () => {
  const quoted = '> ```\n> words%%c:aaaaaa%%\n> ```'
  it('is known by its file at once, and opens as linked to the note', async () => {
    const m = setup()
    await m.app.vault.modify(m.app.vault.getFileByPath('Notes/sample.md')!, quoted)
    const mount = vi.spyOn(kit, 'mountKit').mockReturnValue({ unmount() {} } as never)
    await m.comments.open(['aaaaaa'])
    expect(mount).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ orphan: false, unresolved: false }),
      expect.anything()
    )
    mount.mockRestore()
    m.comments.destroy()
  })
  it('is not taken for one that lost its marker when the same words are chosen elsewhere', async () => {
    const m = setup()
    const show = vi.spyOn(m.comments, 'show').mockResolvedValue()
    const source = `${quoted}\nwords`
    const selection = {
      note: 'Notes/sample.md',
      source,
      from: source.length - 5,
      to: source.length,
    }
    await m.comments.add(selection, async () => {})
    expect(show).toHaveBeenCalledTimes(1)
    expect(show.mock.calls[0][0]).not.toHaveProperty('initial')
    m.comments.destroy()
  })
})
