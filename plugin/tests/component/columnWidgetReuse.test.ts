import { afterEach, describe, expect, it, vi } from 'vitest'
import { EditorState, type Extension } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import {
  editorInfoField,
  editorLivePreviewField,
  MarkdownRenderer,
  type MarkdownPostProcessor,
  type MarkdownPostProcessorContext,
  type Plugin,
} from 'obsidian'
import { registerColumns } from '@/columns/register'
import { changeColumns, removeColumns } from '@/columns/operations'
import { renderedColumns } from '@/columns/target'
import * as source from '@/columns/source'

vi.mock('obsidian', async (original) => {
  const api = await original<typeof import('obsidian')>()
  return {
    ...api,
    ButtonComponent: class extends api.ButtonComponent {
      setIcon() {
        return this
      }
    },
  }
})

const block = (name: string) =>
  `> [!abele-columns]\n> > [!abele-column]\n> > - [ ] [[${name} task]]\n> > - [ ] ${name} plain\n>\n> > [!abele-column]\n> > ${name} right`

const opened: (() => void)[] = []
afterEach(() => {
  opened.splice(0).forEach((close) => close())
  vi.restoreAllMocks()
})

/** The editor with the shipped post-processor, and a renderer that draws what Obsidian would. */
function open(doc: string, selection = 0) {
  let extension: Extension = []
  let process!: MarkdownPostProcessor
  registerColumns({
    app: { workspace: { on: () => ({}) } },
    registerEditorExtension: (value: Extension) => {
      extension = value
    },
    registerMarkdownPostProcessor: (value: MarkdownPostProcessor) => {
      process = value
    },
    registerDomEvent: () => {},
    registerEvent: () => {},
    addCommand: () => {},
  } as unknown as Plugin)
  const render = vi
    .spyOn(MarkdownRenderer, 'render')
    .mockImplementation(async (_app, text, el, _path, owner) => {
      const items = [...text.matchAll(/- \[(.)\] (.*)/g)]
        .map(
          (m) =>
            `<li data-task="${m[1]}"><input type="checkbox" class="task-list-item-checkbox">${m[2]}</li>`
        )
        .join('')
      const column = (body: string) =>
        `<div class="callout" data-callout="abele-column"><div class="callout-content">${body}</div></div>`
      const html = `<div class="callout" data-callout="abele-columns"><div class="callout-content">${column(`<ul>${items}</ul>`)}${column('<p>right</p>')}</div></div>`
      const drawn = new DOMParser().parseFromString(html, 'text/html')
      el.replaceChildren(...drawn.body.childNodes)
      await process(el, {
        getSectionInfo: () => null,
        addChild: (child) => owner.addChild(child),
      } as unknown as MarkdownPostProcessorContext)
    })
  const parent = document.createElement('div')
  document.body.append(parent)
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc,
      selection: { anchor: selection },
      extensions: [editorLivePreviewField.init(() => true), editorInfoField, extension],
    }),
  })
  opened.push(() => {
    view.destroy()
    parent.remove()
  })
  const hosts = () =>
    Array.from(view.contentDOM.querySelectorAll<HTMLElement>('.abele-columns-editor-widget'))
  const insert = (from: number, text: string, to = from) =>
    view.dispatch({ changes: { from, to, insert: text } })
  return { view, render, hosts, insert }
}
const press = (host: HTMLElement, index: number) =>
  host
    .querySelectorAll<HTMLElement>('input.task-list-item-checkbox')
    [index].dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))

describe('a column block while the note around it is edited', () => {
  const text = `Before.\n\n${block('Alpha')}\n\nAfter.\n`

  it('keeps its drawn element when text above or below it changes', () => {
    const { view, render, hosts, insert } = open(text)
    const [host] = hosts()
    insert(view.state.doc.length - 1, 'x')
    insert(0, 'y')
    insert(0, 'Another line.\n')
    expect(render).toHaveBeenCalledOnce()
    expect(hosts()).toEqual([host])
  })

  it.each([
    ['above', 0, 'One more line.\n\n'],
    ['below', text.length, 'One more line.\n'],
  ])('toggles the right checkbox after an edit %s it', (_where, at, added) => {
    const { view, hosts, insert } = open(text)
    insert(at, added)
    const edited = view.state.doc.toString()
    press(hosts()[0], 1)
    expect(view.state.doc.toString()).toBe(edited.replace('[ ] Alpha plain', '[x] Alpha plain'))
    press(hosts()[0], 0)
    expect(view.state.doc.toString()).toContain('- [x] [[Alpha task]]')
  })

  it('edits its own copy when an equal block above it is removed', () => {
    const same = block('Twin')
    const { view, hosts, insert } = open(`Before.\n\n${same}\n\nMiddle.\n\n${same}\n\nAfter.\n`)
    expect(hosts()).toHaveLength(2)
    press(hosts()[1], 1)
    expect(view.state.doc.toString()).toBe(
      `Before.\n\n${same}\n\nMiddle.\n\n${same.replace('[ ] Twin plain', '[x] Twin plain')}\n\nAfter.\n`
    )
    insert(0, '', `Before.\n\n${same}\n\n`.length)
    press(hosts()[0], 0)
    expect(view.state.doc.toString()).toBe(
      `Middle.\n\n${same.replaceAll('[ ]', '[x]')}\n\nAfter.\n`
    )
  })

  it('draws again when its own source changes', () => {
    const { view, render, insert } = open(text)
    insert(view.state.doc.toString().indexOf('Alpha right'), 'New ')
    expect(render).toHaveBeenCalledTimes(2)
    expect(render.mock.calls[1][1]).toContain('New Alpha right')
  })

  it('offers structural edits at its present place after an edit above it', () => {
    const { view, hosts, insert } = open(text)
    insert(0, 'One more line.\n\n')
    const now = view.state.doc.toString()
    const root = hosts()[0].querySelector<HTMLElement>('.abele-columns')!
    const record = renderedColumns(now, view.posAtDOM(root), root)
    expect(record?.from).toBe(now.indexOf('> [!abele-columns]'))
    const moved = changeColumns(now, record!, { type: 'move', index: 0, to: 1 })
    expect(moved.startsWith('One more line.\n\nBefore.\n\n> [!abele-columns')).toBe(true)
    expect(moved.indexOf('Alpha right')).toBeLessThan(moved.indexOf('Alpha plain'))
    expect(moved.endsWith('\n\nAfter.\n')).toBe(true)
    expect(removeColumns(now, record!)).not.toContain('[!abele-column')
  })

  it('refuses a structural edit once the source at its place is something else', () => {
    const { view, hosts } = open(text)
    const root = hosts()[0].querySelector<HTMLElement>('.abele-columns')!
    const at = view.posAtDOM(root)
    expect(renderedColumns(text.replace('Alpha right', 'Other right'), at, root)).toBeNull()
    expect(renderedColumns('Shift. ' + text, at, root)).toBeNull()
  })
})

it('parses the note for columns only when its text changes, and never without a column block', () => {
  const parse = vi.spyOn(source, 'quoteSourceTree')
  const plain = open('> A quote.\n\nPlain text.\n')
  plain.insert(0, 'x')
  expect(parse).not.toHaveBeenCalled()

  const { view, hosts } = open(`Before.\n\n${block('Beta')}\n\nAfter.\n`)
  const [host] = hosts()
  parse.mockClear()
  view.dispatch({ selection: { anchor: 3 } })
  expect(parse).not.toHaveBeenCalled()
  view.dispatch({ selection: { anchor: 12 } })
  expect(hosts()).toHaveLength(0)
  view.dispatch({ selection: { anchor: 0 } })
  expect(hosts()).toHaveLength(1)
  expect(hosts()[0]).not.toBe(host)
})
