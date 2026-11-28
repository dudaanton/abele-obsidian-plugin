import { afterEach, describe, expect, it, vi } from 'vitest'
import { EditorState } from '@codemirror/state'
import { EditorView, type DecorationSet, type WidgetType } from '@codemirror/view'
import {
  Component,
  MarkdownRenderer,
  editorLivePreviewField,
  editorInfoField,
  type Plugin,
} from 'obsidian'
import { registerColumnWidgets } from '@/columns/widget'
import { COLUMN_CONTENT, columnContentNote } from '../fixtures/columns/content'

afterEach(() => vi.restoreAllMocks())
function widget(doc = columnContentNote('Sample body')) {
  let extension: any
  registerColumnWidgets({
    app: {},
    registerEditorExtension: (value: unknown) => {
      extension = value
    },
  } as Plugin)
  const state = EditorState.create({
    doc,
    selection: { anchor: 0 },
    extensions: [editorLivePreviewField.init(() => true), editorInfoField, extension],
  })
  let result: WidgetType | null = null
  for (const set of state.facet(EditorView.decorations)) {
    if (typeof set !== 'function')
      (set as DecorationSet).between(0, state.doc.length, (_from, _to, decoration) => {
        result = decoration.spec.widget
      })
  }
  expect(result).not.toBeNull()
  return { widget: result!, state }
}
describe('column widget render lifetime', () => {
  it('opens source when the caret enters a rendered column', () => {
    const { state } = widget()
    const next = state.update({
      selection: { anchor: state.doc.toString().indexOf('Sample body') },
    }).state
    let count = 0
    for (const set of next.facet(EditorView.decorations)) {
      if (typeof set !== 'function')
        (set as DecorationSet).between(0, next.doc.length, () => {
          count++
        })
    }
    expect(count).toBe(0)
  })
  it.each(['gallery', 'diagrams', 'maps', 'charts'])(
    'opens %s source after repeated replacement',
    (name) => {
      const sample = COLUMN_CONTENT.find((item) => item.name === name)!
      const original = columnContentNote(sample.body)
      let extension: unknown
      registerColumnWidgets({
        app: {},
        registerEditorExtension: (value: unknown) => {
          extension = value
        },
      } as Plugin)
      vi.spyOn(MarkdownRenderer, 'render').mockImplementation(async (_app, _text, host) => {
        const frame = document.createElement('div')
        frame.className = 'abele-columns'
        host.append(frame)
      })
      const parent = document.createElement('div')
      document.body.append(parent)
      const view = new EditorView({
        parent,
        state: EditorState.create({
          doc: original,
          selection: { anchor: original.length },
          extensions: [editorLivePreviewField.init(() => true), editorInfoField, extension as any],
        }),
      })
      try {
        for (let index = 0; index < 3; index++) {
          view.dispatch({
            changes: {
              from: 0,
              to: view.state.doc.length,
              insert: original + '\nSample revision ' + index,
            },
          })
        }
        view.dispatch({ selection: { anchor: view.state.doc.line(5).from + 6 } })
        expect(view.contentDOM.querySelector('.abele-columns')).toBeNull()
      } finally {
        view.destroy()
        parent.remove()
      }
    }
  )
  it('unloads present and asynchronously arriving render children on replacement', async () => {
    const { widget: w, state } = widget()
    let finish!: () => void
    let owner!: Component
    const disposed = vi.fn()
    class Resource extends Component {
      onunload() {
        disposed()
      }
    }
    vi.spyOn(MarkdownRenderer, 'render').mockImplementation(
      async (_app, _text, _el, _path, child) => {
        owner = child as Component
        owner.addChild(new Resource())
        await new Promise<void>((resolve) => {
          finish = resolve
        })
        owner.addChild(new Resource())
      }
    )
    const host = w.toDOM({ dom: document.createElement('div'), state } as EditorView)
    w.destroy(host)
    expect(disposed).toHaveBeenCalledTimes(1)
    finish()
    await Promise.resolve()
    await Promise.resolve()
    expect(disposed).toHaveBeenCalledTimes(2)
  })
  it('owns rejected async rendering without leaving an unhandled rejection', async () => {
    const { widget: w, state } = widget()
    const warning = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(MarkdownRenderer, 'render').mockRejectedValue(new Error('sample render failure'))
    const host = w.toDOM({ dom: document.createElement('div'), state } as EditorView)
    await Promise.resolve()
    await Promise.resolve()
    expect(host.textContent).toContain('Could not render columns')
    w.destroy(host)
    warning.mockRestore()
  })
})
