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
