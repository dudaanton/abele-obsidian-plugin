import { trackMigration } from '../helpers/migrateView'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EditorState, type Extension } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { Scope, type App } from 'obsidian'
import {
  createEmbeddedEditor,
  resetEmbeddedEditorCache,
  type EmbeddedEditor,
} from '@/editor/embeddedEditor'

let field: EmbeddedEditor | null = null
afterEach(() => {
  field?.destroy()
  field = null
  document.body.replaceChildren()
  resetEmbeddedEditorCache()
})
class NoteEditor {
  editor: { cm: EditorView; focus(): void }
  scope = new Scope()
  constructor(
    _app: App,
    host: HTMLElement,
    public owner: unknown
  ) {
    const cm = new EditorView({
      parent: host,
      state: EditorState.create({ extensions: this.buildLocalExtensions() }),
    })
    this.editor = { cm, focus: () => cm.focus() }
  }
  buildLocalExtensions(): Extension[] {
    return []
  }
  set(value: string) {
    this.editor.cm.dispatch({
      changes: { from: 0, to: this.editor.cm.state.doc.length, insert: value },
    })
  }
  get() {
    return this.editor.cm.state.doc.toString()
  }
  onUpdate() {}
  unload() {
    this.editor.cm.destroy()
  }
}
function open() {
  const workspace = {
    activeEditor: null as { editor: { cm: EditorView } } | null,
    on: vi.fn(),
    offref: vi.fn(),
  }
  const app = {
    workspace,
    keymap: { pushScope: vi.fn(), popScope: vi.fn() },
    mobileToolbar: { update: vi.fn() },
    embedRegistry: {
      embedByExtension: {
        md: () => ({
          editable: false,
          showEditor() {},
          editMode: Object.create(Object.create(NoteEditor.prototype)),
          unload() {},
        }),
      },
    },
  } as unknown as App
  const host = document.createElement('div')
  document.body.append(host)
  field = createEmbeddedEditor(app, host, { value: 'sample words', onSubmit() {} })
  field!.focus()
  return { workspace, owner: workspace.activeEditor, host }
}
describe('embedded editor toolbar ownership', () => {
  it('moves toolbar presses to the new document and releases them on teardown', () => {
    const frame = document.createElement('iframe')
    document.body.append(frame)
    const win = frame.contentWindow!
    const added = vi.spyOn(win.document, 'addEventListener')
    const removed = vi.spyOn(win.document, 'removeEventListener')
    const migration = trackMigration()
    try {
      const { host } = open()
      migration.move(host, win)
      const press = added.mock.calls.find(([type]) => type === 'pointerdown')
      expect(press).toBeDefined()
      field?.destroy()
      field = null
      expect(removed).toHaveBeenCalledWith('pointerdown', press![1], true)
    } finally {
      migration.restore()
      vi.restoreAllMocks()
      frame.remove()
    }
  })
  it('reclaims a still-focused field when the workspace cleared its active editor before a toolbar press', () => {
    const m = open()
    m.workspace.activeEditor = null
    const toolbar = document.createElement('div')
    toolbar.className = 'mobile-toolbar'
    document.body.append(toolbar)
    toolbar.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }))
    expect(m.workspace.activeEditor).toBe(m.owner)
  })
  it('does not cancel touch pointers, so WebKit can deliver the toolbar click', async () => {
    const m = open()
    const toolbar = document.createElement('div')
    toolbar.className = 'mobile-toolbar'
    const action = document.createElement('button')
    toolbar.append(action)
    document.body.append(toolbar)
    const touch = new PointerEvent('pointerdown', {
      bubbles: true,
      cancelable: true,
      pointerType: 'touch',
    })
    action.dispatchEvent(touch)
    expect(touch.defaultPrevented).toBe(false)
    field!.contentEl.blur()
    expect(m.workspace.activeEditor).toBe(m.owner)
    action.click()
    await Promise.resolve()
    expect(m.workspace.activeEditor).toBeNull()
  })
  it('keeps formatting on the field through a toolbar-induced blur, then releases normal blur', async () => {
    const m = open()
    expect(m.owner).not.toBeNull()
    const toolbar = document.createElement('div')
    toolbar.className = 'mobile-toolbar'
    const bold = document.createElement('button')
    toolbar.append(bold)
    document.body.append(toolbar)
    let target: unknown
    bold.addEventListener('click', () => {
      target = m.workspace.activeEditor
      const cm = m.workspace.activeEditor!.editor.cm
      cm.dispatch({ changes: { from: 0, to: cm.state.doc.length, insert: '**sample words**' } })
      cm.focus()
    })
    const press = new PointerEvent('pointerdown', { bubbles: true, cancelable: true })
    bold.dispatchEvent(press)
    expect(press.defaultPrevented).toBe(true)
    field!.contentEl.blur()
    bold.click()
    await Promise.resolve()
    expect(target).toBe(m.owner)
    expect(field!.get()).toBe('**sample words**')
    field!.contentEl.blur()
    expect(m.workspace.activeEditor).toBeNull()
  })
  it('lets a cancelled toolbar press release a field that no longer has focus', async () => {
    const m = open()
    const toolbar = document.createElement('div')
    toolbar.className = 'mobile-toolbar'
    document.body.append(toolbar)
    toolbar.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    field!.contentEl.blur()
    toolbar.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true }))
    await Promise.resolve()
    expect(m.workspace.activeEditor).toBeNull()
  })
})
