import { viewWindow } from '@/helpers/viewDocument'
import { EditorView, ViewPlugin, ViewUpdate, Decoration, DecorationSet } from '@codemirror/view'
import { EditorState, RangeSetBuilder } from '@codemirror/state'
import { editorLivePreviewField, editorInfoField } from 'obsidian'
import { Footnote } from '@/entities/Footnote'
import { genid } from '@/helpers/vueUtils'
import { GlobalStore } from '@/stores/GlobalStore'
import { setWidgetMount } from '@/helpers/widgetMounts'
import { reliableScrollTo } from '@/helpers/scrollUtils'
import FootnotePeek from '@/components/FootnotePeek.vue'
import { mountKit, type KitMount } from '@/components/obsidian/mount'
import { marginOverlayFor, marginOverlayIfAny, type MarginEntry } from './MarginOverlay'

const FOOTNOTE_REF_RE = /\[\^([^\]]+)\]/g
const FOOTNOTE_DEF_RE = /^\[\^([^\]]+)\]:\s*(.*)/

const HIGHLIGHT_CLASS = 'abele-footnote-ref-highlight'

interface ParsedFootnote {
  label: string
  content: string
  filePath: string
  definitionFrom: number
  refFrom: number
  refTo: number
  refLineEnd: number
}

interface ParsedDefinition {
  label: string
  /** Position of [^N] inside the definition line */
  labelFrom: number
  labelTo: number
}

function parseFootnotes(state: EditorState) {
  const empty = { footnotes: [] as ParsedFootnote[], definitions: [] as ParsedDefinition[] }

  if (!state.field(editorLivePreviewField)) return empty

  const file = state.field(editorInfoField)?.file
  if (!file) return empty

  // Parse definitions
  const defs = new Map<string, { content: string; from: number }>()
  const definitions: ParsedDefinition[] = []

  for (let i = 1; i <= state.doc.lines; i++) {
    const line = state.doc.line(i)
    const match = FOOTNOTE_DEF_RE.exec(line.text)
    if (!match) continue

    const label = match[1]
    const firstLineContent = match[2]
    const lines = [firstLineContent]

    for (let j = i + 1; j <= state.doc.lines; j++) {
      const nextLine = state.doc.line(j)
      if (nextLine.text.trim() === '') {
        // Blank line — peek ahead for indented continuation
        let k = j + 1
        while (k <= state.doc.lines && state.doc.line(k).text.trim() === '') k++
        if (k <= state.doc.lines && /^(?:\t| {2,})/.test(state.doc.line(k).text)) {
          // Continuation follows — include blank lines
          for (let b = j; b < k; b++) lines.push('')
          lines.push(state.doc.line(k).text.replace(/^(?:\t| {2,})/, ''))
          j = k
          continue
        }
        // No continuation — end of definition
        break
      }
      if (/^(?:\t| {2,})/.test(nextLine.text)) {
        lines.push(nextLine.text.replace(/^(?:\t| {2,})/, ''))
      } else {
        break
      }
    }

    defs.set(label, { content: lines.join('\n'), from: line.from })

    // The [^label] part in the definition line: starts at line.from, ends before ]:
    const bracketEnd = line.from + match[0].indexOf(':')
    definitions.push({
      label,
      labelFrom: line.from,
      labelTo: bracketEnd,
    })
  }

  if (defs.size === 0) return empty

  // Parse references
  const footnotes: ParsedFootnote[] = []
  const seen = new Set<string>()

  for (let i = 1; i <= state.doc.lines; i++) {
    const line = state.doc.line(i)
    if (FOOTNOTE_DEF_RE.test(line.text)) continue

    FOOTNOTE_REF_RE.lastIndex = 0
    let refMatch: RegExpExecArray | null
    while ((refMatch = FOOTNOTE_REF_RE.exec(line.text)) !== null) {
      const label = refMatch[1]
      const def = defs.get(label)
      if (!def) continue
      if (seen.has(label)) continue
      seen.add(label)

      footnotes.push({
        label,
        content: def.content,
        filePath: file.path,
        definitionFrom: def.from,
        refFrom: line.from + refMatch.index,
        refTo: line.from + refMatch.index + refMatch[0].length,
        refLineEnd: line.to,
      })
    }
  }

  return { footnotes, definitions }
}

function buildDecorations(
  footnotes: ParsedFootnote[],
  definitions: ParsedDefinition[],
  _state: EditorState
): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>()

  // Collect all marks and sort by from position (required by RangeSetBuilder)
  const marks: { from: number; to: number; cls: string; label: string; style?: string }[] = []

  // References in body text: [, ^, label, ]
  for (const fn of footnotes) {
    // [
    marks.push({
      from: fn.refFrom,
      to: fn.refFrom + 1,
      cls: 'abele-footnote-ref-bracket',
      label: fn.label,
    })
    // ^
    marks.push({
      from: fn.refFrom + 1,
      to: fn.refFrom + 2,
      cls: 'abele-footnote-ref-caret',
      label: fn.label,
    })
    // label
    marks.push({
      from: fn.refFrom + 2,
      to: fn.refTo - 1,
      cls: 'abele-footnote-ref-link',
      label: fn.label,
    })
    // ]
    marks.push({
      from: fn.refTo - 1,
      to: fn.refTo,
      cls: 'abele-footnote-ref-bracket',
      label: fn.label,
    })
  }

  // Build a map from label to refFrom for definitions
  const refPositions = new Map<string, number>()
  for (const fn of footnotes) {
    refPositions.set(fn.label, fn.refFrom)
  }

  // [^N] in definition lines — only mark the label for click handling
  for (const def of definitions) {
    if (!refPositions.has(def.label)) continue
    marks.push({
      from: def.labelFrom,
      to: def.labelTo,
      cls: 'abele-footnote-def-link',
      label: def.label,
    })
  }

  // Sort by from position
  marks.sort((a, b) => a.from - b.from || a.to - b.to)

  for (const mark of marks) {
    const attrs: Record<string, string> = { 'data-footnote-label': mark.label }
    if (mark.style) attrs.style = mark.style
    builder.add(mark.from, mark.to, Decoration.mark({ class: mark.cls, attributes: attrs }))
  }

  return builder.finish()
}

/**
 * Footnotes as a margin provider: it parses them, decorates the references, and owns the
 * container each sidenote is rendered into — the shared `MarginOverlay` places them, together
 * with anything else anchored in the same note.
 */
/**
 * Exported for the teardown tests: what is worth pinning down is that a dying view is left
 * alone, and that reads as a provider being constructed and destroyed.
 */
export class FootnoteProvider {
  private view: EditorView
  private entries = new Map<string, { id: string; el: HTMLElement; footnote: ParsedFootnote }>()
  private destroyed = false
  private highlightedLine: HTMLElement | null = null
  decorations: DecorationSet

  private parsedFootnotes: ParsedFootnote[] = []
  private parsedDefinitions: ParsedDefinition[] = []
  /** The footnote read where it is cited, when there is no margin to set it in. */
  private peek: { label: string; ui: KitMount } | null = null
  /** A press outside closes the card before the click lands: the same number then must not reopen it. */
  private peekClosed: { label: string; at: number } | null = null

  constructor(view: EditorView) {
    this.view = view

    const parsed = parseFootnotes(view.state)
    this.parsedFootnotes = parsed.footnotes
    this.parsedDefinitions = parsed.definitions
    this.decorations = buildDecorations(this.parsedFootnotes, this.parsedDefinitions, view.state)

    this.rebuildOverlay()
    // A frame that lands after the view is gone must not build a layer on a torn-down scroller.
    viewWindow(this.view.dom).requestAnimationFrame(() => {
      if (this.destroyed) return
      marginOverlayFor(this.view).position()
    })

    // Click handler for footnote links
    this.view.dom.addEventListener('click', this.handleClick)
  }

  private handleClick = (e: MouseEvent) => {
    const target = e.target as HTMLElement

    // Click on any part of [^N] in body text → scroll to definition
    const refPart = target.closest(
      '.abele-footnote-ref-link, .abele-footnote-ref-bracket, .abele-footnote-ref-caret'
    )
    if (refPart) {
      const label = refPart.getAttribute('data-footnote-label')
      const fn = this.parsedFootnotes.find((f) => f.label === label)
      if (fn) {
        e.preventDefault()
        if (marginOverlayFor(this.view).hasRoom()) reliableScrollTo(fn.definitionFrom)
        else this.togglePeek(fn, refPart)
      }
      return
    }

    // Click on any part of [^N] in definition → scroll to reference
    const defPart = target.closest(
      '.abele-footnote-def-link, .abele-footnote-def-bracket, .abele-footnote-def-caret'
    )
    if (defPart) {
      const label = defPart.getAttribute('data-footnote-label')
      const fn = this.parsedFootnotes.find((f) => f.label === label)
      if (fn) {
        e.preventDefault()
        reliableScrollTo(fn.refFrom)
      }
      return
    }
  }

  /** No margin (a phone, a narrow pane): the footnote opens in a card under its line. */
  private togglePeek(fn: ParsedFootnote, ref: Element) {
    const reopening = this.peekClosed?.label === fn.label && Date.now() - this.peekClosed.at < 400
    if (this.peek?.label === fn.label || reopening) {
      this.closePeek()
      return
    }
    this.closePeek()
    const box = ref.getBoundingClientRect()
    const left = this.view.contentDOM.getBoundingClientRect().left
    const host = ref.ownerDocument.body.createDiv()
    const footnote = new Footnote({
      id: `peek-${fn.label}`,
      label: fn.label,
      content: fn.content,
      filePath: fn.filePath,
      definitionFrom: fn.definitionFrom,
      refFrom: fn.refFrom,
    })
    const ui = mountKit(
      host,
      FootnotePeek,
      {
        footnote,
        anchor: { doc: ref.ownerDocument, left, top: box.top, bottom: box.bottom },
        onClose: () => this.closePeek(),
      },
      { remove: true }
    )
    this.peek = { label: fn.label, ui }
    this.view.scrollDOM.addEventListener('scroll', this.closePeekOnScroll, { passive: true })
  }

  private closePeekOnScroll = () => this.closePeek()

  private closePeek() {
    if (!this.peek) return
    this.peekClosed = { label: this.peek.label, at: Date.now() }
    this.view.scrollDOM.removeEventListener('scroll', this.closePeekOnScroll)
    this.peek.ui.unmount()
    this.peek = null
  }

  update(update: ViewUpdate) {
    if (this.destroyed) return
    // The card holds a snapshot, including definition positions; an edit invalidates it.
    if (update.docChanged) this.closePeek()

    let needsRebuild = false
    if (
      update.docChanged ||
      update.state.field(editorLivePreviewField) !== update.startState.field(editorLivePreviewField)
    ) {
      const parsed = parseFootnotes(update.state)
      this.parsedFootnotes = parsed.footnotes
      this.parsedDefinitions = parsed.definitions
      this.decorations = buildDecorations(
        this.parsedFootnotes,
        this.parsedDefinitions,
        update.state
      )
      needsRebuild = true
    }

    if (needsRebuild) {
      this.rebuildOverlay()
    }

    if (update.geometryChanged || update.viewportChanged || update.docChanged) {
      viewWindow(this.view.dom).requestAnimationFrame(() => {
        if (this.destroyed) return
        marginOverlayFor(this.view).position()
      })
    }
  }

  private rebuildOverlay() {
    const store = GlobalStore.getInstance()
    const newLabels = new Set(this.parsedFootnotes.map((f) => f.label))

    // Remove stale
    for (const [label, entry] of this.entries) {
      if (!newLabels.has(label)) {
        this.removeEntry(label, entry, store)
      }
    }

    // Add or update
    for (const fn of this.parsedFootnotes) {
      const existing = this.entries.get(fn.label)
      if (existing) {
        const storeEntry = store.footnotesContainers.value.find((f) => f.id === existing.id)
        if (
          storeEntry &&
          (storeEntry.content !== fn.content || storeEntry.filePath !== fn.filePath)
        ) {
          this.removeEntry(fn.label, existing, store)
          this.createEntry(fn, store)
        } else {
          // Only moved: the drawn sidenote stays, and learns where its two ends are now.
          if (storeEntry) {
            storeEntry.definitionFrom = fn.definitionFrom
            storeEntry.refFrom = fn.refFrom
          }
          existing.footnote = fn
        }
      } else {
        this.createEntry(fn, store)
      }
    }

    this.syncOverlay()
  }

  /**
   * The overlay stacks whatever it is given by document position, so the list is rebuilt from
   * scratch: a reference that moved carries a new `refFrom`, and a footnote that went is gone
   * from the map by now.
   */
  private syncOverlay() {
    const entries: MarginEntry[] = [...this.entries.values()].map((entry) => ({
      id: entry.id,
      anchorPos: entry.footnote.refFrom,
      el: entry.el,
    }))
    marginOverlayFor(this.view).setEntries(entries)
  }

  private createEntry(fn: ParsedFootnote, store: GlobalStore) {
    const id = genid()
    const el = createDiv()
    el.classList.add('abele-footnote-widget-container')
    el.id = id
    const mount = el.createDiv({ attr: { 'data-footnote-id': id }, cls: 'abele-vue-mount' })

    // Read at the time of the hover: the reference moves while the sidenote stays.
    el.addEventListener('mouseenter', () =>
      this.highlightRef(this.entries.get(fn.label)?.footnote ?? fn)
    )
    el.addEventListener('mouseleave', () => this.clearHighlight())

    const footnote = new Footnote({
      id,
      label: fn.label,
      content: fn.content,
      filePath: fn.filePath,
      definitionFrom: fn.definitionFrom,
      refFrom: fn.refFrom,
    })
    // Before the store hears of it: the component is drawn into this element, not looked for —
    // the margin overlay puts it into the page only after this.
    setWidgetMount(footnote, mount)
    store.footnotesContainers.value.push(footnote)

    this.entries.set(fn.label, { id, el, footnote: fn })
  }

  private highlightRef(fn: ParsedFootnote) {
    this.clearHighlight()
    try {
      const domPos = this.view.domAtPos(fn.refFrom)
      const lineEl = domPos.node.instanceOf(HTMLElement)
        ? domPos.node.closest('.cm-line')
        : (domPos.node.parentElement?.closest('.cm-line') ?? null)
      if (lineEl) {
        lineEl.classList.add(HIGHLIGHT_CLASS)
        this.highlightedLine = lineEl as HTMLElement
      }
    } catch {
      // pos may be outside viewport
    }
  }

  private clearHighlight() {
    if (this.highlightedLine) {
      this.highlightedLine.classList.remove(HIGHLIGHT_CLASS)
      this.highlightedLine = null
    }
  }

  private removeEntry(label: string, entry: { id: string; el: HTMLElement }, store: GlobalStore) {
    const idx = store.footnotesContainers.value.findIndex((f) => f.id === entry.id)
    if (idx !== -1) {
      store.footnotesContainers.value[idx].cleanup()
      store.footnotesContainers.value.splice(idx, 1)
    }
    entry.el.remove()
    this.entries.delete(label)
  }

  destroy() {
    this.destroyed = true
    this.closePeek()
    this.clearHighlight()
    this.view.dom.removeEventListener('click', this.handleClick)
    const store = GlobalStore.getInstance()
    for (const entry of this.entries.values()) {
      const idx = store.footnotesContainers.value.findIndex((f) => f.id === entry.id)
      if (idx !== -1) {
        store.footnotesContainers.value[idx].cleanup()
        store.footnotesContainers.value.splice(idx, 1)
      }
      entry.el.remove()
    }
    this.entries.clear()
    // The plugin is destroyed with the view, and so is the layer — including any other
    // provider's entries in it. Asked for rather than made: whoever went first has already
    // taken the layer, and `marginOverlayFor` would hang a fresh one on a dying scroller.
    marginOverlayIfAny(this.view)?.destroy()
  }
}

export const footnoteExtensions = ViewPlugin.fromClass(FootnoteProvider, {
  decorations: (v) => v.decorations,
})
