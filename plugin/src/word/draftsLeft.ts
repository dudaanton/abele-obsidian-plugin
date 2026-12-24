import type { WordPageEdit, WordDraft, WordPageParagraph } from './pageModel'
import { paragraphText } from './pageModel'

/**
 * What the paragraphs of a page are to read when these edits, each counting on the one before it,
 * were not made: words typed for a paragraph that did not come stand in the one it was asked for
 * in. A split nothing was typed after leaves no draft.
 */
export function draftsLeft(
  paragraphs: readonly WordPageParagraph[],
  edits: readonly WordPageEdit[]
): WordDraft[] {
  const lines = paragraphs.map((p) => ({
    number: p.number,
    of: p.number,
    text: paragraphText(p),
    typed: false,
  }))
  for (const edit of edits) {
    const at = lines.findIndex((line) => line.number === edit.paragraph)
    if (at < 0) continue
    const line = lines[at]
    const offset = edit.offset ?? line.text.length
    if (edit.operation === 'insert' || edit.operation === 'replace') {
      const end = offset + (edit.operation === 'replace' ? (edit.old_text ?? '').length : 0)
      const words = edit.operation === 'replace' ? edit.new_text : edit.text
      line.text = line.text.slice(0, offset) + (words ?? '') + line.text.slice(end)
      line.typed = true
      continue
    }
    const split = edit.operation === 'paragraph_split' ? offset : line.text.length
    const next = { ...line, number: line.number + 1, text: line.text.slice(split), typed: false }
    line.text = line.text.slice(0, split)
    for (const later of lines.slice(at + 1)) later.number++
    lines.splice(at + 1, 0, next)
  }
  return paragraphs.flatMap((p) => {
    const parts = lines.filter((line) => line.of === p.number)
    if (!parts.some((part) => part.typed)) return []
    const text = parts.reduce((all, { text, typed }, i) => {
      const apart = i > 0 && typed && /\S$/.test(all) && /^\S/.test(text)
      return all + (apart ? ' ' : '') + text
    }, '')
    return text === paragraphText(p) ? [] : [{ paragraph: p.number, text }]
  })
}
