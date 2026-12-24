import { describe, expect, it } from 'vitest'
import { movedByEdit, movedParagraphs } from '@/word/movedParagraphs'
import type { WordPageParagraph } from '@/word/pageModel'
import type { WordParagraph } from '@/word/package'
import type { WordEdit } from '@/word/edit'

const page = (...texts: string[]): WordPageParagraph[] =>
  texts.map((text, i) => ({ kind: 'paragraph', number: i + 1, runs: [{ text }] }))

it.each([
  ['added', page('a', 'b', 'c'), page('a', '', 'b', 'c'), [1, 3, 4]],
  ['split', page('a', 'bb', 'c'), page('a', 'b', 'b', 'c'), [1, null, 4]],
  ['taken out', page('a', 'b', 'c'), page('a', 'c'), [1, null, 2]],
  ['taken out among equal ones', page('a', '', '', 'b'), page('a', '', 'b'), [1, 2, 2, 3]],
  ['joined', page('a', 'b', 'c'), page('ab', 'c'), [null, null, 2]],
  ['only rewritten', page('a', 'b'), page('a', 'x'), [1, 2]],
])('follows the others when one is %s', (_, before, after, places) => {
  const moved = movedParagraphs(before, after)
  expect(before.map((p) => moved(p.number))).toEqual(places)
})

describe('told from the edit itself', () => {
  const body = (texts: string[], cell: (at: number) => Partial<WordParagraph> = () => ({})) =>
    texts.map((text, i) => ({ number: i + 1, text, ...cell(i) }) as WordParagraph)
  const places = (before: string[], after: string[], edit: WordEdit) => {
    const moved = movedByEdit(body(before), body(after), edit)
    return before.map((_, i) => moved(i + 1))
  }

  it.each<[string, string[], string[], WordEdit, (number | null)[]]>([
    ['typing', ['a', 'b'], ['a', 'x'], { operation: 'insert', paragraph: 2 }, [1, 2]],
    [
      'one added among empty ones',
      ['', '', ''],
      ['', '', '', ''],
      { operation: 'paragraph_add', paragraph: 2 },
      [1, 2, 4],
    ],
    [
      'one taken out among empty ones',
      ['', '', ''],
      ['', ''],
      { operation: 'paragraph_delete', paragraph: 2 },
      [1, null, 2],
    ],
    [
      'a split inside',
      ['ab', 'c'],
      ['a', 'b', 'c'],
      { operation: 'paragraph_split', paragraph: 1 },
      [null, 3],
    ],
    [
      'a split at the end',
      ['ab', 'c'],
      ['ab', '', 'c'],
      { operation: 'paragraph_split', paragraph: 1 },
      [1, 3],
    ],
    [
      'a split at the start',
      ['ab', 'c'],
      ['', 'ab', 'c'],
      { operation: 'paragraph_split', paragraph: 1 },
      [2, 3],
    ],
    [
      'two joined',
      ['a', 'b', 'c'],
      ['ab', 'c'],
      { operation: 'paragraph_merge', paragraph: 1 },
      [null, null, 2],
    ],
    [
      'an empty one joined on',
      ['a', '', 'c'],
      ['a', 'c'],
      { operation: 'paragraph_merge', paragraph: 1 },
      [1, null, 2],
    ],
  ])('%s', (_, before, after, edit, expected) => {
    expect(places(before, after, edit)).toEqual(expected)
  })

  // One paragraph, a table of two rows by two cells, one more paragraph; every text empty.
  const cells = (at: number) => (at > 0 && at < 5 ? { table: 1, row: at < 3 ? 1 : 2 } : {})
  it.each<[string, number, WordEdit, (number | null)[]]>([
    ['a row added', 8, { operation: 'row_add', paragraph: 2 }, [1, 2, 3, 6, 7, 8]],
    ['a row taken out', 4, { operation: 'row_delete', paragraph: 2 }, [1, null, null, 2, 3, 4]],
    [
      'cells joined across rows',
      7,
      { operation: 'cells_merge', paragraph: 2, to_row: 2 },
      [1, null, null, null, null, 7],
    ],
  ])('%s', (_, count, edit, expected) => {
    const empty = (length: number) => Array.from({ length }, () => '')
    const moved = movedByEdit(body(empty(6), cells), body(empty(count)), edit)
    expect(empty(6).map((_, i) => moved(i + 1))).toEqual(expected)
  })
})
