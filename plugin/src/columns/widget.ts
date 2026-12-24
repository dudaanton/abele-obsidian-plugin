import { Prec, StateField } from '@codemirror/state'
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view'
import {
  MarkdownRenderer,
  MarkdownRenderChild,
  type Component,
  editorInfoField,
  editorLivePreviewField,
  type Plugin,
  type App,
} from 'obsidian'
import { quoteSourceTree, type QuoteSourceRange } from './source'
import { resolveColumnTarget } from './operations'
import { setColumnRenderOrigin } from './renderOrigin'
import { columnFlight } from './flight'

/** A renderer may finish post-processing after CodeMirror has replaced its host. */
class ColumnRenderChild extends MarkdownRenderChild {
  gone = false
  onunload(): void {
    this.gone = true
  }
  addChild<T extends Component>(child: T): T {
    if (!this.gone) return super.addChild(child)
    // Renderers allocate maps, galleries and observers before registering their child.
    // Loading then unloading also disposes resources whose onload has not run yet.
    child.load()
    child.unload()
    return child
  }
}

class ColumnWidget extends WidgetType {
  private readonly source: string
  constructor(
    private readonly app: App,
    private readonly text: string,
    readonly from: number,
    readonly to: number,
    readonly sourcePath: string
  ) {
    super()
    this.source = text.slice(from, to)
  }
  /** Only the block's own source: an edit elsewhere moves the drawn block, never redraws it. */
  eq(other: ColumnWidget): boolean {
    columnFlight?.record('widget.eq', this.text.length)
    return other.source === this.source && other.sourcePath === this.sourcePath
  }
  toDOM(view: EditorView): HTMLElement {
    columnFlight?.view('widget.toDOM.in', view)
    const host = view.dom.ownerDocument.win.createDiv({
      cls: 'cm-embed-block cm-callout abele-columns-editor-widget',
    })
    const rendered = host.createDiv({ cls: 'markdown-rendered' })
    setColumnRenderOrigin(rendered, this.text, this.from, this.to)
    const child = new ColumnRenderChild(host)
    child.load()
    lifetimes.set(host, child)
    // The ordinary renderer still supplies links, diagrams, math, embeds and post-processors.
    columnFlight?.view('widget.render.in', view)
    const rendering = MarkdownRenderer.render(
      this.app,
      this.source,
      rendered,
      this.sourcePath,
      child
    )
    columnFlight?.view('widget.render.return', view)
    if (columnFlight)
      void rendering.then(
        () => columnFlight?.view('widget.render.done', view),
        () => columnFlight?.view('widget.render.failed', view)
      )
    void rendering.catch((error: unknown) => {
      if (child.gone) return
      child.unload()
      rendered.empty()
      rendered.createEl('p', {
        text: 'Could not render columns. Open the source to edit this area.',
      })
      console.error('Abele: column rendering failed', error)
    })
    host.addEventListener(
      'click',
      (event) => {
        const input = (event.target as Element).closest<HTMLInputElement>(
          'input.task-list-item-checkbox'
        )
        if (!input || input.closest('.internal-embed')) return
        const offset = Number(input.dataset.abeleTaskAt)
        // The block may have moved since it was drawn: ask the editor where it is now.
        const start = view.posAtDOM(host)
        if (
          input.dataset.abeleTaskAt === undefined ||
          !Number.isInteger(offset) ||
          offset < 0 ||
          offset >= this.source.length ||
          view.state.sliceDoc(start, start + this.source.length) !== this.source
        )
          return
        const marker = this.source[offset]
        if (
          this.source[offset - 1] !== '[' ||
          this.source[offset + 1] !== ']' ||
          !/[ xX]/.test(marker)
        )
          return
        const at = start + offset
        event.preventDefault()
        event.stopImmediatePropagation()
        columnFlight?.view('dispatch.checkbox.in', view)
        view.dispatch({
          changes: { from: at, to: at + 1, insert: marker === ' ' ? 'x' : ' ' },
          userEvent: 'input',
        })
        columnFlight?.view('dispatch.checkbox.out', view)
      },
      true
    )
    columnFlight?.view('widget.toDOM.out', view)
    return host
  }
  updateDOM(dom: HTMLElement, view: EditorView): boolean {
    columnFlight?.view('widget.updateDOM', view)
    return super.updateDOM(dom, view)
  }
  ignoreEvent(): boolean {
    return true
  }
  destroy(host: HTMLElement): void {
    columnFlight?.record('widget.destroy.in', this.text.length)
    lifetimes.get(host)?.unload()
    lifetimes.delete(host)
    columnFlight?.record('widget.destroy.out', this.text.length)
  }
}
const lifetimes = new WeakMap<HTMLElement, ColumnRenderChild>()

interface ColumnBlocks {
  /** Every block of this text, in source order; null until live preview first needs them. */
  widgets: ColumnWidget[] | null
  decorations: DecorationSet
}

export function registerColumnWidgets(plugin: Plugin): void {
  const field = StateField.define<ColumnBlocks>({
    create: (state) => {
      columnFlight?.state('field.create', state)
      return build(state)
    },
    update: (value, tr) => {
      columnFlight?.state('field.update.in', tr.state)
      try {
        return tr.docChanged ||
          tr.selection ||
          tr.state.field(editorLivePreviewField, false) !==
            tr.startState.field(editorLivePreviewField, false)
          ? build(tr.state, tr.docChanged ? undefined : value.widgets)
          : value
      } finally {
        columnFlight?.state('field.update.out', tr.state)
      }
    },
    provide: (field) => EditorView.decorations.from(field, (value) => value.decorations),
  })
  /** The caret only decides which blocks are open as source; the text is parsed when it changes. */
  const build = (
    state: import('@codemirror/state').EditorState,
    known?: ColumnWidget[] | null
  ): ColumnBlocks => {
    columnFlight?.state('decorations.build.in', state)
    if (!state.field(editorLivePreviewField, false)) {
      columnFlight?.state('decorations.build.source', state)
      return { widgets: known ?? null, decorations: Decoration.none }
    }
    const path = state.field(editorInfoField, false)?.file?.path ?? ''
    const widgets =
      known?.every((widget) => widget.sourcePath === path) === true ? known : find(state, path)
    const result = Decoration.set(
      widgets
        .filter(
          ({ from, to }) =>
            !state.selection.ranges.some((range) => range.from <= to && range.to >= from)
        )
        .map((widget) => Decoration.replace({ block: true, widget }).range(widget.from, widget.to)),
      true
    )
    columnFlight?.state('decorations.build.out', state)
    return { widgets, decorations: result }
  }
  const find = (state: import('@codemirror/state').EditorState, path: string): ColumnWidget[] => {
    const text = state.doc.toString()
    const widgets: ColumnWidget[] = []
    // Most notes have no columns: they must not pay for a full Markdown parse on every key.
    if (!/\[!abele-columns[|\]]/i.test(text)) return widgets
    const visit = (nodes: QuoteSourceRange[]) => {
      for (const node of nodes) {
        columnFlight?.state('decorations.frame.in', state)
        const frame =
          node.callout === 'abele-columns' ? resolveColumnTarget(text, node.from, node) : null
        columnFlight?.state('decorations.frame.resolved', state)
        if (frame) widgets.push(new ColumnWidget(plugin.app, text, frame.from, frame.to, path))
        else visit(node.children)
      }
    }
    visit(quoteSourceTree(text))
    return widgets
  }
  plugin.registerEditorExtension(Prec.highest(field))
}
