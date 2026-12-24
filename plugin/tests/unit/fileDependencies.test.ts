import { expect, it } from 'vitest'
import { embeddedLinks, FileDependencies } from '@/helpers/fileDependencies'

it('answers for its own files, before and after a rename, and for the links it holds', () => {
  const files = new FileDependencies()
  files.addPath('Notes/Place.md')
  files.addLink('Pictures/Sample.PNG')
  files.addLink('Other note#Heading')
  expect(files.concerns('Notes/Place.md')).toBe(true)
  expect(files.concerns('Notes/New.md', 'Notes/Place.md')).toBe(true)
  expect(files.concerns('Elsewhere/sample.png')).toBe(true)
  expect(files.concerns('Folder/Other note.md')).toBe(true)
  expect(files.concerns('Folder/Place.md')).toBe(false)
  expect(files.concerns('Notes/Unrelated.md', 'Notes/Before.md')).toBe(false)
})

it('concerns nothing while it is empty', () => {
  const files = new FileDependencies()
  files.addLink('')
  expect(files.concerns('Notes/Place.md')).toBe(false)
  expect(files.concerns('.hidden')).toBe(false)
})

it('reads the vault embeds of a text and leaves web pictures out', () => {
  expect(
    embeddedLinks(
      '![[a.png|40]] ![[Note#Part]] ![x](<b%20c.png>) ![y](https://example.com/d.png) ![z](100%.png) [[link]]'
    )
  ).toEqual(['a.png', 'Note', 'b c.png', '100%.png'])
})

it('reads an embed inside a table, with a title or with brackets in its name', () => {
  expect(
    embeddedLinks(
      [
        '| ![[a.png\\|200]] | ![[Note#Part\\|x]] |',
        '![x](b.png "Title") ![x](c.png \'Title (old)\') ![x](d.png (Title))',
        '![x](<e f.png> "Title") ![x](g(1).png) ![x]( h.png )',
      ].join('\n')
    )
  ).toEqual(['a.png', 'Note', 'b.png', 'c.png', 'd.png', 'e f.png', 'g(1).png', 'h.png'])
})
