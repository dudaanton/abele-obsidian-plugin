import { expect, it, vi } from 'vitest'
import { EditorState, type Extension } from '@codemirror/state'
import { EditorView, type ViewPlugin, type ViewUpdate } from '@codemirror/view'
import { editorInfoField, type Plugin } from 'obsidian'
import * as highlights from '@/reader/highlights'
import { FORMS_LINK_CLASS, registerFormsLinks } from '@/reader/vocab/formsLinks'
import { useVault } from '../helpers/testEnv'

const NOTE =
  '> [!quote|green] [[Sample.epub#cfi=/6/4|Sample]]\n> A passage.\n>\n> forms:: maja, majas\n\nText.\n'

it('looks for forms again when the note changes, not when it is scrolled', () => {
  let extension: Extension[] = []
  registerFormsLinks({
    app: useVault([]),
    registerMarkdownPostProcessor: () => {},
    registerEditorExtension: (value: Extension[]) => {
      extension = value
    },
    register: () => {},
    registerEvent: () => {},
  } as unknown as Plugin)
  const search = vi.spyOn(highlights, 'formsPlaces')
  const parent = document.body.appendChild(document.createElement('div'))
  const view = new EditorView({
    parent,
    state: EditorState.create({ doc: NOTE, extensions: [editorInfoField, extension] }),
  })
  try {
    const marks = () => view.contentDOM.querySelectorAll(`.${FORMS_LINK_CLASS}`).length
    expect(marks()).toBe(1)
    search.mockClear()
    const links = view.plugin(extension[0] as ViewPlugin<{ update(u: ViewUpdate): void }>)!
    links.update({ view, transactions: [], docChanged: false, viewportChanged: true } as never)
    expect(search).not.toHaveBeenCalled()

    view.dispatch({ changes: { from: NOTE.length, insert: NOTE } })
    expect(search).toHaveBeenCalled()
    expect(marks()).toBe(2)
  } finally {
    view.destroy()
    parent.remove()
    search.mockRestore()
  }
})
