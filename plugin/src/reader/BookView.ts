import { t } from '@/i18n'
import { errorWords } from '@/i18n/saidWords'
import { prepareExternalFile } from '@/sync/external/fileAccess'
/**
 * A tab showing one book from the vault.
 *
 * The book is drawn by foliate-js, one chapter per sandboxed frame; everything that keeps the
 * book's own code from running is in `bookSafety.ts`, and this view adds the last check — every
 * page is audited as it arrives, and one that fails is emptied before it is shown. Around the
 * page, a Vue side (`BookReader.vue`) shows the contents, the progress and the dialogs.
 */
import { FileView, Platform, TFile, type Menu, type WorkspaceLeaf } from 'obsidian'
import { reactive, watch, type WatchStopHandle } from 'vue'
import { frameOptions } from '@/vendor/foliate-js/frame-options.js'
import { tagName } from '@/vendor/foliate-js/elements.js'
import type { FoliateLocation, View as FoliateView } from '@/vendor/foliate-js/view.js'
import { FootnoteHandler } from '@/vendor/foliate-js/footnotes.js'
import BookReader from '@/components/reader/BookReader.vue'
import { mountKit, type KitMount } from '@/components/obsidian/mount'
import { AbeleConfig } from '@/services/AbeleConfig'
import { followReaderSettings } from './followSettings'
import { followViewWindow } from '@/helpers/viewDocument'
import { auditDocument, blankDocument, frameSandbox } from './bookSafety'
import type { OpenedBook } from './openBook'
import { openVaultBook } from './vaultBook'
import { emptyBookModel, tocEntries, type BookModel, type PanelTab } from './model'
import {
  darkPdfPages,
  layoutAttributes,
  pageStyles,
  pdfZoomFor,
  themeValues,
  vaultFontOf,
} from './settings'
import { readerFonts } from './readerFonts'
import { setDocumentFonts, type FaceData } from './fontFaces'
import type { PdfBookExtras } from './pdfBook'
import { BookReading } from './BookReading'
import { linkedNotesFor } from './bookLinkedNotes'
import { vocabFor } from './vocab/bookVocab'
import { wordsOfSubpath } from './vocab/formsLinks'
import { languagesOf } from './vocab/rules'
import type { LinkedNotes } from './linkedNotes'
import { parsePlaceSubpath, type BookPlace } from './bookLinks'
import { onExternalLink, onKey, watchPage, type PageHost } from './pageInput'
import { showBookStyles } from './bookStyles'
import {
  keepMarksOnText,
  redrawOver,
  relayoutColumns,
  relayoutOnFonts,
  relayoutOnPictures,
  relayoutText,
} from './pageLayout'
import { bookCallbacks, type BookActions } from './bookCallbacks'
import { bookKey } from './positions'
import { onReaderEvent } from './readerEvents'
import { bookPlaces, followPlace } from './places'
import { KeptPlace, openAtPlace } from './openAtPlace'
import { onLookedAgain, type PlaceFollow } from './placeFollow'
import { bookmarksFor, type PageBookmarks } from './pageBookmarks'
import { progressOf } from './readingProgress'
import { nameOf } from './bookText'
import { fillBookMenu, fillZoomMenu } from './bookMenu'
import { bookScope, zoomStep } from './zoom'
import { PDF_SCROLL_TAG, definePdfScroll } from './pdfScroll'
import { inkFor, type PdfInk } from './ink/PdfInk'
import { zoomFor, type PdfZoom } from './pdfZoom'
import { EINK_PAGE_STYLE, eink, einkTheme, followEink, withEink } from './eink'
import type { ReaderSettings } from './settings'
import { currentReaderSettings } from './currentSettings'
import { escLeavesZen, setZen, zen } from './zen'
import { ZenChrome, type MobileNavbar } from './zenChrome'
import { ReaderLayoutGeneration } from './layoutGeneration'
import { applyReaderLayout } from './applyLayout'

/** The reader's settings as this device reads them: e-ink mode keeps pages and paper. */
const readerSettings = (): ReaderSettings => withEink(currentReaderSettings(), eink().on)

/** The settings a PDF's layout is decided by when it opens. */
const pdfLayoutKey = (s: { pdfLayout: string; pdfTwoPages: boolean }) =>
  `${s.pdfLayout}:${s.pdfTwoPages}`

export { BOOK_VIEW_TYPE, BOOK_EXTENSIONS, READER_EXTENSIONS, readerTestHooks } from './viewType'
export type { PageReport } from './viewType'
import { BOOK_VIEW_TYPE, READER_EXTENSIONS, readerTestHooks, type PageReport } from './viewType'

const PANEL_KEY = 'abele-book-panel'

export class BookView extends FileView {
  allowNoFile = false
  readonly layout = new ReaderLayoutGeneration()
  private layoutResize: ResizeObserver | null = null
  private fontWork = new WeakMap<Document, Promise<void>>()
  readonly model: BookModel = reactive(emptyBookModel())
  private reader: FoliateView | null = null
  private opened: OpenedBook | null = null
  private loadToken = 0
  private vue: KitMount | null = null
  private stage: HTMLElement | null = null
  private stageReady: Promise<HTMLElement>
  private resolveStage!: (el: HTMLElement) => void
  private stopWatch: WatchStopHandle | null = null
  private key = ''
  /** Stops following the book's place as other devices move it. */
  private follow: PlaceFollow | null = null
  /** The place this book could not be opened at, kept from the pages turned at its start. */
  private readonly kept = new KeptPlace()
  /** The place last written down from this tab. */
  private wrote: string | null = null
  private footnotes = new FootnoteHandler()
  private footnoteHref = ''
  /** How a PDF was laid out when it opened: a change to either opens it again. */
  private openedPdfLayout = ''
  /** A zoom chosen in this tab — keys, a pinch — over the setting's; not saved. A comic's. */
  private zoomOverride: string | null = null
  /** A PDF's zoom, kept per book. */
  pdfZoom: PdfZoom | null = null
  /** Selections, highlights, links and search, once a book is showing. */
  reading: BookReading | null = null
  /** The book's bookmarks, once it is showing. */
  bookmarks: PageBookmarks | null = null
  /** The notes linking to places in the book, marked on its pages. */
  linked: LinkedNotes | null = null
  /** The book's vocabulary rules, followed while it is open (`vocab/bookVocab.ts`). */
  vocab: { stop(): void } | null = null
  /** Drawing on a PDF's pages. */
  ink: PdfInk | null = null
  /** Zen mode's chrome for this tab: hidden, peeked at, Obsidian's phone navigation. */
  private zenChrome: ZenChrome | null = null
  /** A place a link asked for, gone to once the book is open. */
  private pendingPlace: BookPlace | null = null
  /** Forms a link asked the book to be searched for, before it was ready (`vocab/formsLinks.ts`). */
  private pendingWords: string[] | null = null
  /** Every page loaded so far in this tab, newest last. */
  readonly pages: PageReport[] = []

  constructor(leaf: WorkspaceLeaf) {
    super(leaf)
    this.navigation = true
    this.stageReady = new Promise((resolve) => (this.resolveStage = resolve))
    // The note's own engine goes into its dialog as soon as it exists: its page loads only once
    // it is in the document.
    this.footnotes.addEventListener('before-render', (e) => {
      const view = (e as CustomEvent<{ view: FoliateView }>).detail.view
      view.addClass('abele-book__engine')
      view.addEventListener('load', (ev) => this.onPage((ev as CustomEvent).detail, false))
      this.applyTo(view, true)
      this.model.footnote = { view, href: this.footnoteHref, type: null }
    })
    this.footnotes.addEventListener('render', (e) => {
      const { type } = (e as CustomEvent<{ type: string | null }>).detail
      if (this.model.footnote) this.model.footnote.type = type
    })
  }

  getViewType(): string {
    return BOOK_VIEW_TYPE
  }

  getDisplayText(): string {
    return this.file?.basename ?? t('screens.book.title')
  }

  canAcceptExtension(extension: string): boolean {
    return READER_EXTENSIONS.includes(extension)
  }

  /** Whether the tab shows a PDF, whose pages are pictures of a fixed size. */
  /** Whether the book's pages are pictures of a fixed size — a PDF, a comic — which zoom. */
  get fixed(): boolean {
    return !!this.reader?.isFixedLayout
  }

  get isPdf(): boolean {
    return this.file?.extension === 'pdf'
  }

  getIcon(): string {
    return this.isPdf ? 'file-text' : 'book-open'
  }

  /** The engine element, once a book is open: the e2e tier and later phases reach it here. */
  get engine(): FoliateView | null {
    return this.reader
  }

  async onOpen(): Promise<void> {
    this.contentEl.empty()
    this.contentEl.addClass('abele-book')
    const mount = this.contentEl.createDiv({ cls: 'abele-book__mount' })
    this.model.panel = !Platform.isPhone && this.app.loadLocalStorage(PANEL_KEY) === '1'
    this.vue = mountKit(
      mount,
      BookReader,
      { model: this.model, ...bookCallbacks(this.actions()) },
      { owner: this }
    )
    this.zenChrome = new ZenChrome({
      containerEl: this.containerEl,
      model: this.model,
      navbar: () => (this.app as unknown as { mobileNavbar?: MobileNavbar | null }).mobileNavbar,
      phone: Platform.isPhone,
      touch: Platform.isMobile,
      front: () => this.app.workspace.getActiveViewOfType(BookView) === this,
      still: () => eink().on,
      words: () => this.selectedLines(),
    })

    this.addAction('audio-lines', t('screens.book.readAloud'), () => this.reading?.speech.toggle())
    this.addAction('search', t('screens.book.searchIn'), () => this.openSearch())
    this.addAction('panel-right', t('screens.book.panel'), () => this.setPanel(!this.model.panel))
    this.addAction(
      'a-large-small',
      t('screens.book.layout'),
      () => (this.model.settingsOpen = true)
    )

    const stopSettings = followReaderSettings(() => this.applySettings())
    // Font files added, changed or removed in the fonts folder, here or on another device.
    const fonts = readerFonts()
    const stopFonts = fonts ? watch(fonts.version, () => this.applyFonts()) : null
    // E-ink mode switched on this device: the page laid out and marked again, a PDF opened
    // again when its layout changes with it.
    const stopEink = followEink(this.contentEl, () => {
      this.applySettings()
      this.reading?.marks.redraw()
    })
    this.stopWatch = () => {
      stopSettings()
      stopFonts?.()
      stopEink()
    }
    this.model.canAsk = !!AbeleConfig.getInstance().ai?.enabled
    this.registerEvent(
      this.app.workspace.on('css-change', () => {
        this.applySettings()
        this.reading?.marks.redraw()
      })
    )
    // The highlights note, changed by hand, on another device, or by the reader itself.
    const noteChanged = (file: unknown) => {
      if (file instanceof TFile && file.extension === 'md') this.reading?.noteChanged(file.path)
    }
    // Read once its properties are parsed: they are what say whose note it is.
    this.registerEvent(this.app.metadataCache.on('changed', noteChanged))
    this.registerEvent(this.app.vault.on('delete', noteChanged))
    // Looked at again: where another device got to is gone to.
    onLookedAgain(this, () => this.follow?.back())
    this.scope = bookScope(this.app.scope, {
      search: () => this.openSearch(),
      pdf: () => this.fixed,
      zoom: (way) => this.zoom(way),
    })
  }

  async onClose(): Promise<void> {
    this.teardown()
    this.stopWatch?.()
    this.zenChrome?.destroy()
    this.zenChrome = null
    this.vue?.unmount()
    this.vue = null
    await super.onClose()
  }

  async onLoadFile(file: TFile): Promise<void> {
    await super.onLoadFile(file)
    await this.show(file)
  }

  async onUnloadFile(file: TFile): Promise<void> {
    this.teardown()
    await super.onUnloadFile(file)
  }

  onPaneMenu(menu: Menu, source: string): void {
    super.onPaneMenu(menu, source)
    this.fillQuickMenu(menu)
    if (this.fixed) fillZoomMenu(menu, (way) => this.zoom(way))
  }

  /** The book's own items: its ⋯ menu, and the quick button's menu over it. */
  fillQuickMenu(menu: Menu): void {
    fillBookMenu(menu, {
      ready: !!this.reading && this.model.status === 'ready',
      pdf: this.isPdf,
      canAsk: this.model.canAsk,
      copyLink: () => void this.reading?.copyLink(),
      ask: () => void this.reading?.ask(),
      openSearch: () => this.openSearch(),
      showHighlights: () => this.showPanel('highlights'),
      showBookmarks: () => this.showPanel('bookmarks'),
      openSettings: () => (this.model.settingsOpen = true),
      draw: this.ink ? () => this.ink?.toggle() : undefined,
      drawing: this.model.ink.on,
    })
  }

  /**
   * Busy with something the quick button would be in the way of: drawing, words selected or a
   * highlight's bar, a picture full screen, the contents panel over the page, a dialog of its own.
   */
  quickButtonBusy(): boolean {
    const m = this.model
    return (
      m.ink.on ||
      !!m.figure ||
      m.panel ||
      !!m.selection ||
      !!m.active ||
      m.selecting ||
      !!m.commenting ||
      !!m.wording ||
      m.settingsOpen ||
      !!m.footnote ||
      (zen().on && !m.zenPeek)
    )
  }

  /**
   * A page is text to the edges of the screen, so the quick button rests tucked at the edge, a
   * sliver still there to tap, rather than over the ends of the last lines.
   */
  quickButtonTucked(): boolean {
    return true
  }

  /** How far into the book: going forward is reading, and the quick button tucks itself away. */
  quickButtonProgress(): number | null {
    return this.model.status === 'ready' ? this.model.fraction : null
  }

  /** What the tab's Vue side can ask of it. */
  private actions(): BookActions {
    return {
      model: this.model,
      reader: () => this.reader,
      reading: () => this.reading,
      ink: () => this.ink,
      setStage: (el) => {
        this.stage = el
        this.resolveStage(el)
      },
      setPanel: (open) => this.setPanel(open),
      closeFootnote: () => this.closeFootnote(),
      footnoteHref: () => this.footnoteHref,
      commentOnSelection: () => this.commentOnSelection(),
      bookmarks: () => this.bookmarks,
      zoom: (way) => this.zoom(way),
    }
  }

  /** A PDF zoomed a step in or out, or back to the setting's zoom. */
  zoom(way: 'in' | 'out' | 'reset' | 'fit-width' | 'fit-page'): void {
    if (!this.fixed || !this.reader) return
    if (this.pdfZoom) return this.pdfZoom.set(way, (s) => zoomStep(s, way === 'in'))
    if (way === 'fit-width' || way === 'fit-page') return
    const renderer = this.reader.renderer as unknown as HTMLElement & { scale?: number }
    const now = renderer.scale ?? (Number(renderer.getAttribute('zoom')) || 1)
    this.zoomOverride = way === 'reset' ? null : String(zoomStep(now, way === 'in'))
    this.applyTo(this.reader)
  }

  /** Opens the side panel on a list, or closes it when that list is already showing. */
  private showPanel(tab: PanelTab): void {
    if (this.model.panel && this.model.panelTab === tab) {
      this.setPanel(false)
      return
    }
    this.model.panelTab = tab
    this.setPanel(true)
  }

  openSearch(): void {
    this.model.panelTab = 'search'
    this.setPanel(true)
  }

  /** The selected words highlighted, and the dialog for a comment on them opened. */
  private async commentOnSelection(): Promise<void> {
    const h = await this.reading?.highlight('yellow')
    if (h) this.model.commenting = { ...h }
  }

  /** The book searched for the forms of a word, every place listed in the search panel. */
  private searchWords(words: string[]): void {
    this.openSearch()
    void this.reading?.search(words.join(', '), words)
  }

  /** A link to a place in this book was followed: `#cfi=…` or `#page=N`, or `#words=…`. */
  setEphemeralState(state: unknown): void {
    super.setEphemeralState(state)
    const subpath = (state as { subpath?: string } | null)?.subpath
    const words = wordsOfSubpath(subpath)
    if (words) {
      if (this.reading && this.model.status === 'ready') this.searchWords(words)
      else this.pendingWords = words
      return
    }
    const place = parsePlaceSubpath(subpath)
    if (!place) return
    if (this.reading && this.model.status === 'ready') void this.reading.goToPlace(place)
    else this.pendingPlace = place
  }

  private setPanel(open: boolean): void {
    this.model.panel = open
    if (!Platform.isPhone) this.app.saveLocalStorage(PANEL_KEY, open ? '1' : null)
  }

  private closeFootnote(): void {
    const note = this.model.footnote
    this.model.footnote = null
    const view = note?.view as FoliateView | undefined
    view?.close?.()
    view?.remove()
  }

  private teardown(): void {
    this.loadToken++
    this.layoutResize?.disconnect()
    this.layoutResize = null
    this.follow?.stop()
    this.follow = null
    this.kept.letGo()
    this.wrote = null
    this.closeFootnote()
    // Before the rest: its last strokes go to the note the book's highlights go to, which the
    // reading says.
    this.ink?.destroy()
    this.ink = null
    this.reading?.stopSearch()
    this.reading?.dispose()
    this.reading?.speech.stop()
    this.reading?.destroy()
    this.reading = null
    this.linked?.stop()
    this.linked = null
    this.vocab?.stop()
    this.vocab = null
    this.bookmarks?.stop()
    this.bookmarks = null
    this.pdfZoom?.destroy()
    this.pdfZoom = null
    void bookPlaces()?.flush()
    this.reader?.close()
    this.reader?.remove()
    this.reader = null
    this.opened?.destroy()
    this.opened = null
    this.pages.length = 0
    const { panel, kind, canAsk } = this.model
    Object.assign(this.model, emptyBookModel(), { panel, kind, canAsk })
  }

  private fail(message: string): void {
    this.model.status = 'error'
    this.model.message = message
  }

  /** Layout and page style from the settings and the theme, on the book's engine or a note's. */
  private applyTo(view: FoliateView, note = false): void {
    const settings = readerSettings()
    const renderer = view.renderer as unknown as HTMLElement & {
      setStyles?: (css: [string, string]) => void
    }
    if (!renderer) return
    if (view.isFixedLayout) {
      // A comic or a fixed-layout book fits its page: its pictures are the page.
      const zoom = this.isPdf
        ? (this.pdfZoom?.zoom ?? pdfZoomFor(settings))
        : (this.zoomOverride ?? 'fit-page')
      if (renderer.getAttribute('zoom') !== zoom) renderer.setAttribute('zoom', zoom)
      const dark = this.isPdf && darkPdfPages(settings, themeValues(this.contentEl).dark)
      view.toggleClass('abele-book__engine_dark-pages', dark)
      return
    }
    const generation = note ? 0 : this.layout.begin(JSON.stringify(settings))
    const attrs = layoutAttributes(settings, Platform.isPhone)
    if (note) {
      attrs.flow = 'scrolled'
      attrs.margin = '0px'
      attrs.gap = '4%'
      attrs['max-column-count'] = '1'
    }
    applyReaderLayout(renderer, attrs)
    const theme = themeValues(this.contentEl)
    const [before, after] = pageStyles(settings, eink().on ? einkTheme(theme) : theme)
    renderer.setStyles?.([before, eink().on ? after + EINK_PAGE_STYLE : after])
    const pages = (renderer as { getContents?: () => { doc?: Document }[] }).getContents?.() ?? []
    const fonts: Promise<void>[] = []
    for (const { doc } of pages)
      if (doc) {
        showBookStyles(doc, settings.bookStyles)
        fonts.push(this.fontsInto(doc, !note))
      }
    if (!note) this.completeLayout(view, generation, Promise.all(fonts))
  }

  private completeLayout(view: FoliateView, generation: number, fonts: Promise<unknown>): void {
    const renderer = view.renderer as unknown as {
      render?: () => void
      getContents?: () => { doc?: Document }[]
    }
    const pending = (renderer.getContents?.() ?? []).map(({ doc }) => doc && this.fontWork.get(doc))
    const ready = Promise.all([fonts, ...pending]).then(async () => {
      for (const { doc } of renderer.getContents?.() ?? []) await doc?.fonts?.ready
      if (generation !== this.layout.requested || this.reader !== view) return
      renderer.render?.()
      // Pagination and ResizeObserver deliveries precede the geometry measurement.
      await new Promise<void>((resolve) =>
        window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve()))
      )
    })
    void this.layout.finish(generation, ready, () => {
      if (this.reader !== view) throw Error('Reader replaced during layout')
      for (const { doc } of renderer.getContents?.() ?? [])
        if (doc) redrawOver(renderer, doc, 'layout completed')
    })
  }

  /** The family from the fonts folder put into every page shown, the note's included. */
  private applyFonts(): void {
    for (const [view, main] of [
      [this.reader, true],
      [this.model.footnote?.view as FoliateView | undefined, false],
    ] as const) {
      if (!view || view.isFixedLayout) continue
      const renderer = view.renderer as { getContents?: () => { doc?: Document }[] } | undefined
      const generation = main ? this.layout.begin(JSON.stringify(readerSettings())) : 0
      const fonts: Promise<void>[] = []
      for (const { doc } of renderer?.getContents?.() ?? [])
        if (doc) fonts.push(this.fontsInto(doc, main))
      if (main) this.completeLayout(view, generation, Promise.all(fonts))
    }
  }

  /**
   * A page given the family from the fonts folder the text is set in, or rid of one it no longer
   * is; laid out again once the faces are in, and what is drawn over its words drawn again. The
   * page was laid out with the serif behind the family: the lines move, and a highlight measured
   * before would stay where the serif had put the words.
   */
  private fontsInto(doc: Document, main: boolean): Promise<void> {
    const work = this.loadFontsInto(doc, main)
    this.fontWork.set(doc, work)
    return work
  }

  private async loadFontsInto(doc: Document, main: boolean): Promise<void> {
    const family = vaultFontOf(readerSettings())
    const fonts = readerFonts()
    const faces: FaceData[] | Promise<FaceData[]> = family && fonts ? fonts.facesOf(family) : []
    if (!(await setDocumentFonts(doc, family, faces)) || !doc.defaultView) return
    relayoutText(doc)
    relayoutColumns(doc)
    if (main) redrawOver(this.reader?.renderer, doc, 'a font from the vault arrived')
  }

  private applySettings(): void {
    this.model.canAsk = !!AbeleConfig.getInstance().ai?.enabled
    // A PDF's layout is decided when it opens; a change opens it again, at the same page.
    const layout = pdfLayoutKey(readerSettings())
    if (this.isPdf && this.opened && this.file && layout !== this.openedPdfLayout) {
      void bookPlaces()
        ?.flush()
        .then(() => this.file && this.show(this.file))
      return
    }
    if (this.reader) this.applyTo(this.reader)
    this.reading?.settingsChanged()
    const note = this.model.footnote?.view as FoliateView | undefined
    if (note?.renderer) this.applyTo(note, true)
  }

  private async show(file: TFile): Promise<void> {
    this.teardown()
    const token = this.loadToken
    this.model.status = 'loading'
    this.model.message = t('screens.book.opening')
    this.model.title = file.basename
    this.model.kind = file.extension === 'pdf' ? 'pdf' : 'epub'
    try {
      const stage = await this.stageReady
      await prepareExternalFile(this.app, file.path)
      if (token !== this.loadToken) return
      const settings = readerSettings()
      const opened = await openVaultBook(this.app, file)
      if (token !== this.loadToken) {
        opened.destroy()
        return
      }
      if (this.isPdf) {
        this.openedPdfLayout = pdfLayoutKey(settings)
        const rendition = (opened.book.rendition ??= {})
        if (!settings.pdfTwoPages) rendition.spread = 'none'
        if (settings.pdfLayout === 'scrolled') {
          definePdfScroll(stage.win)
          opened.book.fixedLayoutRenderer = PDF_SCROLL_TAG
        }
      }
      if (token !== this.loadToken) {
        opened.destroy()
        return
      }
      await import('@/vendor/foliate-js/view.js')
      frameOptions.sandbox = readerTestHooks.sandbox ?? frameSandbox(Platform)
      stage.empty()
      const reader = stage.createEl(tagName('foliate-view') as 'foliate-view', {
        cls: this.isPdf ? 'abele-book__engine abele-book__engine_pdf' : 'abele-book__engine',
      })
      // A custom element is defined per window: in a pop-out window the tag stays a plain element.
      if (typeof reader.open !== 'function') {
        reader.remove()
        opened.destroy()
        this.fail(t('screens.book.mainWindow'))
        return
      }
      const current = () => token === this.loadToken && this.reader === reader
      onReaderEvent(reader, 'load', current, (e) => this.onPage((e as CustomEvent).detail))
      onReaderEvent(reader, 'external-link', current, (e) => onExternalLink(e as CustomEvent))
      onReaderEvent(reader, 'link', current, (e) => this.onLink(e))
      // A PDF's zoom, as this book was left at on this device; a pinch over the gaps between
      // its pages, which no page frame hears.
      if (this.isPdf) {
        this.pdfZoom = zoomFor(this, reader, bookKey(opened.book.metadata?.identifier, file.path))
        this.pdfZoom.watch(reader.ownerDocument, reader)
      }
      onReaderEvent(reader, 'relocate', current, (e) =>
        this.onRelocate((e as CustomEvent<FoliateLocation>).detail)
      )
      onReaderEvent(reader.history, 'index-change', current, () => {
        // Said for a link, the contents, a search or the slider, never for a page turned.
        // The page gone to was said before this, while the place was still held: kept now.
        const there = this.reader?.lastLocation
        if (this.kept.letGo() && there) this.keepPlace(there)
        this.model.canGoBack = !!this.reader?.history.canGoBack
        this.model.canGoForward = !!this.reader?.history.canGoForward
      })
      this.reader = reader
      this.opened = opened
      await reader.open(opened.book)
      if (token !== this.loadToken) return
      if (!reader.isFixedLayout) {
        this.layoutResize = new ResizeObserver(() => {
          if (!current()) return
          const generation = this.layout.begin(JSON.stringify(readerSettings()))
          this.completeLayout(reader, generation, Promise.resolve())
        })
        this.layoutResize.observe(reader.renderer)
      }
      this.applyTo(reader)
      this.key = bookKey(opened.book.metadata?.identifier, file.path)
      this.model.key = this.key
      const meta = opened.book.metadata
      this.reading = new BookReading(
        this.app,
        file,
        reader,
        this.model,
        this.contentEl,
        this.isPdf ? (opened.book as unknown as PdfBookExtras) : null,
        () => ({ key: this.key, title: nameOf(meta?.title), author: nameOf(meta?.author) })
      )
      void this.reading.loadHighlights()
      this.linked = linkedNotesFor(this.app, file, this.reading)
      // Words the vault's vocabulary names on reflowing pages and text-bearing PDFs.
      if (this.isPdf || !reader.isFixedLayout)
        this.vocab = vocabFor(this.app, file, this.reading, languagesOf(meta?.language))
      this.bookmarks = bookmarksFor(this.key, this.model, reader, this.isPdf ? opened.book : null)
      this.ink = this.isPdf ? inkFor(this, file, reader, opened.book, () => this.stage) : null
      void this.ink?.load()
      if (!this.isPdf && reader.isFixedLayout) this.model.kind = 'fixed'
      this.model.toc = tocEntries(opened.book.toc)
      const place = await bookPlaces()?.get(this.key)
      if (token !== this.loadToken) return
      const at = await openAtPlace(reader, place ?? null, () => token === this.loadToken)
      if (token !== this.loadToken) return
      if (place?.cfi && at === 'start') this.kept.keep(place)
      this.followPlaceOf(reader)
      const asked = this.pendingPlace
      this.pendingPlace = null
      if (asked) await this.reading.goToPlace(asked)
      if (token !== this.loadToken) return
      const words = this.pendingWords
      this.pendingWords = null
      if (words) this.searchWords(words)
      this.model.canGoBack = reader.history.canGoBack
      this.model.canGoForward = reader.history.canGoForward
      this.model.status = 'ready'
      await bookPlaces()?.opened(this.key, file.path, {
        title: nameOf(meta?.title),
        author: nameOf(meta?.author),
      })
      if (reader.isFixedLayout && token === this.loadToken)
        await bookPlaces()?.measured(this.key, file.path, {
          kind: 'pages',
          count: opened.book.sections.length,
        })
      if (this.app.workspace.getActiveViewOfType(BookView) === this) this.takeFocus()
    } catch (e) {
      if (token !== this.loadToken) return
      console.error('[Abele] book did not open', e)
      this.teardown()
      this.fail(`${t('screens.book.notOpened')} ${errorWords(e)}`.trim())
    }
  }

  /**
   * Read further on another device while open here: the tab follows when it is not being read
   * itself, rather than writing this older place back over it at the next page turn.
   */
  private followPlaceOf(reader: FoliateView): void {
    this.follow?.stop()
    this.follow = followPlace(
      this.key,
      () => reader.lastLocation?.cfi,
      (cfi) => reader.goTo(cfi)
    )
  }

  /**
   * The open book was renamed or moved. One without an identifier is known by its path: all that
   * is kept of it moves to the new one (`register.ts`), and the tab goes on under it.
   */
  private renamed(file: TFile): void {
    const { reader, opened } = this
    if (!reader || !opened) return
    const key = bookKey(opened.book.metadata?.identifier, file.path)
    this.pdfZoom?.rekey(key)
    // Not open far enough to have a key yet: it takes the new one when it does.
    if (!this.model.key || key === this.key) return
    this.key = key
    this.model.key = key
    this.bookmarks?.stop()
    this.bookmarks = bookmarksFor(key, this.model, reader, this.isPdf ? opened.book : null)
    if (this.follow) this.followPlaceOf(reader)
  }

  private onRelocate(detail: FoliateLocation): void {
    const index = (detail as { index?: number }).index ?? detail.section?.current
    if (typeof index === 'number') this.reading?.relocated(index)
    const reading = detail.reason !== 'anchor'
    if (this.model.status === 'ready' && reading) this.model.turns++
    this.model.fraction = detail.fraction ?? 0
    this.model.progress = this.isPdf ? null : progressOf(detail, this.reader?.renderer as never)
    const label = detail.tocItem?.label?.trim() ?? ''
    // A PDF's pages are its own measure: the page number first, the outline entry after it.
    const page = detail.section
      ? t('screens.book.pageOf', {
          number: detail.section.current + 1,
          total: detail.section.total,
        })
      : ''
    this.model.chapter = this.isPdf && page ? [page, label].filter(Boolean).join(' · ') : label
    if (this.pdfZoom) this.model.zoom = this.pdfZoom.scale
    this.model.currentHref = detail.tocItem?.href ?? null
    this.bookmarks?.relocated()
    this.keepPlace(detail)
  }

  /** The place the book is at now, written down when it is this device's reading. */
  private keepPlace(detail: FoliateLocation): void {
    const reading = detail.reason !== 'anchor'
    const file = this.file
    const ready = this.model.status === 'ready'
    const mine = ready && (this.follow?.turned(detail.cfi, reading) ?? reading)
    if (file && this.key && ready) {
      const count = this.reader?.isFixedLayout
        ? (detail.section?.total ?? this.opened?.book.sections.length)
        : detail.location?.total
      const measure =
        typeof count === 'number' && Number.isSafeInteger(count) && count > 0
          ? {
              kind: this.reader?.isFixedLayout ? ('pages' as const) : ('locations' as const),
              count,
            }
          : undefined
      const cfi = detail.placeCFI ?? detail.cfi
      const fraction = detail.fraction ?? 0
      if (cfi && mine && !this.kept.holds(fraction)) {
        this.wrote = cfi
        void bookPlaces()?.set(this.key, { cfi, fraction, path: file.path, measure })
      } else {
        // Gone to by how far in it is, it now shows other words than those written down.
        if (cfi && detail.byShare && this.wrote) {
          void bookPlaces()?.laidOut(this.key, this.wrote, { cfi, fraction })
          this.wrote = cfi
        }
        if (measure) void bookPlaces()?.measured(this.key, file.path, measure)
      }
    }
  }

  /** A link inside the book: a note opens in its dialog, anything else is followed. */
  private onLink(e: Event): void {
    // A PDF has no notes to open in a dialog: its links go to their page.
    if (!this.opened || this.isPdf) return
    const href = (e as CustomEvent<{ href?: string }>).detail?.href ?? ''
    this.footnoteHref = href
    const done = this.footnotes.handle(this.opened.book, e)
    // A mark that looked like a note and was not one: the link is followed after all.
    done?.catch((err) => {
      console.warn('[Abele] a note could not be shown', err)
      this.closeFootnote()
      if (href) void this.reader?.goTo(href)
    })
  }

  /** Every page, as it arrives in its frame: audited, and wired for keys and taps. */
  private onPage({ doc, index }: { doc: Document; index: number }, main = true): void {
    const frame = doc.defaultView?.frameElement ?? null
    const findings = auditDocument(doc)
    this.pages.push({ index, findings, sandbox: frame?.getAttribute('sandbox') ?? null })
    if (findings.length) {
      console.warn('[Abele] a book page failed its check and was emptied', findings)
      blankDocument(doc)
      return
    }
    // Links the engine does not handle — SVG links, image maps — go nowhere.
    doc.addEventListener('click', (e) => {
      const target = e.target as Element | null
      const link = target?.closest?.('a, area')
      if (link && !(link.localName === 'a' && link.hasAttribute('href'))) e.preventDefault()
    })
    showBookStyles(doc, readerSettings().bookStyles)
    if (!this.fixed) {
      const generation = main ? this.layout.begin(JSON.stringify(readerSettings())) : 0
      const fonts = this.fontsInto(doc, main)
      if (main && this.reader) this.completeLayout(this.reader, generation, fonts)
    }
    if (!main) return
    relayoutOnFonts(doc, () => redrawOver(this.reader?.renderer, doc, 'fonts arrived'))
    relayoutOnPictures(doc, () => redrawOver(this.reader?.renderer, doc, 'a picture arrived'))
    if (!this.fixed) keepMarksOnText(doc, () => this.reader?.renderer)
    this.reading?.watchSelection(doc, index)
    // A PDF's pages say when they are drawn; another book's fixed pages are drawn as they load.
    if (this.fixed && !this.isPdf) this.reading?.marks.drawPdf(doc, index)
    watchPage(this.pageHost(), doc)
    doc.addEventListener('keydown', (e) => this.zenEsc(e))
    this.pdfZoom?.watch(doc)
  }

  private pageHost(): PageHost {
    return {
      reader: () => this.reader,
      stage: () => this.stage,
      reading: () => this.reading,
      model: this.model,
      pdf: this.isPdf,
      fixed: () => this.fixed,
      zoom: (way) => this.zoom(way),
      middleTap: () => this.zenChrome?.middleTap(),
    }
  }

  /** The lines of the words selected, or of the highlight tapped, in the window: zen's bar. */
  private selectedLines(): { top: number; bottom: number }[] {
    const m = this.model
    const reader = this.reader as
      | (FoliateView & {
          resolveNavigation?: (cfi: string) => { index: number; anchor?: (d: Document) => unknown }
        })
      | null
    if (!reader || !(m.selection || m.active)) return []
    const renderer = reader.renderer as { getContents?: () => { doc?: Document; index?: number }[] }
    const lines: { top: number; bottom: number }[] = []
    for (const { doc, index } of renderer.getContents?.() ?? []) {
      const frame = doc?.defaultView?.frameElement?.getBoundingClientRect()
      if (!doc || !frame) continue
      let range: Range | null = null
      const sel = doc.getSelection()
      if (m.selection && sel && !sel.isCollapsed && sel.rangeCount) range = sel.getRangeAt(0)
      else if (m.active)
        try {
          const place = reader.resolveNavigation?.(m.active.cfi)
          const anchor = place && place.index === index ? place.anchor?.(doc) : null
          if (
            anchor &&
            typeof (anchor as Range).getClientRects === 'function' &&
            'startContainer' in (anchor as Range)
          )
            range = anchor as Range
        } catch {
          // A place this page does not have.
        }
      for (const r of Array.from(range?.getClientRects() ?? []))
        lines.push({ top: r.top + frame.top, bottom: r.bottom + frame.top })
    }
    return lines
  }

  /** Esc leaves zen mode, when the tab has nothing nearer to close. Returns whether it did. */
  private zenEsc(e: KeyboardEvent): boolean {
    if (e.key !== 'Escape' || e.defaultPrevented || !zen().on || !escLeavesZen(this.model))
      return false
    if (this.containerEl.doc.querySelector('.modal-container, .menu')) return false
    e.preventDefault()
    setZen(false)
    return true
  }

  onload(): void {
    super.onload()
    // The page keys, wherever they arrive in this tab — the page's own frame hears its own
    // (`watchPage`) — and while the tab is the one in front with nothing else focused: a
    // reader's page buttons send keys to whatever holds the focus.
    const keydown = (e: KeyboardEvent) => {
      const target = e.target as Element | null
      if (target?.closest?.('input, select, textarea, [contenteditable="true"]')) return
      const inside = !!target && this.containerEl.contains(target)
      const unfocused = !target || target === target.ownerDocument.body
      if (!inside && !(unfocused && this.app.workspace.getActiveViewOfType(BookView) === this))
        return
      // A dialog over the tab keeps its keys.
      if (!inside && this.containerEl.doc.querySelector('.modal-container')) return
      if (this.zenEsc(e)) return
      onKey(this.reader, e, inside ? 'tab' : 'app')
    }
    // The window's own, followed when the tab is moved to another one.
    this.register(
      followViewWindow(this.containerEl, (win) => {
        win.document.addEventListener('keydown', keydown)
        return () => win.document.removeEventListener('keydown', keydown)
      })
    )
    this.registerEvent(
      this.app.vault.on('rename', (file) => {
        if (file instanceof TFile && file === this.file) this.renamed(file)
      })
    )
    // The tab takes the focus when it comes to the front, so the keys come to it rather than to
    // the file list a book was opened from.
    this.registerEvent(
      this.app.workspace.on('active-leaf-change', (leaf) => {
        if (leaf === this.leaf) this.takeFocus()
        this.zenChrome?.frontChanged()
      })
    )
  }

  /** The focus given to the tab, unless something in it already has it. */
  takeFocus(): void {
    const el = this.contentEl
    if (!el.isConnected || el.contains(el.doc.activeElement)) return
    if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1')
    el.focus({ preventScroll: true })
  }
}

/** Every open book tab, for tests and later the agent. */
export function bookViews(app: {
  workspace: { getLeavesOfType(type: string): WorkspaceLeaf[] }
}): BookView[] {
  return app.workspace
    .getLeavesOfType(BOOK_VIEW_TYPE)
    .map((leaf) => leaf.view)
    .filter((view): view is BookView => view instanceof BookView)
}
