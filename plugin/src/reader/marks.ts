/**
 * Highlights drawn over the page.
 *
 * In a book the engine draws them: each is an annotation on its chapter's overlay, added again
 * whenever that chapter's page is made, and a tap on one is reported back. A PDF's pages have no
 * overlay in the engine, so there the highlights are boxes laid over the page's text layer, drawn
 * again every time the page is (a new size redraws the text), and a tap is tested against them.
 *
 * A discussion — words asked about with "Ask here" — is marked apart from a highlight: a small
 * speech bubble beside the words, over their highlight if they have one, or over an
 * underline in the theme's accent if they were only asked about.
 */
import { Overlayer } from '@/vendor/foliate-js/overlayer.js'
import type { View as FoliateView } from '@/vendor/foliate-js/view.js'
import type { Highlight, HighlightColor } from './highlights'
import { LINK_KEY, linkMark, pointInWindow, shortenPlace } from './linkMarks'
import { eink, einkShape, type EinkShape } from './eink'
import { einkBoxStyle, einkMark } from './einkMarks'
import { VocabMarks } from './vocab/vocabMarks'
import { aroundOf, ownWords, quoteKey } from './bookQuote'
import type { HighlightRepairCandidate } from './highlightRepair'
import { PdfVocabMarks } from './vocab/pdfVocabMarks'
import type { VocabRule } from './vocab/rules'
import { DiscussionSpaces } from './discussionSpace'
import { wordsIn } from './pageWords'

/** The engine's key for a search result's mark, which a tap never opens. */
const SEARCH_KEY = 'foliate-search:'

/** A mark under the same words as vocabulary ones, offered beside them. */
export interface MarkAlongside {
  kind: 'highlight' | 'link'
  open: () => void
}
/** The ink e-ink marks are drawn in: the page's own text colour, black on its white. */
const EINK_INK = 'CanvasText'

export const MARKS_CLASS = 'abele-marks'

interface Box {
  range: Range
  color: string
  cfi?: string
  /** A discussion's mark: `under` for words only asked about, `over` for a highlight. */
  discussion?: 'under' | 'over'
  /** Words a note links to: a dotted underline, tested apart from highlights. */
  link?: string
  /** In e-ink mode, the shape of the highlight's lines, drawn in place of its fill. */
  shape?: EinkShape
}

const SVG = 'http://www.w3.org/2000/svg'
/** A speech bubble, 10 wide and 9 high, drawn from its top left corner. */
const BUBBLE =
  'M1.5 0h7A1.5 1.5 0 0 1 10 1.5v4A1.5 1.5 0 0 1 8.5 7H4L1.5 9V7A1.5 1.5 0 0 1 0 5.5v-4A1.5 1.5 0 0 1 1.5 0z'

/** Use the margin of the anchor's column, never the gap above its last word. That gap can
 * contain the preceding line's glyphs. Fragment rectangles keep paginated columns separate. */
function discussionPosition(range: Range, last: DOMRect): { left: number; top: number } {
  const end = range.endContainer
  const element = end.nodeType === 1 ? (end as Element) : end.parentElement
  const block = element?.closest('p, li, blockquote, h1, h2, h3, h4, h5, h6, div') ?? element
  const column = Array.from(block?.getClientRects() ?? []).find(
    (r) =>
      r.left <= last.left &&
      r.right >= last.right - 1 &&
      r.top <= last.top &&
      r.bottom >= last.bottom - 1
  )
  // Fixed-page text layers span the whole page, including its margins. Use the actual line's
  // text extent so the bubble stays inside that page, and exclude other paginated columns.
  const text = range.cloneRange()
  if (block) text.selectNodeContents(block)
  const line = Array.from(text.getClientRects()).filter(
    (r) =>
      r.width > 0 &&
      r.bottom > last.top &&
      r.top < last.bottom &&
      (!column || (r.left >= column.left - 1 && r.right <= column.right + 1))
  )
  const right = line.length ? Math.max(...line.map((r) => r.right)) : (column?.right ?? last.right)
  return { left: Math.max(right, last.right) + 2, top: last.top }
}

/**
 * The engine's drawing of a discussion: its words underlined or highlighted, with the bubble
 * in reserved inline space. The marked words remain a tap target that opens the chat.
 */
export function discussionMark(plain: boolean, shape: EinkShape | undefined, range: Range) {
  return (rects: DOMRect[], options: { color?: string } = {}): SVGGElement => {
    const color = options.color ?? 'currentColor'
    const words = plain
      ? (Overlayer.underline(rects, { color, width: 2 }) as SVGGElement)
      : shape
        ? einkMark(shape)(rects, { color })
        : (Overlayer.highlight(rects, { color }) as SVGGElement)
    const g = document.createElementNS(SVG, 'g')
    g.append(words)
    // Selection gestures may include trailing whitespace, stretched by justification. Its
    // rectangle is not the anchor's final glyph and is not where the inline space was reserved.
    const word = wordsIn(range).at(-1)
    const glyphs = Array.from(word?.getClientRects() ?? []).filter((r) => r.width > 0)
    const last = glyphs[glyphs.length - 1] ?? rects[rects.length - 1]
    if (last) {
      const bubble = document.createElementNS(SVG, 'path')
      bubble.setAttribute('d', BUBBLE)
      bubble.setAttribute('fill', color)
      // Half as large again as drawn: a speech bubble a phone's reader can make out.
      bubble.setAttribute('transform', `translate(${last.right + 2} ${last.top}) scale(1.4)`)
      bubble.setAttribute('class', 'abele-discussion-bubble')
      g.append(bubble)
    }
    return g
  }
}

const XHTML = 'http://www.w3.org/1999/xhtml'

/**
 * Boxes over ranges of a page, in a layer of their own after its body — so the body's place,
 * which every CFI in the page goes through, is kept. Styled on the elements themselves: a page
 * of a book carries none of the reader's styles. A page drawn scaled down by the screen's pixel
 * ratio (a PDF's) has its boxes scaled with it.
 */
export function drawBoxes(doc: Document, layerClass: string, items: Box[], opacity = 0.35): void {
  const root = doc.documentElement
  root.querySelector(`:scope > .${layerClass}`)?.remove()
  if (!items.length) return
  const layer = doc.createElementNS(XHTML, 'div')
  layer.className = layerClass
  layer.setAttribute('aria-hidden', 'true')
  for (const [k, v] of Object.entries({
    position: 'absolute',
    left: '0',
    top: '0',
    width: '0',
    height: '0',
    'pointer-events': 'none',
  }))
    layer.style.setProperty(k, v)
  root.appendChild(layer)
  const base = root.getBoundingClientRect()
  const scale = base.width ? root.offsetWidth / base.width : 1
  for (const item of items) {
    const rects = Array.from(item.range.getClientRects())
    const under = item.discussion === 'under'
    for (const rect of rects) {
      const box = doc.createElementNS(XHTML, 'div')
      box.className = `${layerClass}__box`
      if (item.cfi) box.dataset.cfi = item.cfi
      if (item.link) box.dataset.link = item.link
      for (const [k, v] of Object.entries({
        position: 'absolute',
        left: `${(rect.left - base.left) * scale}px`,
        top: `${(rect.top - base.top) * scale}px`,
        width: `${rect.width * scale}px`,
        height: `${rect.height * scale}px`,
        // Words only asked about are underlined, not filled: they are not a highlight. Words a
        // note links to are dotted.
        ...(item.link
          ? { 'border-bottom': `2px dotted ${item.color}`, 'box-sizing': 'border-box' }
          : under
            ? { 'border-bottom': `2px solid ${item.color}`, 'box-sizing': 'border-box' }
            : item.shape
              ? einkBoxStyle(item.shape, item.color)
              : {
                  'background-color': item.color,
                  opacity: String(opacity),
                  'mix-blend-mode': 'multiply',
                }),
        'border-radius': '2px',
      }))
        box.style.setProperty(k, v)
      layer.appendChild(box)
    }
    const last = rects[rects.length - 1]
    if (item.discussion && last) {
      const position = discussionPosition(item.range, last)
      const bubble = doc.createElementNS(SVG, 'svg')
      bubble.setAttribute('class', `${layerClass}__bubble`)
      bubble.setAttribute('viewBox', '0 0 10 9')
      const path = doc.createElementNS(SVG, 'path')
      path.setAttribute('d', BUBBLE)
      path.setAttribute('fill', item.color)
      bubble.append(path)
      for (const [k, v] of Object.entries({
        position: 'absolute',
        left: `${(position.left - base.left) * scale}px`,
        top: `${(position.top - base.top) * scale}px`,
        width: `${14 * scale}px`,
        height: `${12.6 * scale}px`,
      }))
        bubble.style.setProperty(k, v)
      layer.appendChild(bubble)
    }
  }
}

interface Resolved {
  index: number
  anchor?: (doc: Document) => Range | Element | null
}

/** The colour of a highlight, as a literal a page frame and an SVG can use. */
export function markColor(el: HTMLElement, color: HighlightColor): string {
  const value = getComputedStyle(el).getPropertyValue(`--color-${color}`).trim()
  return value || color
}

export class BookMarks {
  private readonly discussionSpaces = new DiscussionSpaces()

  private redrawOverlays(): void {
    for (const content of this.engine.renderer.getContents())
      (content.overlayer as { redraw?: () => void } | undefined)?.redraw?.()
  }
  private list: Highlight[] = []
  private drawn = new Set<string>()
  private candidates = new Map<string, HighlightRepairCandidate>()
  private generation = new Map<string, number>()
  onRepairsChanged: () => void = () => {}

  repairs(): HighlightRepairCandidate[] {
    return [...this.candidates.values()].map((r) => ({ ...r }))
  }

  private publish(cfi: string, candidate?: HighlightRepairCandidate): void {
    const before = this.candidates.get(cfi)
    if (candidate) this.candidates.set(cfi, candidate)
    else this.candidates.delete(cfi)
    if (JSON.stringify(before) !== JSON.stringify(candidate)) this.onRepairsChanged()
  }
  /** The page documents of a PDF on screen, by their index. */
  private pdfDocs = new Map<number, Document>()
  /** The places notes link to (`linkedNotes.ts`), and the ones drawn in a book's chapters. */
  private links: string[] = []
  private linksDrawn = new Set<string>()
  /** Words a note links to tapped, with where on the screen, for a menu of the notes. */
  onLink: (cfi: string, at: { x: number; y: number }) => void = () => {}
  /** The notes linking to a place, by path: a vocabulary rule of one of them is the same mark. */
  linkedAt: (cfi: string) => string[] = () => []
  /** Words vocabulary rules underline, tapped: their rules, and a mark under them too, if any. */
  onWords: (
    rules: VocabRule[],
    at: { x: number; y: number },
    alongside: MarkAlongside | null
  ) => void = () => {}
  /** The vocabulary renderer appropriate to the book's actual format. */
  readonly vocab: VocabMarks | PdfVocabMarks | null = null

  constructor(
    private readonly engine: FoliateView,
    private readonly themeEl: HTMLElement,
    private readonly pdf: boolean,
    private readonly onTap: (h: Highlight) => void,
    actualPdf = false
  ) {
    if (actualPdf) {
      this.vocab = new PdfVocabMarks(
        () => (engine.renderer as { getContents(): { doc?: Document }[] }).getContents(),
        () => (eink().on ? EINK_INK : this.accent()),
        (cfi, index, doc) => (this.indexOf(cfi) === index ? this.placeIn(doc, cfi) : null),
        (cfi) => this.indexOf(cfi)
      )
    }
    if (pdf) return
    this.vocab = new VocabMarks(
      engine,
      () => (eink().on ? EINK_INK : this.accent()),
      (cfi, index, doc) => (this.indexOf(cfi) === index ? this.placeIn(doc, cfi) : null)
    )
    engine.addEventListener('draw-annotation', (e) => {
      const { draw, annotation } = (e as CustomEvent).detail as {
        draw: (fn: unknown, opts: unknown) => void
        annotation: { value: string }
      }
      if (annotation.value.startsWith(LINK_KEY)) {
        const { range } = (e as CustomEvent).detail as { range?: Range }
        if (range && 'setStart' in range) shortenPlace(range)
        draw(linkMark, { color: eink().on ? EINK_INK : this.accent() })
        return
      }
      const h = this.list.find((x) => x.cfi === annotation.value)
      if (!h) return
      // On e-ink, lines in the ink whose shape says the colour, over words left black.
      const shape = eink().on ? einkShape(h.color) : undefined
      if (h.discussion) {
        const { range } = (e as CustomEvent).detail as { range: Range }
        if (this.discussionSpaces.reserve(h.cfi, range, () => this.onTap(h))) this.redrawOverlays()
        draw(discussionMark(!!h.plain, shape, range), {
          color: shape ? EINK_INK : h.plain ? this.accent() : markColor(this.themeEl, h.color),
        })
      } else {
        const { range } = (e as CustomEvent).detail as { range: Range }
        if (this.discussionSpaces.remove(h.cfi, range)) this.redrawOverlays()
        if (shape) draw(einkMark(shape), { color: EINK_INK })
        else draw(Overlayer.highlight, { color: markColor(this.themeEl, h.color) })
      }
    })
    // A chapter's page is made anew on every visit: its highlights go back on.
    engine.addEventListener('create-overlay', (e) => {
      const index = (e as CustomEvent<{ index: number }>).detail.index
      for (const cfi of this.links) if (this.indexOf(cfi) === index) void this.addLink(cfi)
      for (const h of this.list) if (this.indexOf(h.cfi) === index) void this.addEpub(h)
    })
    engine.addEventListener('show-annotation', (e) => {
      const { value, range } = (e as CustomEvent<{ value: string; range?: Range }>).detail
      this.shown(value, range)
    })
  }

  /** A mark of the engine's tapped: a highlight's bar, or the notes linking to the words. */
  private shown(value: string, range?: Range): void {
    if (value.startsWith(LINK_KEY)) {
      const rect = range?.getBoundingClientRect?.()
      const doc = range?.startContainer.ownerDocument
      const at = doc && rect ? pointInWindow(doc, rect.left, rect.bottom) : { x: 0, y: 0 }
      this.onLink(value.slice(LINK_KEY.length), at)
      return
    }
    const h = this.list.find((x) => x.cfi === value)
    if (h) this.onTap(h)
  }

  private resolve(cfi: string): Resolved | null {
    try {
      return this.engine.resolveNavigation(cfi) ?? null
    } catch {
      return null
    }
  }

  /** The theme's accent as a literal: the colour of words only asked about. */
  private accent(): string {
    return (
      getComputedStyle(this.themeEl).getPropertyValue('--interactive-accent').trim() || 'purple'
    )
  }

  private indexOf(cfi: string): number {
    return this.resolve(cfi)?.index ?? -1
  }

  private async addEpub(h: Highlight): Promise<void> {
    try {
      const generation = this.generation.get(h.cfi)
      let at = h.cfi
      let candidate: HighlightRepairCandidate | undefined
      let evaluated = false
      try {
        const result = this.drawnAt(h)
        at = result.cfi
        candidate = result.candidate
        evaluated = result.evaluated
      } catch (e) {
        // Its words could not be looked for: drawn at its place, as before they were.
        console.debug(
          '[Abele] a highlight is drawn at its place, its words not looked for',
          h.cfi,
          e
        )
      }
      await this.engine.addAnnotation(at === h.cfi ? { value: h.cfi } : { value: h.cfi, cfi: at })
      if (generation !== this.generation.get(h.cfi) ||
          !this.list.some((x) => x.cfi === h.cfi && x.text === h.text)) return
      this.drawn.add(h.cfi)
      if (evaluated) this.publish(h.cfi, candidate)
    } catch (e) {
      console.debug('[Abele] a highlight could not be drawn', h.cfi, e)
    }
  }

  private removeEpub(cfi: string, keepRepair = false): void {
    // Remove the ink before releasing its layout space; engine deletion also runs asynchronously.
    for (const content of this.engine.renderer.getContents())
      (content.overlayer as { remove?: (key: string) => void } | undefined)?.remove?.(cfi)
    if (this.discussionSpaces.remove(cfi)) this.redrawOverlays()
    this.drawn.delete(cfi)
    this.generation.set(cfi, (this.generation.get(cfi) ?? 0) + 1)
    if (!keepRepair) this.publish(cfi)
    void this.engine.deleteAnnotation({ value: cfi })
      ?.catch?.(() => {})
  }

  private async addLink(cfi: string): Promise<void> {
    try {
      await this.engine.addAnnotation({ value: LINK_KEY + cfi, cfi })
      this.linksDrawn.add(cfi)
    } catch (e) {
      console.debug('[Abele] a linked place could not be marked', cfi, e)
    }
  }

  /**
   * The places notes link to, as they are now. In a book only the chapters showing are marked:
   * the rest are when their page is made (`create-overlay`).
   */
  setLinks(places: string[]): void {
    const before = new Set(this.links)
    this.links = [...places]
    if (this.pdf) {
      for (const [index, doc] of this.pdfDocs) this.drawPdf(doc, index)
      return
    }
    const now = new Set(places)
    for (const cfi of before)
      if (!now.has(cfi)) {
        this.linksDrawn.delete(cfi)
        void (
          this.engine as unknown as {
            deleteAnnotation(a: { value: string; cfi: string }): Promise<unknown>
          }
        )
          .deleteAnnotation({ value: LINK_KEY + cfi, cfi })
          ?.catch?.(() => {})
      }
    const showing = new Set(
      this.engine.renderer.getContents().map((c) => c.index)
    )
    for (const cfi of places)
      if (!before.has(cfi) && showing.has(this.indexOf(cfi))) void this.addLink(cfi)
  }

  /** The highlights to show, as the book's note has them now. */
  set(list: Highlight[]): void {
    const before = new Map(this.list.map((h) => [h.cfi, h]))
    this.list = list.map((h) => ({ ...h }))
    for (const [cfi, candidate] of this.candidates)
      if (!this.list.some((h) => h.cfi === cfi && h.text === candidate.text)) this.publish(cfi)
    if (this.pdf) {
      for (const [index, doc] of this.pdfDocs) this.drawPdf(doc, index)
      return
    }
    const now = new Set(this.list.map((h) => h.cfi))
    for (const cfi of before.keys()) if (!now.has(cfi)) this.removeEpub(cfi)
    for (const h of this.list) {
      const old = before.get(h.cfi)
      const changed =
        !old || old.color !== h.color || old.discussion !== h.discussion || old.plain !== h.plain || old.text !== h.text
      if (changed || !this.drawn.has(h.cfi)) {
        this.generation.set(h.cfi, (this.generation.get(h.cfi) ?? 0) + 1)
        void this.addEpub(h)
      }
    }
  }

  /** A highlight tapped on a page the reader marks itself: what the engine's tap does. */
  open(h: Highlight): void {
    this.onTap(h)
  }

  /** Colours changed with the theme: draw everything again. */
  redraw(): void {
    const list = this.list
    this.list = []
    for (const cfi of [...this.drawn]) this.removeEpub(cfi, true)
    this.set(list)
    const links = this.links
    this.setLinks([])
    this.setLinks(links)
    this.vocab?.redraw()
  }

  /** A PDF frame left the renderer: no document, ranges or geometry are retained. */
  unloadPdf(doc: Document): void {
    for (const [index, current] of this.pdfDocs)
      if (current === doc) this.pdfDocs.delete(index)
    if (this.vocab instanceof PdfVocabMarks) this.vocab.pageUnloaded(doc)
  }

  pageDrawn(doc: Document, index: number): void {
    // A render can finish after its frame left; do not evict a newer frame at this index.
    if (!(this.engine.renderer as { getContents(): { doc?: Document }[] })
      .getContents().some((content) => content.doc === doc)) return
    this.drawPdf(doc, index)
    if (this.vocab instanceof PdfVocabMarks) this.vocab.pageDrawn(doc, index)
  }

  destroy(): void {
    this.discussionSpaces.destroy()
    this.vocab?.stop()
    this.pdfDocs.clear()
  }

  /** A page of fixed size was drawn: its highlights go over it, over its fresh text layer. */
  drawPdf(doc: Document, index: number): void {
    const previous = this.pdfDocs.get(index)
    if (previous && previous !== doc) this.unloadPdf(previous)
    this.pdfDocs.set(index, doc)
    for (const [i, d] of this.pdfDocs) if (!d.defaultView) this.unloadPdf(d)
    const mine = this.list.filter((h) => this.indexOf(h.cfi) === index)
    const items: Box[] = []
    const on = eink().on
    for (const h of mine) {
      const range = this.placeIn(doc, h.cfi)
      if (!range) continue
      items.push({
        range,
        color: on
          ? EINK_INK
          : h.discussion && h.plain
            ? this.accent()
            : markColor(this.themeEl, h.color),
        cfi: h.cfi,
        ...(h.discussion ? { discussion: h.plain ? ('under' as const) : ('over' as const) } : {}),
        ...(on ? { shape: einkShape(h.color) } : {}),
      })
    }
    for (const cfi of this.links) {
      if (this.indexOf(cfi) !== index) continue
      const range = this.rangeIn(doc, cfi)
      if (range)
        items.push({ range: shortenPlace(range), color: on ? EINK_INK : this.accent(), link: cfi })
    }
    drawBoxes(doc, MARKS_CLASS, items)
  }

  /**
   * Where a highlight is drawn, as a CFI: its own place, or the place of its words when its place
   * leads to other words in its page (`ownWords`). Its page has to be open to tell.
   */
  private drawnAt(h: Highlight): { cfi: string; candidate?: HighlightRepairCandidate; evaluated: boolean } {
    const index = this.indexOf(h.cfi)
    if (index < 0) return { cfi: h.cfi, evaluated: false }
    const renderer = (
      this.engine as unknown as {
        renderer?: { getContents?(): { index: number; doc?: Document }[] }
      }
    ).renderer
    const doc = renderer?.getContents?.().find((c) => c.index === index)?.doc
    if (!doc) return { cfi: h.cfi, evaluated: false }
    const place = this.rangeIn(doc, h.cfi)
    const words = ownWords(doc, place, h.text)
    if (!words || words === place) return { cfi: h.cfi, evaluated: true }
    try {
      const cfi = this.engine.getCFI(index, words)
      console.debug('[Abele] a highlight is drawn on its words, away from its place', h.cfi, cfi)
      const back = cfi !== h.cfi ? this.rangeIn(doc, cfi) : null
      const candidate = back && quoteKey(back.toString()) === quoteKey(h.text)
        ? { cfi: h.cfi, suggested: cfi, text: h.text, label: h.label,
            context: aroundOf(words), anchored: !!place } : undefined
      return { cfi, candidate, evaluated: true }
    } catch {
      return { cfi: h.cfi, evaluated: true }
    }
  }

  /** A place in a page as a range: over a highlight's own words when it is one (`drawnAt`). */
  private placeIn(doc: Document, cfi: string): Range | null {
    const place = this.rangeIn(doc, cfi)
    const h = this.list.find((x) => x.cfi === cfi)
    if (!h) return place
    try {
      return ownWords(doc, place, h.text)
    } catch {
      return place
    }
  }

  private rangeIn(doc: Document, cfi: string): Range | null {
    let anchor: ReturnType<NonNullable<Resolved['anchor']>> | undefined
    try {
      anchor = this.resolve(cfi)?.anchor?.(doc)
    } catch {
      // Past the end of the text that stands there now: no place, and its words are looked for.
    }
    if (!anchor) return null
    if (anchor instanceof doc.defaultView.Range) return anchor
    const range = doc.createRange()
    range.selectNodeContents(anchor)
    return range
  }

  /** The highlight under a point of a PDF page, in the page's own coordinates. */
  hitPdf(doc: Document, x: number, y: number): Highlight | null {
    for (const box of Array.from(
      doc.querySelectorAll<HTMLElement>(`.${MARKS_CLASS}__box[data-cfi]`)
    )) {
      const r = box.getBoundingClientRect()
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom)
        return this.list.find((h) => h.cfi === box.dataset.cfi) ?? null
    }
    return null
  }

  /** One fixed-page tap: preserve ordinary marks while offering independent vocabulary rules. */
  hitFixed(doc: Document, x: number, y: number): boolean {
    const highlight = this.hitPdf(doc, x, y)
    const link = highlight ? null : this.linkAt(doc, x, y)
    const words = this.vocab instanceof PdfVocabMarks ? this.vocab.at(doc, x, y) : null
    if (!words) {
      if (highlight) this.open(highlight)
      else if (link) this.onLink(link.cfi, link.at)
      return !!(highlight || link)
    }
    const linked = link ? this.linkedAt(link.cfi) : []
    const rules = words.rules.filter((rule) =>
      rule.target.kind === 'highlight'
        ? rule.target.cfi !== highlight?.cfi
        : !linked.includes(rule.target.path)
    )
    if (!rules.length) {
      if (highlight) this.open(highlight)
      else if (link) this.onLink(link.cfi, link.at)
      return !!(highlight || link)
    }
    this.onWords(rules, pointInWindow(doc, words.rect.left, words.rect.bottom),
      highlight ? { kind: 'highlight', open: () => this.open(highlight) }
        : link ? { kind: 'link', open: () => this.onLink(link.cfi, link.at) } : null)
    return true
  }

  private linkAt(doc: Document, x: number, y: number): { cfi: string; at: { x: number; y: number } } | null {
    for (const box of Array.from(doc.querySelectorAll<HTMLElement>(`.${MARKS_CLASS}__box[data-link]`))) {
      const r = box.getBoundingClientRect()
      if (x >= r.left && x <= r.right && y >= r.top - 4 && y <= r.bottom + 4)
        return { cfi: box.dataset.link ?? '', at: pointInWindow(doc, r.left, r.bottom) }
    }
    return null
  }

  /** Words a note links to under a point of a fixed page, opened as a tap on them in a book is. */
  openLinkAt(doc: Document, x: number, y: number): boolean {
    const link = this.linkAt(doc, x, y)
    if (link) this.onLink(link.cfi, link.at)
    return !!link
  }

  /**
   * Whether a tap on a book's page landed on a mark, which then answers it instead. A highlight or
   * a linked note's mark is answered by the engine, which hears the tap next. Words vocabulary
   * rules underline are answered here, the engine not told: their rules, with the highlight or
   * linked notes under the same words offered beside them.
   */
  hitEpub(e: MouseEvent, doc?: Document): boolean {
    const contents = (
      this.engine.renderer as unknown as {
        getContents(): {
          overlayer?: { hitTest(p: { x: number; y: number }): [string?, Range?] }
        }[]
      }
    ).getContents()
    let value: string | undefined
    let range: Range | undefined
    for (const c of contents) {
      const hit = c.overlayer?.hitTest({ x: e.clientX, y: e.clientY })
      if (hit?.[0]) {
        ;[value, range] = hit
        break
      }
    }
    const words = doc ? this.vocab?.at(doc, e.clientX, e.clientY) : null
    if (!words || !doc) return !!value
    let rules = words.rules
    const mark = value && !value.startsWith(SEARCH_KEY) ? value : undefined
    if (mark) {
      // The same words marked twice for one thing: a highlight holding the rule, a card that
      // links to them and names their forms. Only the rest are offered beside it.
      const linked = mark.startsWith(LINK_KEY) ? this.linkedAt(mark.slice(LINK_KEY.length)) : []
      rules = rules.filter((r) =>
        r.target.kind === 'highlight' ? r.target.cfi !== mark : !linked.includes(r.target.path)
      )
      if (!rules.length) return true
    }
    e.stopImmediatePropagation()
    const at = pointInWindow(doc, words.rect.left, words.rect.bottom)
    const alongside: MarkAlongside | null = mark
      ? {
          kind: mark.startsWith(LINK_KEY) ? 'link' : 'highlight',
          open: () => this.shown(mark, range),
        }
      : null
    this.onWords(rules, at, alongside)
    return true
  }
}
