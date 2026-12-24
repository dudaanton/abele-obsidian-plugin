/** A picture, or the note it was opened from, renamed while it is drawn on. */
import { afterEach, expect, it, vi } from 'vitest'
import { Menu, Notice, type TFile } from 'obsidian'
import { ImageInkView } from '@/drawing/ImageInkView'
import { wholePicture } from '@/drawing/crop'
import { useVault } from '../helpers/testEnv'

vi.mock('@/components/obsidian/mount', () => ({ mountKit: () => ({ unmount() {} }) }))
afterEach(() => vi.restoreAllMocks())

const PICTURE = 'Pictures/sample.png'
const NOTE = 'Notes/sample.md'

async function opened() {
  const app = useVault([
    { path: PICTURE, content: 'picture' },
    { path: NOTE, content: 'Before ![[sample.png]] after' },
  ])
  const titleEl = document.createElement('div')
  const contentEl = document.createElement('div')
  const view = Object.assign(Object.create(ImageInkView.prototype) as ImageInkView, {
    app,
    titleEl,
    contentEl,
    leaf: {},
    path: PICTURE,
    chat: '',
    embed: { note: NOTE, start: 7, original: '![[sample.png]]' },
    editor: { crop: wholePicture(), width: 4, height: 4, status: null },
    register: () => {},
    registerEvent: () => {},
    picture: async () => new Blob(['drawn']),
  })
  await view.onOpen()
  const move = async (from: string, to: string) => {
    const file = app.vault.getAbstractFileByPath(from) as TFile
    await app.vault.rename(file, to)
    app.emit('vault', 'rename', file, from)
    return file
  }
  return { app, view, titleEl, move }
}

function menuItems(view: ImageInkView): number {
  const add = vi.spyOn(Menu.prototype, 'addItem')
  ;(view as unknown as { moreMenu(e: MouseEvent): void }).moreMenu(new MouseEvent('click'))
  return add.mock.calls.length
}

it('still offers to save a picture that was moved', async () => {
  const { view, titleEl, move } = await opened()
  await move(PICTURE, 'Other/renamed.png')
  expect(menuItems(view)).toBe(4)
  expect(titleEl.textContent).toBe('renamed.png')
  expect(view.getState()).toMatchObject({ path: 'Other/renamed.png' })
})

it('saves into the note under its new name', async () => {
  const { app, view, move } = await opened()
  Object.assign(app, { fileManager: { generateMarkdownLink: () => '[[sample drawn.png]]' } })
  const note = await move(NOTE, 'Notes/renamed.md')
  const picture = app.vault.getAbstractFileByPath(PICTURE) as TFile
  expect(await view.saveInNote(picture)).toBe(true)
  expect(await app.vault.read(note)).toBe('Before ![[sample drawn.png]] after')
})

it('keeps the drawing and says so when the note is gone', async () => {
  const { app, view } = await opened()
  Notice.shown.length = 0
  await app.vault.delete(app.vault.getAbstractFileByPath(NOTE)!)
  const picture = app.vault.getAbstractFileByPath(PICTURE) as TFile
  expect(await view.saveInNote(picture)).toBe(false)
  expect(app.vault.getAbstractFileByPath('Pictures/sample drawn.png')).not.toBeNull()
  expect(Notice.shown).toEqual([expect.stringContaining('Pictures/sample drawn.png')])
})

it('still replaces the chat attachment it was opened from, moved or not', async () => {
  const { view, move } = await opened()
  Object.assign(view, { replaceAttachment: PICTURE })
  await move(PICTURE, 'Other/renamed.png')
  expect(view.getState()).toMatchObject({ replaceAttachment: 'Other/renamed.png' })
  // Sent once, the attachment is the drawn copy, not the picture in the tab.
  Object.assign(view, { replaceAttachment: NOTE })
  await move(NOTE, 'Other/copy.png')
  expect(view.getState()).toMatchObject({
    path: 'Other/renamed.png',
    replaceAttachment: 'Other/copy.png',
  })
})
