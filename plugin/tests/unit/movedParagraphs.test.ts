import { expect, it } from 'vitest'
import { movedParagraphs } from '@/word/movedParagraphs'
import type { WordPageParagraph } from '@/word/pageModel'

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
