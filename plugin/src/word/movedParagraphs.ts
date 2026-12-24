import type { WordEdit } from './edit'
import type { WordParagraph } from './package'
import { paragraphText, type WordPageParagraph } from './pageModel'

/**
 * Where each paragraph went when the document was read anew: paragraphs are known by their number,
 * and one added, split or taken out moves every number after it. Told from the text around the
 * change; null for a paragraph that is no longer there to be found.
 */
export function movedParagraphs(
  before: readonly WordPageParagraph[],
  after: readonly WordPageParagraph[]
): (number: number) => number | null {
  const old = before.map(paragraphText)
  const now = after.map(paragraphText)
  const shorter = Math.min(old.length, now.length)
  let head = 0
  while (head < shorter && old[head] === now[head]) head++
  let tail = 0
  while (tail < shorter - head && old[old.length - 1 - tail] === now[now.length - 1 - tail]) tail++
  const shift = now.length - old.length
  return (number) => {
    const at = before.findIndex((p) => p.number === number)
    if (at < 0) return null
    if (at < head || shift === 0) return after[at].number
    if (at >= old.length - tail || old[at] === now[at + shift]) return after[at + shift].number
    return old[at] === now[at] ? after[at].number : null
  }
}

/**
 * The same for an edit made here. What it does to the numbers is known, so paragraphs that read
 * alike, empty ones above all, are not taken for one another. A paragraph the edit took apart,
 * joined or removed has no place any more, unless its whole text stands in one of the new ones.
 */
export function movedByEdit(
  before: readonly WordParagraph[],
  after: readonly WordParagraph[],
  edit: WordEdit
): (number: number) => number | null {
  const shift = after.length - before.length
  if (shift === 0) return (number) => number
  const at = edit.paragraph
  const text = (number: number) => before[number - 1]?.text
  /** Numbers from `first` to `last` are placed one by one, those after them are shifted. */
  const around =
    (first: number, last: number, place: (number: number) => number | null = () => null) =>
    (number: number) =>
      number < first ? number : number > last ? number + shift : place(number)

  if (edit.operation === 'paragraph_add') return around(at + 1, at)
  if (edit.operation === 'paragraph_delete') return around(at, at)
  if (edit.operation === 'paragraph_split')
    return around(
      at,
      at,
      () => [at, at + 1].find((number) => after[number - 1].text === text(at)) ?? null
    )
  if (edit.operation === 'paragraph_merge')
    return around(at, at + 1, (number) => {
      if (text(at + 1) === '') return number === at ? at : null
      return text(at) === '' && number === at + 1 ? at : null
    })

  const table = edit.table ?? before[at - 1]?.table
  const row = edit.row ?? before[at - 1]?.row
  const touched = before
    .filter(
      (p) => p.table === table && (!edit.operation.startsWith('row_') || (p.row ?? 0) === row)
    )
    .map((p) => p.number)
  if (!touched.length) return () => null
  const last = Math.max(...touched)
  if (edit.operation === 'row_add') return around(last + 1, last)
  return around(Math.min(...touched), last)
}
