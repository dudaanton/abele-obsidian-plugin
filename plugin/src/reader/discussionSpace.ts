import { fromRange, parse, toRange } from '@/vendor/foliate-js/epubcfi.js'
import { wordsIn } from './pageWords'

/** Fourteen pixels of ink, with two pixels of clearance on either side. */
export const DISCUSSION_SPACE = 18
const XHTML = 'http://www.w3.org/1999/xhtml'

/** Layout-only nodes: the CFI adapter skips the wrapper and rejects the empty spacer. */
export class DiscussionSpaces {
  private slots = new Map<string, Map<Document, { word: HTMLElement; space: HTMLElement }>>()

  reserve(key: string, range: Range, press: () => void): boolean {
    const doc = range.startContainer.ownerDocument
    if (!doc) return false
    // A paginated reader replaces chapter frames. Do not retain their documents until close.
    for (const [id, documents] of this.slots) {
      for (const [old, slot] of documents)
        if (
          old !== doc &&
          (!old.defaultView || old.defaultView.frameElement?.isConnected === false)
        ) {
          slot.space.remove()
          slot.word.replaceWith(...Array.from(slot.word.childNodes))
          documents.delete(old)
        }
      if (!documents.size) this.slots.delete(id)
    }
    const existing = this.slots.get(key)?.get(doc)
    if (existing?.space.isConnected) {
      this.listen(existing.space, press)
      return false
    }
    const wordRange = wordsIn(range).at(-1)
    if (!wordRange) return false
    // Include the complete last word even when the passage starts partway through it.
    const text = wordRange.startContainer as Text
    const end = wordRange.endOffset
    const lastWord = text.data.slice(0, end).match(/\S+$/)
    if (lastWord) wordRange.setStart(text, end - lastWord[0].length)
    const cfi = fromRange(range)
    const word = doc.createElementNS(XHTML, 'span')
    word.setAttribute('data-abele-reader-word', '')
    Object.assign(word.style, {
      display: 'inline',
      whiteSpace: 'nowrap',
      hyphens: 'none',
      overflowWrap: 'normal',
      wordBreak: 'normal',
    })
    wordRange.surroundContents(word)
    const space = doc.createElementNS(XHTML, 'span')
    space.setAttribute('data-abele-reader-space', '')
    space.setAttribute('aria-hidden', 'true')
    Object.assign(space.style, {
      display: 'inline-block',
      width: `${DISCUSSION_SPACE}px`,
      height: '1em',
      verticalAlign: 'text-top',
      lineHeight: '0',
      userSelect: 'none',
      cursor: 'pointer',
    })
    word.append(space)
    this.listen(space, press)
    let documents = this.slots.get(key)
    if (!documents) this.slots.set(key, (documents = new Map()))
    documents.set(doc, { word, space })
    // Moving the word changes live Range boundaries. Restore the logical passage immediately.
    const restored = toRange(doc, parse(cfi))
    range.setStart(restored.startContainer, restored.startOffset)
    range.setEnd(restored.endContainer, restored.endOffset)
    return true
  }

  private listen(space: HTMLElement, press: () => void): void {
    space.onclick = (event) => {
      event.preventDefault()
      event.stopPropagation()
      press()
    }
  }

  remove(key: string, range?: Range): boolean {
    if (!this.slots.has(key)) return false
    const cfi = range && fromRange(range)
    const doc = range?.startContainer.ownerDocument
    for (const { word, space } of this.slots.get(key)?.values() ?? []) {
      space.remove()
      word.replaceWith(...Array.from(word.childNodes))
    }
    this.slots.delete(key)
    if (range && cfi && doc) {
      const restored = toRange(doc, parse(cfi))
      range.setStart(restored.startContainer, restored.startOffset)
      range.setEnd(restored.endContainer, restored.endOffset)
    }
    return true
  }

  destroy(): void {
    for (const key of this.slots.keys()) this.remove(key)
  }
}
