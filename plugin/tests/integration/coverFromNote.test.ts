/** "Set cover" of a note, from the command to the note's own properties. */
import { beforeEach, expect, it, vi } from 'vitest'
import { Notice } from 'obsidian'
import { chooseCover, setCoverFromFirstMedia } from '@/commands/setCover'
import { galleryCoverAddress, galleryMedia } from '@/helpers/galleryUtils'
import { noteInfo } from '@/scripting/noteInfo'
import { useVault } from '../helpers/testEnv'
import type { FakeApp } from '../helpers/fakeVault'

const PATH = 'Notes/Sample.md'
let app: FakeApp
const note = () => app.vault.getFileByPath(PATH)

beforeEach(() => {
  Notice.shown.length = 0
  app = useVault([
    { path: PATH, content: '---\nrating: 5\n---\nWords\n\n![[sample-image.png|300]]\n' },
    { path: 'Attachments/sample-image.png', content: 'picture' },
  ])
  Object.assign(app.workspace, { getActiveFile: note })
})

it('writes the first picture of the note, keeping its properties and what was just written', async () => {
  const read = app.vault.cachedRead.bind(app.vault)
  vi.spyOn(app.vault, 'cachedRead').mockImplementationOnce(async (file) => {
    const before = await read(file)
    await app.vault.modify(file, `${before}Typed meanwhile\n`)
    return before
  })
  await setCoverFromFirstMedia()
  expect(await app.vault.read(note())).toBe(
    '---\nrating: 5\ncover: Attachments/sample-image.png\n---\nWords\n\n![[sample-image.png|300]]\nTyped meanwhile\n'
  )
  expect(Notice.shown).toEqual(['Cover set'])
})

it('says why the cover was not set when the note could not be written', async () => {
  const before = await app.vault.read(note())
  vi.spyOn(app.fileManager, 'processFrontMatter').mockRejectedValue(new Error('locked'))
  await expect(setCoverFromFirstMedia()).rejects.toThrow('locked')
  expect(await app.vault.read(note())).toBe(before)
  expect(Notice.shown).toEqual(['Could not set the cover: locked'])
})

it('stores a remote cover as an exact scalar without reading or creating media', async () => {
  const url = 'https://example.test/sample.png?label=a:b#preview'
  const readBinary = vi.spyOn(app.vault, 'readBinary')
  const createBinary = vi.spyOn(app.vault, 'createBinary')
  await chooseCover(url, note())
  expect((await noteInfo(PATH)).cover).toBe(url)
  expect(readBinary).not.toHaveBeenCalled()
  expect(createBinary).not.toHaveBeenCalled()
  expect(Notice.shown).toEqual(['Cover set'])
})

it.each([
  ['https://example.test/sample#image&preview', undefined, 'https://example.test/sample#preview'],
  [
    'https://example.test/sample.mp4#poster=https%3A%2F%2Fexample.test%2Fstill.png',
    undefined,
    'https://example.test/still.png',
  ],
  ['https://example.test/sample.mp4', undefined, undefined],
  ['https://example.test/sample.png', 'broken', undefined],
  ['https://example.test/sample', 'trying-video', undefined],
] as const)('chooses the still address for %s (%s)', (path, attempt, expected) => {
  expect(galleryCoverAddress(galleryMedia(path, attempt))).toBe(expected)
})

it('rejects a non-web cover address before writing frontmatter', async () => {
  const write = vi.spyOn(app.fileManager, 'processFrontMatter')
  await expect(chooseCover('file:///sample.png', note())).rejects.toThrow()
  expect(write).not.toHaveBeenCalled()
})
