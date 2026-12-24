/**
 * What the book tab's Vue side (`BookReader.vue`) can ask of the tab, as the props its events
 * arrive through.
 */
import type { View as FoliateView } from '@/vendor/foliate-js/view.js'
import type { Highlight, HighlightColor } from './highlights'
import type { BookModel, PanelTab, SearchHit } from './model'
import type { BookReading } from './BookReading'
import type { Bookmark } from './bookmarks'
import type { PageBookmarks } from './pageBookmarks'
import type { PdfInk } from './ink/PdfInk'
import type { InkToolName } from './ink/inkModel'
import type { InkColor } from './ink/stroke'
import { Menu } from 'obsidian'
import { fillZoomMenu, type ZoomWay } from './bookMenu'
import { paneOf } from './bookLinkedNotes'
import { THICKNESSES } from '@/drawing/model'

export interface BookActions {
  model: BookModel
  reader(): FoliateView | null
  reading(): BookReading | null
  ink(): PdfInk | null
  setStage(el: HTMLElement): void
  setPanel(open: boolean): void
  closeFootnote(): void
  footnoteHref(): string
  commentOnSelection(): Promise<void>
  bookmarks(): PageBookmarks | null
  zoom(way: ZoomWay): void
}

type Place = { cfi: string; label: string }

export function bookCallbacks(a: BookActions): Record<string, unknown> {
  const { model } = a
  /** A field closes once what was written in it is saved, and holds it until then. */
  const keepOpen = async (field: 'commenting' | 'wording', h: Highlight): Promise<void> => {
    const saved = await a.reading()?.save(h)
    // Closed meanwhile, or open on another highlight.
    if (model[field]?.cfi !== h.cfi) return
    model[field] = saved ? null : h
  }
  return {
    onStage: (el: HTMLElement): void => a.setStage(el),
    onGo: (href: string, fromPanel: boolean): void => {
      if (fromPanel) model.panel = false
      void a.reader()?.goTo(href)
    },
    onSeek: (fraction: number): void => void a.reader()?.goToFraction(fraction),
    onBack: (): void => a.reader()?.history.back(),
    onForward: (): void => a.reader()?.history.forward(),
    onPanel: (open: boolean): void => a.setPanel(open),
    onSettings: (open: boolean): void => {
      model.settingsOpen = open
    },
    onFootnoteClose: (): void => a.closeFootnote(),
    onDiscuss: (h: Highlight): void => void a.reading()?.discuss(h),
    onFigureClose: (): void => {
      model.figure = null
    },
    onFootnoteGo: (): void => {
      const href = a.footnoteHref()
      a.closeFootnote()
      if (href) void a.reader()?.goTo(href)
    },
    onHighlight: (color: HighlightColor): void => void a.reading()?.highlight(color),
    onComment: (): void => void a.commentOnSelection(),
    onCopyLink: (target?: Place): void => void a.reading()?.copyLink(target),
    onQuote: (target: Place & { text: string }): void => void a.reading()?.quoteIntoNote(target),
    onRunScript: (target: Place & { text: string }, name?: string): void =>
      void a.reading()?.runScript(target, name),
    onClearSelection: (): void => a.reading()?.clearSelection(),
    onAsk: (target?: Place & { text: string }): void => void a.reading()?.ask(target),
    onReadAloud: (): void => a.reading()?.readFromSelection(),
    onSpeech: (action: 'toggle' | 'stop' | 'next' | 'prev' | 'settings'): void => {
      const speech = a.reading()?.speech
      if (action === 'settings') model.settingsOpen = true
      else if (action === 'toggle') speech?.toggle()
      else if (action === 'stop') speech?.stop()
      else void speech?.narrator?.skip(action === 'next' ? 1 : -1)
    },
    // A colour picked for words only asked about makes them a highlight as well.
    onRecolor: (h: Highlight, color: HighlightColor): void =>
      void a.reading()?.save({ ...h, color, plain: false }),
    onEditComment: (h: Highlight): void => {
      model.commenting = { ...h }
    },
    onSaveComment: (h: Highlight, comment: string): void => {
      void keepOpen('commenting', { ...h, comment })
    },
    onCancelComment: (): void => {
      model.commenting = null
    },
    onEditForms: (h: Highlight): void => {
      model.wording = { ...h }
    },
    onSaveForms: (h: Highlight, forms: string[]): void => {
      void keepOpen('wording', { ...h, forms: forms.length ? forms : undefined })
    },
    onCancelForms: (): void => {
      model.wording = null
    },
    onDeleteHighlight: (h: Highlight): void => void a.reading()?.remove(h),
    onRepairHighlight: (h?: Highlight): void => void a.reading()?.repairHighlightLinks(h),
    onOpenNote: (h?: Highlight, evt?: MouseEvent): void =>
      void a.reading()?.openNote(h, paneOf(evt)),
    onCloseActive: (): void => {
      model.active = null
    },
    onGoHighlight: (h: Highlight, fromPanel: boolean): void => {
      if (fromPanel) model.panel = false
      void a.reading()?.goToPlace({ cfi: h.cfi })
    },
    onPanelTab: (tab: PanelTab): void => {
      model.panelTab = tab
    },
    onSearch: (query: string): void => void a.reading()?.search(query),
    onInk: (on: boolean): void => (on ? a.ink()?.start() : a.ink()?.stop()),
    onInkTool: (tool: InkToolName): void => a.ink()?.setTool(tool),
    onInkColor: (color: InkColor): void => a.ink()?.setColor(color),
    onInkThickness: (at: { x: number; y: number }): void => {
      const menu = new Menu()
      for (const t of THICKNESSES)
        menu.addItem((item) =>
          item
            .setTitle(t[0].toUpperCase() + t.slice(1))
            .setChecked(model.ink.thickness === t)
            .onClick(() => a.ink()?.setThickness(t))
        )
      menu.showAtPosition(at)
    },
    onInkFinger: (on: boolean): void => a.ink()?.setFinger(on),
    onInkUndo: (): void => a.ink()?.undo(),
    onInkRedo: (): void => a.ink()?.redo(),
    onZoom: (way: 'in' | 'out'): void => a.zoom(way),
    onZoomMenu: (at: { x: number; y: number }, steps: boolean): void => {
      const menu = new Menu()
      fillZoomMenu(menu, (way) => a.zoom(way), steps)
      menu.showAtPosition(at)
    },
    onSearchHit: (hit: SearchHit, fromPanel: boolean): void => {
      if (fromPanel) model.panel = false
      void a.reading()?.goToHit(hit)
    },
    onSearchStep: (step: 1 | -1): void => void a.reading()?.stepHit(step),
    onSearchClose: (): void => a.reading()?.stopSearch(),
    onBookmark: (): void => void a.bookmarks()?.toggle(),
    onGoBookmark: (b: Bookmark, fromPanel: boolean): void => {
      if (fromPanel) model.panel = false
      void a.bookmarks()?.go(b)
    },
    onRemoveBookmark: (b: Bookmark): void => void a.bookmarks()?.remove(b),
  }
}
