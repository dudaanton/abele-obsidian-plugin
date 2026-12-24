import { beforeEach, expect, it, vi } from 'vitest'
import { Notice, type TFile } from 'obsidian'
import { bookCallbacks, type BookActions } from '@/reader/bookCallbacks'
import { BookReading } from '@/reader/BookReading'
import { emptyBookModel } from '@/reader/model'
import type { Highlight } from '@/reader/highlights'
import { useVault } from '../helpers/testEnv'

const notes = vi.hoisted(() => ({ save: vi.fn(), remove: vi.fn() }))
const chats = vi.hoisted(() => ({ release: vi.fn(async () => {}) }))
vi.mock('@/reader/marks', () => ({ BookMarks: class {} }))
vi.mock('@/reader/readAloud', () => ({ ReadAloud: class {} }))
vi.mock('@/reader/companion', async (original) => ({
  ...(await original<object>()),
  saveHighlight: notes.save,
  deleteHighlight: notes.remove,
}))
vi.mock('@/reader/bookDiscussions', () => ({
  askWhatToRemove: async () => 'delete',
  releaseDiscussion: chats.release,
  discussionPath: () => 'Sample.abchat',
}))

const highlight: Highlight = {
  cfi: 'sample-place',
  color: 'yellow',
  text: 'Sample words',
  comment: '',
  label: 'Sample chapter',
}

beforeEach(() => {
  notes.save.mockReset().mockResolvedValue(undefined)
  notes.remove.mockReset().mockResolvedValue(undefined)
  chats.release.mockReset().mockResolvedValue(undefined)
  Notice.shown.length = 0
})

function opened() {
  const app = useVault([{ path: 'Books/sample.epub', content: '' }])
  const model = emptyBookModel()
  const book = app.vault.getAbstractFileByPath('Books/sample.epub') as TFile
  const where = () => ({ key: 'sample', title: 'Sample', author: '' })
  const reading = new BookReading(
    app as never,
    book,
    {} as never,
    model,
    document.body,
    null,
    where
  )
  vi.spyOn(reading, 'loadHighlights').mockResolvedValue(undefined)
  const on = bookCallbacks({ model, reading: () => reading } as unknown as BookActions) as Record<
    string,
    (...args: unknown[]) => void
  >
  return { model, reading, on }
}

it('keeps the comment field open with its text until the highlight is saved', async () => {
  const { model, on } = opened()
  on.onEditComment(highlight)
  notes.save.mockRejectedValueOnce(new Error('Sample refusal'))
  on.onSaveComment(model.commenting, 'Typed words')
  await vi.waitFor(() => expect(Notice.shown).toHaveLength(1))
  expect(model.commenting?.comment).toBe('Typed words')
  on.onSaveComment(model.commenting, 'Typed words')
  await vi.waitFor(() => expect(model.commenting).toBeNull())
  expect(notes.save.mock.lastCall?.[3]).toMatchObject({ comment: 'Typed words' })
})

it('keeps the word forms open until the highlight is saved', async () => {
  const { model, on } = opened()
  on.onEditForms(highlight)
  notes.save.mockRejectedValueOnce(new Error('Sample refusal'))
  on.onSaveForms(model.wording, ['word', 'words'])
  await vi.waitFor(() => expect(Notice.shown).toHaveLength(1))
  expect(model.wording?.forms).toEqual(['word', 'words'])
  on.onSaveForms(model.wording, ['word'])
  await vi.waitFor(() => expect(model.wording).toBeNull())
})

it('does not close the field of another highlight opened while the first is saved', async () => {
  const { model, on } = opened()
  on.onEditComment(highlight)
  let done = () => {}
  notes.save.mockReturnValueOnce(new Promise<void>((resolve) => (done = resolve)))
  on.onSaveComment(model.commenting, 'Typed words')
  on.onEditComment({ ...highlight, cfi: 'other-place' })
  done()
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(model.commenting?.cfi).toBe('other-place')
})

it('leaves the discussion alone when its highlight could not be removed', async () => {
  const { model, reading } = opened()
  model.active = { ...highlight, discussion: 'sample-chat' }
  notes.remove.mockRejectedValueOnce(new Error('Sample refusal'))
  await reading.remove(model.active)
  expect(chats.release).not.toHaveBeenCalled()
  expect(model.active).not.toBeNull()
  expect(Notice.shown).toEqual([expect.stringMatching(/not be removed: Sample refusal/)])
  await reading.remove(model.active)
  expect(chats.release).toHaveBeenCalledWith('sample-chat', 'delete')
  expect(model.active).toBeNull()
})

it('says so when the highlight is gone and its chat could not be', async () => {
  const { model, reading } = opened()
  model.active = { ...highlight, discussion: 'sample-chat' }
  chats.release.mockRejectedValueOnce(new Error('Sample refusal'))
  await reading.remove(model.active)
  expect(model.active).toBeNull()
  expect(Notice.shown).toEqual([expect.stringMatching(/removed, but its chat/)])
})
