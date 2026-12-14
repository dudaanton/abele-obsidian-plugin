import { workspacePane } from '../helpers/workspacePane'
/**
 * Opening a note at a range of its lines.
 *
 * The note opens where Obsidian's own `openLinkText` would put it — the same leaf reused, or a
 * new tab, split or window when the click asked for one — and is then brought to the lines:
 * selected in the editor, flashed in reading view. A range past the end of the note is taken
 * as its last line rather than refused; the note may have been shortened since the link was
 * written.
 */
import { MarkdownView, Platform, TFile, type App, type PaneType } from 'obsidian'
import { clampRange, parseLineLink, type LineRange } from './parse'
import { holdNotePlace } from '@/notePlaces/hold'

/** How long a section flashes in reading view; the same length as a footnote's flash. */
const FLASH_MS = 2500

/**
 * Lines of context left above the range in reading view, so it does not sit under the header —
 * more on a phone, where the header floats over the top of the note.
 */
const contextAbove = (): number => (Platform.isPhone ? 5 : 2)

/**
 * One section of the reading view as Obsidian's renderer keeps it. Not part of the published
 * API: `start` and `end` are 0-based positions in the source, `el` the rendered block.
 */
interface PreviewSection {
  start?: { line: number }
  end?: { line: number }
  el?: HTMLElement
}

/**
 * The lines a range may reach: the note's, less the blank ones at its end — a link past the end
 * lands on the last line that says something, which reading view has a block for.
 */
function lineCountOf(view: MarkdownView): number {
  const text = typeof view.data === 'string' ? view.data : view.editor.getValue()
  const lines = text.split('\n')
  let count = lines.length
  while (count > 1 && lines[count - 1].trim() === '') count--
  return count
}

/** The range selected in the editor and scrolled so its first line is in the middle. */
function selectInEditor(view: MarkdownView, range: LineRange): void {
  const { editor } = view
  const from = { line: range.from - 1, ch: 0 }
  const to = { line: range.to - 1, ch: editor.getLine(range.to - 1).length }
  editor.setSelection(from, to)
  editor.scrollIntoView({ from, to: from }, true)
  editor.focus()
}

/** How long reading view is given to render the blocks holding the range after the note opens. */
const RENDER_WAIT_MS = 1500
const RENDER_POLL_MS = 25

/**
 * Reading view's renderer as Obsidian keeps it. Not part of the published API: `applyScroll`
 * answers false, and does nothing, while the blocks above the line are not measured yet.
 */
interface PreviewRenderer {
  sections?: PreviewSection[]
  previewEl?: HTMLElement
  applyScroll?: (line: number) => boolean | void
}

function rendererOf(view: MarkdownView): PreviewRenderer | undefined {
  return (view.previewMode as unknown as { renderer?: PreviewRenderer }).renderer
}

function previewSections(view: MarkdownView): PreviewSection[] {
  return rendererOf(view)?.sections ?? []
}

/** Whether reading view has laid out the block holding `line` (0-based) yet. */
function rendered(view: MarkdownView, line: number): boolean {
  return previewSections(view).some((s) => !!s.el && !!s.end && s.end.line >= line)
}

/** Reading view scrolled to `line` (0-based); false while its renderer cannot do it yet. */
function scrollPreview(view: MarkdownView, line: number): boolean {
  const renderer = rendererOf(view)
  if (typeof renderer?.applyScroll === 'function') return renderer.applyScroll(line) !== false
  view.previewMode.applyScroll(line)
  return true
}

const pause = () => new Promise((resolve) => window.setTimeout(resolve, RENDER_POLL_MS))

/**
 * Whether `el` shows inside `scroller`. Undecidable — nothing laid out, as in a test's DOM — is
 * taken as yes, so nothing is scrolled again on a guess.
 */
function onScreen(el: HTMLElement, scroller: HTMLElement | null | undefined): boolean {
  if (!scroller) return true
  const s = scroller.getBoundingClientRect()
  if (s.height === 0) return true
  if (!el.isConnected) return false
  const b = el.getBoundingClientRect()
  return b.bottom > s.top && b.top < s.bottom
}

/**
 * For a moment after the jump the lines are looked after while the note settles. Not awaited:
 * the jump is done.
 *
 * - Brought back whenever they are no longer on screen: a note just opened is still laying itself
 *   out, and the tab's own opening — its focus, the place it last showed — can move it after the
 *   jump was made.
 * - Flashed again when they lost the flash: the editor draws the lines anew once it has measured
 *   a note just opened, and the lines it flashed are gone with the old drawing.
 */
function keepOnScreen(
  targets: () => HTMLElement[],
  scroller: () => HTMLElement | null | undefined,
  scroll: () => void
): void {
  const last = keeping
  keeping = Promise.all([last, looking(targets, scroller, scroll)]).then(() => {})
}

/** The looking-after of the last jumps, done: tests wait for it rather than leave it running. */
let keeping: Promise<void> = Promise.resolve()
export const lineFlashSettled = (): Promise<void> => keeping

async function looking(
  targets: () => HTMLElement[],
  scroller: () => HTMLElement | null | undefined,
  scroll: () => void
): Promise<void> {
  for (let waited = 0; waited < REFLASH_MS; waited += RENDER_POLL_MS) {
    await pause()
    let els = targets()
    if (!els.length) continue
    if (waited < KEEP_MS && !els.some((el) => onScreen(el, scroller()))) {
      scroll()
      els = targets()
    }
    for (const el of els) if (!el.classList.contains('abele-line-flash')) flash(el)
  }
}

/** How long after a jump the lines are held on screen while the note settles. */
const KEEP_MS = 1000
/** How long after a jump lines drawn anew get the flash back — well inside the flash itself. */
const REFLASH_MS = 1500

/**
 * Reading view scrolled to the range, and the blocks holding it flashed. A note just opened is
 * rendered a moment later, and measured a moment after that — only then will it scroll — so this
 * waits for both, briefly: a note that never renders that far is left as it is.
 */
async function flashInPreview(view: MarkdownView, range: LineRange): Promise<void> {
  const top = Math.max(0, range.from - 1 - contextAbove())
  let scrolled = false
  for (let waited = 0; waited < RENDER_WAIT_MS; waited += RENDER_POLL_MS) {
    if (rendered(view, range.from - 1) && scrollPreview(view, top)) {
      scrolled = true
      break
    }
    await pause()
  }
  if (!scrolled) scrollPreview(view, top)
  const within = () =>
    previewSections(view).filter(
      (s): s is Required<PreviewSection> =>
        !!s.el &&
        !!s.start &&
        !!s.end &&
        s.start.line <= range.to - 1 &&
        s.end.line >= range.from - 1
    )
  for (const section of within()) flash(section.el)
  keepOnScreen(
    () => within().map((s) => s.el),
    () => rendererOf(view)?.previewEl,
    () => scrollPreview(view, top)
  )
}

/** Flashes an element the way a footnote flashes when it is jumped to. */
export function flash(el: HTMLElement): void {
  el.removeClass('abele-line-flash')
  // A reflow between the two, so a second click on the same link flashes again.
  void el.offsetWidth
  el.addClass('abele-line-flash')
  window.setTimeout(() => el.removeClass('abele-line-flash'), FLASH_MS)
}

/** The part of CodeMirror's view this needs; `editor.cm` is not in the published API. */
interface EditorDom {
  contentDOM: HTMLElement
  scrollDOM?: HTMLElement
  state: { doc: { line(n: number): { from: number; to: number } } }
  posAtDOM(node: Node): number
}

/**
 * The editor scrolled so the range is in the middle, and what shows those lines flashed — each
 * line in source mode, the rendered block in live preview. The cursor is not moved into them: in
 * live preview that would turn a rendered callout back into its markdown.
 */
async function flashInEditor(view: MarkdownView, range: LineRange): Promise<void> {
  const from = { line: range.from - 1, ch: 0 }
  const scroll = () => view.editor.scrollIntoView({ from, to: { line: range.to - 1, ch: 0 } }, true)
  scroll()
  const cm = (view.editor as unknown as { cm?: EditorDom }).cm
  if (!cm) return
  const start = cm.state.doc.line(range.from).from
  const end = cm.state.doc.line(range.to).to
  const within = (): HTMLElement[] =>
    Array.from(cm.contentDOM.children).filter((el): el is HTMLElement => {
      if (!el.instanceOf(HTMLElement)) return false
      const at = cm.posAtDOM(el)
      return at >= start && at <= end
    })
  let els = within()
  // The lines are drawn once the scroll has been measured, a frame or two later.
  for (let waited = 0; !els.length && waited < RENDER_WAIT_MS; waited += RENDER_POLL_MS) {
    await pause()
    els = within()
  }
  for (const el of els) flash(el)
  keepOnScreen(within, () => cm.scrollDOM, scroll)
}

/**
 * Brings an open note to a range of its lines and flashes them, in whichever mode it is showing,
 * leaving the cursor where it was.
 */
export async function flashLines(view: MarkdownView, lines: LineRange): Promise<void> {
  // The lines win over the place the note was last left at, now and a moment after it opened.
  holdNotePlace(view)
  const range = clampRange(lines, lineCountOf(view))
  if (view.getMode() === 'preview') await flashInPreview(view, range)
  else await flashInEditor(view, range)
}

/** Brings an open note to a range of its lines, in whichever mode it is showing. */
export async function revealLines(view: MarkdownView, lines: LineRange): Promise<void> {
  holdNotePlace(view)
  const range = clampRange(lines, lineCountOf(view))
  if (view.getMode() === 'preview') await flashInPreview(view, range)
  else selectInEditor(view, range)
}

/** Opens `file` in the leaf a link click would use and brings it to `lines`. */
export async function openNoteAtLines(
  app: App,
  file: TFile,
  lines: LineRange,
  pane: PaneType | false = false
): Promise<void> {
  const leaf = workspacePane(app.workspace, pane)
  await leaf.openFile(file, { active: true })
  if (leaf.view instanceof MarkdownView) await revealLines(leaf.view, lines)
}

/**
 * The note a link to lines points at, when `href` is one and it resolves to a markdown note.
 * Null for anything else, which is then left to go wherever it always went.
 */
export function resolveLineLink(
  app: App,
  href: string,
  sourcePath: string
): { file: TFile; lines: LineRange } | null {
  const link = parseLineLink(href)
  if (!link) return null
  const file = app.metadataCache.getFirstLinkpathDest(link.linkpath, sourcePath)
  if (!(file instanceof TFile) || file.extension !== 'md') return null
  return { file, lines: link.lines }
}
