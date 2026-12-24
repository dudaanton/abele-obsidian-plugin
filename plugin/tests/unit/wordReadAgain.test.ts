import { expect, it } from 'vitest'
import { placeDrafts } from '@/word/readAgain'
import type { WordPageParagraph } from '@/word/pageModel'

const page = (...texts: string[]): WordPageParagraph[] =>
  texts.map((text, i) => ({ kind: 'paragraph', number: i + 1, runs: [{ text }] }))

it.each([
  ['moved down', ['One', 'Two'], ['New', 'One', 'Two'], 1, { placed: 2 }],
  ['changed in place', ['One', 'Two'], ['Other', 'Two'], 1, { lost: true }],
  ['taken out', ['One', 'Two'], ['Two'], 1, { lost: true }],
  ['moved between changes', ['A', 'One', 'B'], ['A2', 'X', 'One', 'B2', 'C'], 2, { placed: 3 }],
  ['written already', ['One', 'Two'], ['typed', 'Two'], 1, {}],
] as const)('places words whose paragraph was %s', (_what, before, after, paragraph, wanted) => {
  const result = placeDrafts(page(...before), page(...after), [{ paragraph, text: 'typed' }])
  expect(result.placed.map((d) => d.paragraph)).toEqual('placed' in wanted ? [wanted.placed] : [])
  expect(result.lost).toEqual('lost' in wanted ? ['typed'] : [])
})

it('gives one paragraph the words of one only, however many read alike', () => {
  const drafts = [
    { paragraph: 2, text: 'typed first' },
    { paragraph: 3, text: 'typed second' },
  ]
  const result = placeDrafts(page('A', 'Same', 'Same', 'B'), page('A2', 'Same', 'B2'), drafts)
  expect(result).toEqual({
    placed: [{ paragraph: 2, text: 'typed first' }],
    lost: ['typed second'],
  })
})

it('never writes into a paragraph kept as Word wrote it', () => {
  const after = page('One').map((p) => ({ ...p, locked: true }))
  expect(placeDrafts(page('One'), after, [{ paragraph: 1, text: 'typed' }]).lost).toEqual(['typed'])
})
