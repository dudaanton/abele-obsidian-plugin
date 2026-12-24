/**
 * What a person does with an open book beyond turning its pages: selecting words, highlighting
 * them, linking to a place, going to a place a link names, and searching. One per open book; the
 * tab makes it once the book is showing and drops it when the book closes.
 */
import { t } from '@/i18n'
import { errorWords } from '@/i18n/saidWords'
import { MarkdownView, Notice, TFile, type App, type PaneType } from 'obsidian'
import { flashLines } from '@/lineLinks/open'
import { openNoteInTab } from '@/helpers/openLeaves'
import type { View as FoliateView } from '@/vendor/foliate-js/view.js'
import { insertOnOwnLine } from '@/helpers/editorHelpers'
import { recentNoteView } from '@/github/linking'
import { textWalker } from '@/vendor/foliate-js/text-walker.js'
import { searchMatcher } from '@/vendor/foliate-js/search.js'
import { linkToPlace, quoteWithLink, type BookPlace } from './bookLinks'
import {
  deleteHighlight,
  companionPath,
  isCompanionFor,
  highlightAt,
  noteFor,
  notesOf,
  readHighlights,
  saveHighlight,
  prepareHighlightRepairs,
  repairHighlightLinks,
  type NotesPlace,
} from './companion'
import type { Highlight, HighlightColor } from './highlights'
import { BookMarks } from './marks'
import { bookScriptContext, rangeOnScreen } from './bookScriptTarget'
import { ReadAloud } from './readAloud'
import { notesTargetFor } from './settings'
import { currentReaderSettings } from './currentSettings'
import { Overlayer } from '@/vendor/foliate-js/overlayer.js'
import { emptySearch, type BookModel, type SearchGroup } from './model'
import { bookPlaces } from './places'
import type { PdfBookExtras, PdfPageDrawn } from './pdfBook'

/** How often a search under way shows what it has found since: each showing draws the list. */
const PUBLISH_MS = 50

export class BookReading {
  readonly marks: BookMarks
  readonly speech: ReadAloud
  private docIndex = new WeakMap<Document, number>()
  private readonly pageDrawnHandler = (e: Event) => {
    const { doc, index } = (e as CustomEvent<PdfPageDrawn>).detail
    this.marks.pageDrawn(doc, index)
    if (this.pendingMatch?.index === index) this.selectMatch(doc, this.pendingMatch)
    if (this.pendingCfi && this.engine.resolveNavigation(this.pendingCfi)?.index === index)
      this.selectCfi(doc, this.pendingCfi)
  }
  private readonly pageUnloadHandler = (e: Event) => {
    const doc = (e as CustomEvent<{ doc: Document }>).detail.doc
    this.marks.unloadPdf(doc)
    this.selectionWatches.get(doc)?.()
    this.selectionWatches.delete(doc)
    this.docIndex.delete(doc)
  }
  /** The words last selected, where reading aloud can start. */
  private selectedRange: Range | null = null
  private searchToken = 0
  private selectionWatches = new Map<Document, () => void>()
  private loadGeneration = 0
  private disposed = false
  private repairing = false
  private cancelRepair: (() => void) | null = null
  /** Retained until a winning highlights read can see the repaired key. */
  private pendingRepairActive: { old: string; suggested: string } | null = null
  /** A PDF search match to select once its page is drawn. */
  private pendingMatch: { index: number; occurrence: number; query: string } | null = null
  /** A place in a PDF a link named, to select once its page is drawn. */
  private pendingCfi: string | null = null
  /** The notes the highlights were last read from, so their deletion is noticed too. */
  private notePaths: string[] = []
  /** Where new highlights went when they were last read, to notice the choice change. */
  private targetSeen = ''
  /** False until the reader has actually indexed this book's highlight notes. */
  highlightsLoaded = false
  /** Told each time the highlights are read: the vocabulary some of them hold (`vocab/`). */
  onHighlights: () => void = () => {}

  constructor(
    private readonly app: App,
    private readonly file: TFile,
    private readonly engine: FoliateView,
    private readonly model: BookModel,
    private readonly themeEl: HTMLElement,
    private readonly pdf: (PdfBookExtras & object) | null,
    /** The book's key, title and author, which say where its highlights go. */
    private readonly book: () => { key: string; title: string; author: string }
  ) {
    // Pages of a fixed size — a PDF, a comic, a fixed-layout book — have no overlay in the
    // engine: the reader marks them itself.
    this.marks = new BookMarks(engine, themeEl, !!pdf || engine.isFixedLayout, (h) =>
      this.activate(h), !!pdf
    )
    this.marks.onRepairsChanged = () => {
      if (!this.disposed) this.model.repairableCfis = this.marks.repairs().map((r) => r.cfi)
    }
    this.speech = new ReadAloud(
      engine as unknown as ConstructorParameters<typeof ReadAloud>[0],
      (doc) => this.docIndex.get(doc),
      themeEl,
      () => {
        const s = currentReaderSettings()
        return { voice: s.ttsVoice, rate: s.ttsRate }
      },
      (state) => (this.model.speech = state)
    )
    pdf?.pageEvents.addEventListener('drawn', this.pageDrawnHandler)
    if (pdf) engine.renderer.addEventListener('unload', this.pageUnloadHandler)
  }

  destroy(): void {
    this.dispose()
    this.pdf?.pageEvents.removeEventListener('drawn', this.pageDrawnHandler)
    if (this.pdf) this.engine.renderer.removeEventListener('unload', this.pageUnloadHandler)
    this.marks.destroy()
  }

  // ————— Highlights —————

  /** Where this book's highlights go, as the settings say now. */
  where(): NotesPlace {
    const { key, title, author } = this.book()
    const settings = currentReaderSettings()
    return { title, author, target: notesTargetFor(settings, key) }
  }

  /** The notes this book's highlights may be in, as the settings say now. */
  notes(): TFile[] {
    return notesOf(this.app, this.file, this.where())
  }

  /** Reads the book's highlights notes and shows what they hold. */
  async loadHighlights(): Promise<void> {
    const generation = ++this.loadGeneration
    this.highlightsLoaded = false
    const where = this.where()
    this.targetSeen = JSON.stringify(where.target)
    this.notePaths = this.notes().map((n) => n.path)
    const list = await readHighlights(this.app, this.file, where)
    if (this.disposed || generation !== this.loadGeneration) return
    this.model.highlights = list
    this.highlightsLoaded = true
    this.marks.set(list)
    this.onHighlights()
    bookPlaces()?.invalidate()
    const pending = this.pendingRepairActive
    if (pending && this.model.active && ![pending.old, pending.suggested].includes(this.model.active.cfi))
      this.pendingRepairActive = null // The reader chose another highlight while the read was pending.
    else if (pending && list.some((h) => h.cfi === pending.suggested)) {
      this.model.active = list.find((h) => h.cfi === pending.suggested) ?? null
      this.pendingRepairActive = null
      return
    }
    if (this.model.active)
      this.model.active = list.find((h) => h.cfi === this.model.active?.cfi) ?? null
  }

  /** A closing book cannot apply a pending confirmation or publish a late highlights read. */
  dispose(): void {
    this.disposed = true
    for (const stop of this.selectionWatches?.values() ?? []) stop()
    this.selectionWatches?.clear()
    this.loadGeneration++
    this.cancelRepair?.()
    this.cancelRepair = null
    this.pendingRepairActive = null
    this.marks.onRepairsChanged = () => {}
    this.model.repairableCfis = []
  }

  /** A menu action, not a background migration. The dialog freezes the known visited chapters. */
  async repairHighlightLinks(h?: Highlight): Promise<void> {
    if (this.repairing || this.disposed) return
    this.repairing = true
    try {
      const candidates = this.marks.repairs().filter((r) => !h || r.cfi === h.cfi)
      if (!candidates.length) return
      const selected = await prepareHighlightRepairs(this.app, this.file, this.where(), candidates)
      if (this.disposed || !selected.length) return
      const { askToRepairLinks } = await import('./highlightRepairDialog')
      if (this.disposed) return
      const dialog = askToRepairLinks(this.app, selected)
      this.cancelRepair = dialog.cancel
      const confirmed = await dialog.answer
      this.cancelRepair = null
      if (!confirmed || this.disposed) return
      // A metadata event can reload the note and clear the old active key during the write.
      const activeBeforeWrite = this.model.active?.cfi
      const result = await repairHighlightLinks(this.app, this.file, this.where(), selected)
      if (this.disposed) return
      if (result.applied.length) {
        const remap = selected.find((r) => r.cfi === activeBeforeWrite && result.applied.includes(r.cfi))
        if (remap) this.pendingRepairActive = { old: remap.cfi, suggested: remap.suggested }
        if (result.applied.some((cfi) => cfi === this.model.commenting?.cfi)) this.model.commenting = null
        if (result.applied.some((cfi) => cfi === this.model.wording?.cfi)) this.model.wording = null
        await this.loadHighlights()
      }
      new Notice(
        t('screens.book.repaired', {
          done: result.applied.length,
          skipped: result.skipped.length,
          failed: result.failed.length,
        })
      )
    } catch (e) {
      if (!this.disposed) new Notice(t('screens.book.repairFailed', { reason: errorWords(e) }))
    } finally {
      this.repairing = false
    }
  }

  /** The settings changed: the highlights are read again if where they go did. */
  settingsChanged(): void {
    if (JSON.stringify(this.where().target) !== this.targetSeen) void this.loadHighlights()
  }

  /** The book's highlights, as last read. */
  highlights(): Highlight[] {
    return this.model.highlights
  }

  /** Whether a changed file is one of this book's highlights notes, which are then read again. */
  noteChanged(path: string): boolean {
    if (this.disposed) return false
    const target = this.where().target
    const named = path === companionPath(this.file) || target.alsoIn.includes(path) ||
      (target.to === 'note' && target.path === path)
    if (!this.notePaths.includes(path) && !named) {
      const file = this.app.vault.getAbstractFileByPath(path)
      if (!(file instanceof TFile) || !isCompanionFor(this.app, this.file, file)) return false
    }
    void this.loadHighlights()
    return true
  }

  /** A highlight tapped: its bar, and — for a discussion — its chat, opened again. */
  private activate(h: Highlight): void {
    this.model.selection = null
    this.model.active = h
    if (h.discussion) void this.discuss(h)
  }

  /** The selected words highlighted in a colour; the note is made if there is none. */
  async highlight(color: HighlightColor, comment?: string): Promise<Highlight | null> {
    const sel = this.model.selection
    if (!sel) return null
    // Words already asked about keep their discussion when they are highlighted.
    const known = this.model.highlights.find((x) => x.cfi === sel.cfi)
    const h: Highlight = {
      cfi: sel.cfi,
      color,
      text: sel.text,
      comment: comment ?? known?.comment ?? '',
      label: sel.label,
      ...(known?.discussion ? { discussion: known.discussion } : {}),
      ...(known?.forms ? { forms: known.forms } : {}),
    }
    this.clearSelection()
    await this.save(h)
    return h
  }

  /** Answers whether the highlight is in its note; when it is not, that is said. */
  async save(h: Highlight): Promise<boolean> {
    try {
      const chat = h.discussion
        ? (await import('./bookDiscussions')).discussionPath(h.discussion)
        : undefined
      await saveHighlight(this.app, this.file, this.where(), h, chat)
      await this.loadHighlights()
      if (this.model.active?.cfi === h.cfi) this.model.active = { ...h }
      return true
    } catch (e) {
      new Notice(t('screens.book.highlightFailed', { reason: errorWords(e) }))
      return false
    }
  }

  /**
   * Removes a highlight. One carrying a discussion asks first what becomes of its chat: kept as
   * an ordinary chat, or deleted with the mark.
   */
  async remove(h: Highlight): Promise<void> {
    const discussions = h.discussion ? await import('./bookDiscussions') : null
    const choice = discussions ? await discussions.askWhatToRemove(h) : null
    if (discussions && !choice) return
    try {
      await deleteHighlight(this.app, this.file, this.where(), h.cfi)
    } catch (e) {
      new Notice(t('reader.highlight.not-removed', { reason: errorWords(e) }))
      return
    }
    // Only now: a mark that stayed would lead to a chat that is gone.
    try {
      if (h.discussion && choice) await discussions?.releaseDiscussion(h.discussion, choice)
    } catch (e) {
      new Notice(t('reader.highlight.chat-left', { reason: errorWords(e) }))
    }
    this.model.active = null
    await this.loadHighlights()
  }

  /**
   * Opens the highlights note — at the highlight `h`, flashed, when it is one of its callouts — in
   * the tab already showing it, unless `pane` (a Mod-click) asks for a new one.
   */
  async openNote(h?: Highlight, pane: PaneType | false = false): Promise<void> {
    const at = h ? await highlightAt(this.app, this.file, this.where(), h.cfi) : null
    const note = at?.note ?? (await noteFor(this.app, this.file, this.where(), h?.cfi))
    if (!note) return
    const leaf = await openNoteInTab(this.app, note, pane)
    if (h) this.model.active = null
    if (at && leaf.view instanceof MarkdownView) await flashLines(leaf.view, at.lines)
  }

  // ————— Selection —————

  /** The page on screen changed: what was waiting to be marked on another page is dropped. */
  relocated(index: number): void {
    if (this.pdf) (this.marks.vocab as import('./vocab/pdfVocabMarks').PdfVocabMarks | null)?.reconcile()
    if (this.pendingMatch && this.pendingMatch.index !== index) this.pendingMatch = null
    if (this.pendingCfi && this.engine.resolveNavigation(this.pendingCfi)?.index !== index)
      this.pendingCfi = null
  }

  /** Watches a page for words being selected. */
  watchSelection(doc: Document, index: number): void {
    if (this.disposed) return
    // Reflowing renderers do not emit page-unload events. Keep cleanup handles only for
    // documents they still show, plus the new page whose load event may precede publication.
    const live = new Set(this.engine.renderer.getContents().map((content) => content.doc))
    live.add(doc)
    for (const [previous, stop] of this.selectionWatches) {
      if (live.has(previous)) continue
      stop()
      this.selectionWatches.delete(previous)
      this.docIndex.delete(previous)
    }
    this.docIndex.set(doc, index)
    this.selectionWatches.get(doc)?.()
    // A book frame disallows scripts: Chromium refuses even the app's timer callbacks
    // there. Own the debounce in the trusted app window, and cancel it with the page.
    const win = this.themeEl.ownerDocument.defaultView ?? window
    let timer = 0
    const changed = () => {
      win.clearTimeout(timer)
      timer = win.setTimeout(() => {
        if (!this.disposed) this.readSelection(doc)
      }, 250)
    }
    doc.addEventListener('selectionchange', changed)
    this.selectionWatches.set(doc, () => {
      win.clearTimeout(timer)
      doc.removeEventListener('selectionchange', changed)
    })
  }

  private readSelection(doc: Document): void {
    const sel = doc.getSelection()
    if (!sel || sel.isCollapsed || !sel.rangeCount) {
      if (this.model.selection) this.model.selection = null
      return
    }
    const range = sel.getRangeAt(0)
    this.selectedRange = range.cloneRange()
    const text = sel.toString().trim()
    const index = this.docIndex.get(doc)
    if (!text || index === undefined) return
    try {
      const cfi = this.engine.getCFI(index, range)
      // Words that are a highlight already — a link to one followed — offer the highlight.
      const known = this.model.highlights.find((h) => h.cfi === cfi)
      if (known) {
        this.model.selection = null
        this.model.active = known
        return
      }
      this.model.active = null
      this.model.selection = { cfi, text, label: this.labelOf(index, range) }
    } catch (e) {
      console.debug('[Abele] no place for the selection', e)
    }
  }

  private labelOf(index: number, range?: Range): string {
    if (this.pdf) return `Page ${index + 1}`
    try {
      return this.engine.getProgressOf(index, range)?.tocItem?.label?.trim() ?? ''
    } catch {
      return ''
    }
  }

  /** Reads aloud from the words selected, the selection let go. */
  readFromSelection(): void {
    const from = this.selectedRange
    this.clearSelection()
    this.speech.toggle(from)
  }

  clearSelection(): void {
    this.model.selection = null
    for (const { doc } of this.engine.renderer.getContents()) doc?.getSelection()?.removeAllRanges()
  }

  // ————— Links —————

  /** A link to the selection, a highlight, or else the page on screen. */
  linkTo(target?: { cfi: string; label: string }): string {
    const here = target ?? this.hereTarget()
    const place: BookPlace =
      this.pdf && !target
        ? { page: (this.engine.renderer as unknown as { index: number }).index + 1 }
        : { cfi: here.cfi }
    return linkToPlace(this.app, this.file, place, here.label || this.file.basename)
  }

  private hereTarget(): { cfi: string; label: string } {
    const loc = this.engine.lastLocation
    return { cfi: loc?.cfi ?? '', label: loc?.tocItem?.label?.trim() ?? '' }
  }

  async copyLink(target?: { cfi: string; label: string }): Promise<void> {
    await navigator.clipboard.writeText(this.linkTo(target))
    new Notice(t('screens.panels.linkCopied'))
  }

  /** The words with a link to them, written into the note the person was last in. */
  quoteIntoNote(target: { cfi: string; label: string; text: string }): boolean {
    const view = recentNoteView(this.app)
    if (!view) {
      new Notice(t('screens.book.openNote'))
      return false
    }
    const end = insertOnOwnLine(view.editor, quoteWithLink(target.text, this.linkTo(target)))
    view.editor.setCursor(end)
    new Notice(t('screens.book.quoteAdded', { name: view.file?.basename ?? t('screens.book.theNote') }))
    return true
  }

  /** Runs a script on the words — the one named, or one picked from a list. */
  async runScript(target: { cfi: string; label: string; text: string }, name?: string) {
    const known = this.model.selection?.cfi === target.cfi ? this.selectedRange : null
    const range = known ?? rangeOnScreen(this.engine, target.cfi)
    const lang = [this.engine.book.metadata?.language].flat()[0]
    const book = bookScriptContext({
      file: this.file,
      title: this.book().title,
      target,
      link: this.linkTo(target),
      range,
      lang: typeof lang === 'string' ? lang : '',
    })
    const { runOnBook } = await import('@/scripting/runFromBook')
    runOnBook(this.app, book, name)
  }

  /**
   * "Ask here". On words — selected, or a highlight — a discussion kept with them: the one
   * already held about them, opened again, or a new one, listed in the highlights note and
   * marked in the book. With no words, a chat about the page, as before.
   */
  async ask(target?: { cfi: string; label: string; text: string }): Promise<void> {
    if (!target?.text.trim()) {
      const { askAboutBook } = await import('./askAboutBook')
      await askAboutBook(this.file, this.linkTo(target), target?.text)
      return
    }
    const known = this.model.highlights.find((h) => h.cfi === target.cfi)
    if (known?.discussion && (await this.discuss(known))) return
    const { startDiscussion } = await import('./bookDiscussions')
    const id = await startDiscussion(this.file, target.cfi, target.text)
    if (!id) return
    this.clearSelection()
    this.model.active = null
    await this.save(
      known
        ? { ...known, discussion: id }
        : {
            cfi: target.cfi,
            color: 'yellow',
            text: target.text,
            comment: '',
            label: target.label,
            discussion: id,
            plain: true,
          }
    )
  }

  /** Opens a highlight's discussion again; false when its chat is gone. */
  async discuss(h: Highlight): Promise<boolean> {
    if (!h.discussion) return false
    const { openDiscussion } = await import('./bookDiscussions')
    const opened = await openDiscussion(h.discussion)
    if (!opened) new Notice(t('screens.book.discussionGone'))
    return opened
  }

  /** The discussions held about words on the page on screen, for the agent. */
  discussionsOnScreen(): Highlight[] {
    const visible = this.engine.lastLocation?.range
    // Pages of a PDF are whole documents: a discussion is on the page on screen or not.
    const page = (this.engine.lastLocation as { section?: { current: number } } | null)?.section
    if (this.pdf || !visible)
      return this.model.highlights.filter(
        (h) =>
          !!h.discussion &&
          page !== undefined &&
          (this.engine.resolveNavigation(h.cfi) as { index?: number } | null)?.index ===
            page.current
      )
    return this.model.highlights.filter((h) => {
      if (!h.discussion) return false
      if (!visible) return false
      const doc = visible.startContainer.ownerDocument
      const resolved = this.engine.resolveNavigation(h.cfi) as {
        anchor?: (d: Document) => Range | Element | null
      } | null
      const anchor = doc ? resolved?.anchor?.(doc) : null
      if (!anchor) return false
      try {
        const range = anchor instanceof doc.defaultView.Range ? anchor : doc.createRange()
        if (!(anchor instanceof doc.defaultView.Range)) range.selectNode(anchor)
        // Overlapping the page: not ending before it, not starting after it.
        return (
          visible.comparePoint(range.endContainer, range.endOffset) >= 0 &&
          visible.comparePoint(range.startContainer, range.startOffset) <= 0
        )
      } catch {
        return false
      }
    })
  }

  /** Goes to a place a link named, and marks it. */
  async goToPlace(place: BookPlace): Promise<void> {
    if ('page' in place) {
      await this.engine.goTo(Math.min(place.page, this.engine.book.sections.length) - 1)
      return
    }
    if (this.pdf) {
      // A PDF's text is drawn a moment after its page: the words are selected once it is.
      this.pendingMatch = null
      this.pendingCfi = place.cfi
      await this.engine.goTo(place.cfi)
      for (const { doc } of this.engine.renderer.getContents())
        if (doc?.querySelector('.textLayer span')) this.selectCfi(doc, place.cfi)
      return
    }
    await this.engine.select(place.cfi)
  }

  private selectCfi(doc: Document, cfi: string): void {
    const anchor = (
      this.engine.resolveNavigation(cfi) as { anchor?: (d: Document) => Range | null } | null
    )?.anchor?.(doc)
    if (!anchor) return
    const sel = doc.getSelection()
    sel?.removeAllRanges()
    sel?.addRange(anchor)
  }

  // ————— Search —————

  /**
   * Searches the whole book, showing results as they are found; a new search stops the last. With
   * `words`, the whole words of those forms, as the book's underlines find them (`vocab/`).
   */
  async search(query: string, words?: string[]): Promise<void> {
    const token = ++this.searchToken
    this.stopSearch(false)
    const q = query.trim()
    this.model.search = { ...emptySearch(), query, ...(words?.length ? { words } : {}) }
    // A form of a word may be a single letter; typed, a search needs two.
    if (!words?.length && q.length < 2) return
    this.model.search.running = true
    // Found and not shown yet; only these are added, so a page costs the same however many came
    // before it.
    let found: SearchGroup[] = []
    let timer = 0
    const show = () => {
      window.clearTimeout(timer)
      timer = 0
      if (token !== this.searchToken || !found.length) return
      this.model.search.groups.push(...found)
      this.model.search.count += found.reduce((n, g) => n + g.hits.length, 0)
      found = []
    }
    const publish = (group: SearchGroup) => {
      found.push(group)
      timer ||= window.setTimeout(show, PUBLISH_MS)
    }
    try {
      if (this.pdf) {
        // A PDF's pages are searched as they read, for each form in turn; each result keeps the
        // form it was found by, for its words to be selected on the page.
        const queries = words?.length ? words : [q]
        for (const [n, pdfQuery] of queries.entries())
          for await (const page of this.pdf.searchPages(
            pdfQuery,
            () => token !== this.searchToken
          )) {
            if (token !== this.searchToken) return
            if ('progress' in page)
              this.model.search.progress = (n + page.progress) / queries.length
            else
              publish({
                label: t('screens.book.page', { number: page.index + 1 }),
                hits: page.items.map((item) => ({
                  cfi: this.engine.getCFI(page.index),
                  index: page.index,
                  occurrence: item.occurrence,
                  excerpt: item.excerpt,
                  ...(words?.length ? { query: pdfQuery } : {}),
                })),
              })
          }
      } else {
        const accent = getComputedStyle(this.themeEl).getPropertyValue('--text-accent').trim()
        const search = this.engine.search({
          query: q,
          draw: Overlayer.outline,
          drawOptions: { color: accent || 'Highlight', width: 2, radius: 3 },
          ...(words?.length
            ? { matcher: (await import('./vocab/wordsSearch')).wordsMatcher(words) }
            : {}),
        })
        for await (const part of search) {
          if (token !== this.searchToken) return
          if (part === 'done') break
          const r = part as {
            progress?: number
            label?: string
            subitems?: { cfi: string; excerpt: SearchGroup['hits'][0]['excerpt'] }[]
          }
          if (typeof r.progress === 'number') this.model.search.progress = r.progress
          if (r.subitems)
            publish({
              label: r.label?.trim() || t('screens.book.untitled'),
              hits: r.subitems.map((s) => ({ cfi: s.cfi, excerpt: s.excerpt })),
            })
        }
      }
    } catch (e) {
      console.warn('[Abele] book search failed', e)
    } finally {
      show()
      if (token === this.searchToken) {
        this.model.search.running = false
        this.model.search.progress = 1
      }
    }
  }

  stopSearch(clear = true): void {
    if (clear) {
      this.searchToken++
      this.model.search = emptySearch()
    }
    if (!this.pdf) this.engine.clearSearch()
    this.pendingMatch = null
  }

  /** Goes to one search result and marks the words. */
  /** Goes to the search result `step` places on from the last one gone to, round the ends. */
  async stepHit(step: 1 | -1): Promise<void> {
    const hits = this.model.search.groups.flatMap((g) => g.hits)
    if (!hits.length) return
    const at = this.model.search.current
    const next = at < 0 ? (step > 0 ? 0 : hits.length - 1) : (at + step + hits.length) % hits.length
    await this.goToHit(hits[next])
  }

  async goToHit(hit: {
    cfi: string
    index?: number
    occurrence?: number
    query?: string
  }): Promise<void> {
    const all = this.model.search.groups.flatMap((g) => g.hits)
    const i = all.findIndex(
      (h) => h === hit || (h.cfi === hit.cfi && h.occurrence === hit.occurrence)
    )
    if (i >= 0) this.model.search.current = i
    if (this.pdf && hit.index !== undefined) {
      this.pendingCfi = null
      this.pendingMatch = {
        index: hit.index,
        occurrence: hit.occurrence ?? 0,
        query: (hit.query ?? this.model.search.query).trim(),
      }
      await this.engine.goTo(hit.index)
      for (const { doc } of this.engine.renderer.getContents())
        if (doc?.querySelector('.textLayer span') && this.pendingMatch)
          this.selectMatch(doc, this.pendingMatch)
      return
    }
    await this.engine.goTo(hit.cfi)
  }

  private selectMatch(doc: Document, match: { occurrence: number; query: string }): void {
    const matcher = searchMatcher(textWalker, { defaultLocale: 'en' })
    let n = 0
    for (const { range } of matcher(doc, match.query)) {
      if (n++ !== match.occurrence) continue
      const sel = doc.getSelection()
      sel?.removeAllRanges()
      sel?.addRange(range)
      range.startContainer.parentElement?.scrollIntoView?.({
        block: 'center',
      })
      return
    }
  }
}
