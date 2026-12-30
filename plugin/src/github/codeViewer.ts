import { streamBLabel } from '@/i18n/streamBLabels'
import { occurrences } from './occurrences'
import { t } from '@/i18n'
import { comparisonTheme } from './comparisonTheme'
import { FIND_SKIP_ATTR } from './find/finder'
/**
 * Read-only CodeMirror editors for a file's diff and for a file at a ref.
 *
 * CodeMirror rather than a hand-drawn table: it draws only what is on screen, so a file of ten
 * thousand lines costs what twenty do, and it gives selection, copying and the same highlighting
 * the plugin's own code view uses.
 */
import {
  Annotation,
  Compartment,
  EditorState,
  RangeSetBuilder,
  type Extension,
} from '@codemirror/state'
import {
  Decoration,
  EditorView,
  GutterMarker,
  gutter,
  lineNumbers,
  keymap,
  type DecorationSet,
} from '@codemirror/view'
import { workingComparison } from './workingComparison'
import { MergeView } from '@codemirror/merge'
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { parsePatch, type DiffLine } from './patch'
import type { LineRange } from './urls'
import { codeSyntax } from '@/components/codeSyntax'
import { languageFor } from './languages'
import { lineSelection, type SelectionHooks } from './lineSelection'
import { scrollParent } from './scrollTo'
import { codeNavAddon } from './search/navAddon'
import { blameGutter, type BlameGutter } from './blameGutter'
import { fileLens, type FileLens } from '@/requests/fileLens'
import { nodeLspExtension } from '@/node/lspExtension'

export interface Viewer {
  /**
   * Where the first highlighted line starts, in viewport pixels; null when nothing is highlighted
   * or the editor is not laid out. The editor draws only what is on screen, so before the line is
   * drawn this is an estimate from its height map, which scrolling to brings the line on screen.
   */
  targetTop(): number | null | { estimate: number }
  /** Where line `n` starts, the same way. */
  lineTop(n: number): number | null | { estimate: number }
  /** The line at the top edge of the scrolling tab; null when that cannot be measured. */
  topLine(): number | null
  /**
   * The line at the top edge of the scrolling tab while that edge is inside the editor — the
   * person has scrolled into it; null when the editor starts below the edge or ends above it.
   */
  lineInView(): number | null
  /** Whether any of the lines `from`–`to` is on screen. */
  shows(from: number, to: number): boolean
  destroy(): void
}

/** A file's code view, which can be pointed at other lines of the same file without redrawing. */
export interface CodeViewer extends Viewer {
  /** Marks `range` instead, and makes its first line the one `targetTop` finds. */
  mark(range: LineRange): void
  blame(options: BlameGutter | null): void
  /** A file of requests: a send glyph at each method line, its last answer at the line's end. */
  requests(options: FileLens | null): void
  setText(text: string): void
}

export interface CodeComparison {
  original: string
  split: boolean
}

const restoredText = Annotation.define<boolean>()

class NumberMarker extends GutterMarker {
  constructor(private readonly n: string) {
    super()
  }
  eq(other: NumberMarker) {
    return other.n === this.n
  }
  toDOM() {
    return document.createTextNode(this.n)
  }
}

const readOnly: Extension[] = [EditorState.readOnly.of(true), EditorView.editable.of(false)]

function lineDecorations(state: EditorState, classOf: (line: number) => string[]): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>()
  for (let n = 1; n <= state.doc.lines; n++) {
    const classes = classOf(n)
    if (classes.length === 0) continue
    builder.add(
      state.doc.line(n).from,
      state.doc.line(n).from,
      Decoration.line({ class: classes.join(' ') })
    )
  }
  return builder.finish()
}

function mount(
  parent: HTMLElement,
  doc: string,
  extensions: Extension[],
  firstHighlighted: number | null,
  wrap = true,
  onChange?: (text: string) => void,
  comparison?: CodeComparison,
  originalExtensions: Extension[] = []
): Viewer & { view: EditorView; retarget(line: number | null): void } {
  const configured: Extension[] = [
    occurrences(),
    ...(comparison ? [comparisonTheme] : []),
    ...(comparison && !comparison.split ? workingComparison(comparison.original) : []),
    ...(onChange
      ? [
          history(),
          keymap.of([...defaultKeymap, ...historyKeymap]),
          EditorView.contentAttributes.of({
            'aria-label': t('streamB.workspaceFileEditor.753cf7'),
          }),
          EditorView.updateListener.of((update) => {
            if (
              update.docChanged &&
              !update.transactions.some((translationItem) =>
                translationItem.annotation(restoredText)
              )
            )
              onChange(update.state.doc.toString())
          }),
        ]
      : readOnly),
    ...(wrap ? [EditorView.lineWrapping] : []),
    // Obsidian makes its interface unselectable; code is there to be read and quoted, so the
    // text takes selection back wherever a viewer is placed. Line numbers stay out of a copy.
    EditorView.baseTheme({
      '.cm-content': { userSelect: 'text', WebkitUserSelect: 'text' },
      '.cm-gutters': { userSelect: 'none', WebkitUserSelect: 'none' },
    }),
    ...extensions,
    // Go to definition, for a viewer inside a tab that knows its repository.
    codeNavAddon(),
    nodeLspExtension(parent.closest<HTMLElement>('.modal-container') ?? parent.ownerDocument.body),
  ]
  const merge = comparison?.split
    ? new MergeView({
        gutter: false,
        parent,
        a: {
          doc: comparison.original,
          extensions: [
            ...readOnly,
            lineNumbers(),
            comparisonTheme,
            ...originalExtensions,
            ...(wrap ? [EditorView.lineWrapping] : []),
          ],
        },
        b: { doc, extensions: configured },
      })
    : undefined
  const view =
    merge?.b ??
    new EditorView({ parent, state: EditorState.create({ doc, extensions: configured }) })
  // Current-file Find targets the working document while editing a comparison.
  if (merge && onChange) merge.a.dom.setAttribute(FIND_SKIP_ATTR, '')
  const lineTop = (n: number | null) => {
    if (n === null || n < 1 || n > view.state.doc.lines) return null
    if (!view.dom.isConnected || view.dom.getClientRects().length === 0) return null
    const from = view.state.doc.line(n).from
    // Drawn: where it is. Not drawn yet: where the editor's height map expects it, which is
    // only as good as its guess at how the lines above it wrap.
    const drawn = from >= view.viewport.from && from <= view.viewport.to
    const rect = drawn ? view.coordsAtPos(from) : null
    if (rect) return rect.top
    // Not drawn where it is being scrolled to: the editor hears of a scroll of the tab only once
    // it has seen itself on screen, and one mounted just now — or scrolled to before it looked —
    // would go on drawing the lines it drew first, leaving the place scrolled to blank. Asked to
    // measure, it reads where the tab is scrolled and draws what is there.
    view.requestMeasure()
    return { estimate: view.documentTop + view.lineBlockAt(from).top }
  }
  /** The tab's scrolling box, in viewport pixels. */
  const box = () => {
    const container = view.dom.isConnected ? scrollParent(view.dom) : null
    return container ? container.getBoundingClientRect() : null
  }
  return {
    view,
    retarget(line) {
      firstHighlighted = line
    },
    targetTop: () => lineTop(firstHighlighted),
    lineTop,
    topLine() {
      const rect = box()
      if (!rect) return null
      const y = rect.top - view.documentTop
      if (y <= 0) return 1
      return view.state.doc.lineAt(view.lineBlockAtHeight(y).from).number
    },
    lineInView() {
      const rect = box()
      if (!rect || !view.dom.isConnected || view.dom.getClientRects().length === 0) return null
      const y = rect.top - view.documentTop
      if (y <= 0 || y >= view.contentHeight) return null
      return view.state.doc.lineAt(view.lineBlockAtHeight(y).from).number
    },
    shows(from, to) {
      const rect = box()
      const doc = view.state.doc
      if (!rect || from > doc.lines) return false
      const top = view.documentTop + view.lineBlockAt(doc.line(Math.max(1, from)).from).top
      const bottom =
        view.documentTop + view.lineBlockAt(doc.line(Math.min(doc.lines, to)).from).bottom
      return top < rect.bottom && bottom > rect.top
    },
    destroy() {
      if (merge) merge.destroy()
      else view.destroy()
    },
  }
}

const TYPE_CLASS: Record<DiffLine['type'], string> = {
  add: 'abele-github-code__line_add',
  del: 'abele-github-code__line_del',
  hunk: 'abele-github-code__line_hunk',
  note: 'abele-github-code__line_hunk',
  ctx: '',
}

/**
 * @param highlight indexes into `lines` to mark, as `linesFor` returns them
 * @param hooks what a click on a line number does; hunk headers carry no number and are skipped
 */
export function mountDiff(
  parent: HTMLElement,
  lines: DiffLine[],
  path: string,
  highlight: number[] = [],
  hooks: SelectionHooks = {},
  signs = false
): Viewer {
  const selection = lineSelection({
    ...hooks,
    initial: highlight.map((i) => i + 1),
    selectable: (n) => lines[n - 1]?.old !== undefined || lines[n - 1]?.new !== undefined,
  })
  const diff = diffParts(lines, selection.gutterHandlers, signs)

  return mount(
    parent,
    diff.doc,
    [...diff.extensions, selection.extension, ...languageFor(path), codeSyntax(path)],
    highlight.length > 0 ? Math.min(...highlight) + 1 : null
  )
}

/** A diff's text, its two columns of line numbers and the colours of its added and removed lines. */
function diffParts(
  lines: DiffLine[],
  handlers?: ReturnType<typeof lineSelection>['gutterHandlers'],
  signs = false
): { doc: string; extensions: Extension[] } {
  const widest = String(lines.reduce((max, l) => Math.max(max, l.old ?? 0, l.new ?? 0), 0)).replace(
    /\d/g,
    '0'
  )
  const numbers = (side: 'old' | 'new') =>
    gutter({
      class: `abele-github-code__gutter abele-github-code__gutter_${side}`,
      lineMarker(view, block) {
        const line = lines[view.state.doc.lineAt(block.from).number - 1]
        const n = line?.[side]
        return n === undefined ? null : new NumberMarker(String(n))
      },
      initialSpacer: () => new NumberMarker(widest),
      ...(handlers ? { domEventHandlers: handlers } : {}),
    })

  const state = EditorState.create({
    doc: lines.map((l) => (l.type === 'note' ? streamBLabel(l.text) : l.text)).join('\n'),
  })
  const decorations = lineDecorations(state, (n) =>
    [TYPE_CLASS[lines[n - 1]?.type ?? 'ctx']].filter(Boolean)
  )
  return {
    doc: state.doc.toString(),
    extensions: [
      numbers('old'),
      numbers('new'),
      ...(signs
        ? [
            gutter({
              class: 'abele-github-code__gutter_sign',
              lineMarker(view, block) {
                const type = lines[view.state.doc.lineAt(block.from).number - 1]?.type
                return type === 'add' || type === 'del'
                  ? new NumberMarker(type === 'add' ? '+' : '−')
                  : null
              },
              initialSpacer: () => new NumberMarker('+'),
            }),
          ]
        : []),
      EditorView.decorations.of(decorations),
    ],
  }
}

/**
 * A snippet kept in a note: the code, or the diff, with the numbers it had in the file. Nothing is
 * selectable and nothing wraps — a snippet is short and scrolls sideways within itself.
 */
export function mountSnippet(
  parent: HTMLElement,
  snippet: { kind: 'code' | 'diff'; text: string; lang?: string; start?: number }
): Viewer {
  const language = snippet.lang
    ? [...languageFor(`snippet.${snippet.lang}`), codeSyntax(`snippet.${snippet.lang}`)]
    : []
  if (snippet.kind === 'diff') {
    // The leading `@@` line is kept in the note for its numbers, which the gutters show: not
    // drawn. A header further down marks a gap between hunks and stays, as a separator.
    const lines = parsePatch(snippet.text)
    const diff = diffParts(lines[0]?.type === 'hunk' ? lines.slice(1) : lines)
    return mount(parent, diff.doc, [...diff.extensions, ...language], null, false)
  }
  const offset = (snippet.start ?? 1) - 1
  const numbers = lineNumbers({ formatNumber: (n) => String(n + offset) })
  return mount(parent, snippet.text, [numbers, ...language], null, false)
}

/**
 * @param range lines to mark — a link's, or with `hooks.initialBar` a selection carried over
 * @param focus the line `targetTop` finds, when it is not the first marked one
 */
export function mountCode(
  parent: HTMLElement,
  text: string,
  path: string,
  range?: LineRange,
  hooks: SelectionHooks = {},
  focus?: number,
  onChange?: (text: string) => void,
  wrap = true,
  comparison?: CodeComparison,
  lineOffset = 0
): CodeViewer {
  const lines = (r?: LineRange) => {
    const out: number[] = []
    if (r) for (let n = r.start; n <= r.end; n++) out.push(n)
    return out
  }
  const selection = lineSelection({ ...hooks, initial: lines(range) })
  const blame = new Compartment()
  const match = new Compartment()
  const lens = new Compartment()

  const viewer = mount(
    parent,
    text,
    [
      blame.of([]),
      match.of([]),
      lineNumbers({
        domEventHandlers: selection.gutterHandlers,
        formatNumber: (line) => String(line + lineOffset),
      }),
      lens.of([]),
      selection.extension,
      ...languageFor(path),
      codeSyntax(path),
    ],
    focus ?? (range ? range.start : null),
    wrap,
    onChange,
    comparison,
    [...languageFor(path), codeSyntax(path)]
  )
  const markMatch = (range?: LineRange) => {
    const doc = viewer.view.state.doc
    let marks = Decoration.none
    if (range?.match && range.start >= 1 && range.start <= doc.lines) {
      const line = doc.line(range.start)
      const from = line.from + Math.min(range.match.column, line.length)
      const to = Math.min(line.to, from + range.match.length)
      if (from < to)
        marks = Decoration.set([
          Decoration.mark({ class: 'cm-searchMatch abele-github-code__search-destination' }).range(
            from,
            to
          ),
        ])
    }
    viewer.view.dispatch({ effects: match.reconfigure(EditorView.decorations.of(marks)) })
    if (range?.match && range.start >= 1 && range.start <= doc.lines) {
      const line = doc.line(range.start)
      const anchor = line.from + Math.min(range.match.column, line.length)
      viewer.view.dispatch({
        selection: { anchor, head: Math.min(line.to, anchor + range.match.length) },
      })
    }
  }
  markMatch(range)
  return {
    ...viewer,
    setText(text) {
      if (viewer.view.state.doc.toString() !== text)
        viewer.view.dispatch({
          changes: { from: 0, to: viewer.view.state.doc.length, insert: text },
          annotations: restoredText.of(true),
        })
    },
    blame(options) {
      viewer.view.dispatch({ effects: blame.reconfigure(options ? blameGutter(options) : []) })
    },
    requests(options) {
      viewer.view.dispatch({ effects: lens.reconfigure(options ? fileLens(options) : []) })
    },
    mark(next) {
      viewer.retarget(next.start)
      selection.mark(viewer.view, lines(next))
      markMatch(next)
    },
  }
}
