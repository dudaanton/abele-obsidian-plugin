import { movedParagraphs } from './movedParagraphs'
import { paragraphText, type WordDraft, type WordPageParagraph } from './pageModel'

/**
 * Where words typed over one version of a document go in the version that took its place: into
 * their own paragraph, when it still reads as it did. `lost` are the words with no such paragraph,
 * never put into another one; words the new version already has are in neither list.
 */
export function placeDrafts(
  before: readonly WordPageParagraph[],
  after: readonly WordPageParagraph[],
  drafts: readonly WordDraft[]
): { placed: WordDraft[]; lost: string[] } {
  const moved = movedParagraphs(before, after)
  const placed: WordDraft[] = []
  const lost: string[] = []
  for (const { paragraph, text } of drafts) {
    const was = before.find((p) => p.number === paragraph)
    const old = was ? paragraphText(was) : ''
    const reads = (p: WordPageParagraph) => paragraphText(p) === old
    const to = moved(paragraph)
    const there = after.find((p) => p.number === to)
    if (there && paragraphText(there) === text) continue
    // Changed in several places, the document may still hold the paragraph elsewhere: once.
    const same = after.filter(reads)
    const alone = !!old.trim() && same.length === 1 && before.filter(reads).length === 1
    const place = there && reads(there) ? there : alone ? same[0] : undefined
    const taken = placed.some((one) => one.paragraph === place?.number)
    if (place && !place.locked && !taken) placed.push({ paragraph: place.number, text })
    else lost.push(text)
  }
  return { placed, lost }
}
