import { expect, it } from 'vitest'
import { draftsLeft } from '@/word/draftsLeft'
import type { WordPageEdit, WordPageParagraph } from '@/word/pageModel'

const page = (...texts: string[]): WordPageParagraph[] =>
  texts.map((text, i) => ({ kind: 'paragraph', number: i + 1, runs: [{ text }] }))
const split = (paragraph: number, offset: number): WordPageEdit => ({
  operation: 'paragraph_split',
  paragraph,
  offset,
})
const insert = (paragraph: number, text: string, offset = 0): WordPageEdit => ({
  operation: 'insert',
  paragraph,
  offset,
  text,
})
const replace = (paragraph: number, old_text: string, new_text: string): WordPageEdit => ({
  operation: 'replace',
  paragraph,
  offset: 0,
  old_text,
  new_text,
})

it.each<[string, WordPageEdit[], Record<number, string>]>([
  ['a changed text', [replace(1, 'One', 'Uno')], { 1: 'Uno two' }],
  ['a line after a paragraph', [split(1, 7), insert(2, 'line')], { 1: 'One two line' }],
  ['a line inside a paragraph', [split(1, 4), insert(2, 'new ')], { 1: 'One new two' }],
  [
    'lines of a paragraph',
    [split(1, 7), insert(2, 'one'), split(2, 3), insert(3, 'two')],
    { 1: 'One two one two' },
  ],
  [
    'places asked for one before another',
    [split(1, 7), insert(2, 'end'), split(1, 3), insert(2, ' mid')],
    { 1: 'One mid two end' },
  ],
  [
    'an added paragraph',
    [{ operation: 'paragraph_add', paragraph: 1, text: '' }, insert(2, 'line')],
    { 1: 'One two line' },
  ],
  ['words whose split was made', [insert(2, 'line ')], { 2: 'line Next' }],
  [
    'words of a line and of the paragraph before it',
    [insert(2, 'line '), split(1, 7), insert(2, 'more')],
    { 1: 'One two more', 2: 'line Next' },
  ],
  ['a split nothing was typed after', [split(1, 2)], {}],
  ['a paragraph that is not there', [insert(9, 'line')], {}],
])('gives back %s', (_what, edits, wanted) => {
  const drafts = draftsLeft(page('One two', 'Next'), edits)
  expect(Object.fromEntries(drafts.map((d) => [d.paragraph, d.text]))).toEqual(wanted)
})
