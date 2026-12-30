/**
 * A script open in a code tab with text typed in it, while the file changes underneath: an agent
 * writes it, another pane saves it, a synced version arrives. The host merges such a change into
 * the tab as long as the tab says it holds unsaved text; what was typed stays unsaved, and in the
 * tab, until it is written.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { isolateHistory } from '@codemirror/commands'
import { EditorView } from '@codemirror/view'
import { Notice, TFile } from 'obsidian'
import { CodeView } from '@/views/CodeView'
import { codeEncoding, decodeCode, encodeCode, maybeBinary } from '@/views/codeFile'
import { useVault } from '../helpers/testEnv'
import { deferred } from '../helpers/deferred'

const trust = vi.hoisted(() => ({ note: vi.fn(async () => {}) }))
vi.mock('@/scripting/ScriptTrust', () => ({ noteLocalScriptWrite: trust.note }))
vi.mock('@/views/codeViewChats', () => ({ mountFileChats: () => () => {} }))
vi.mock('@/views/codeFileDisk', () => ({
  readCodeFile: async (_vault: unknown, _file: unknown, consent: boolean) => {
    const bytes = await read()
    const binary = maybeBinary(bytes)
    return { bytes: binary && !consent ? null : bytes, size: bytes.length, binary }
  },
}))
vi.mock('obsidian', async (original) => {
  const host = await original<typeof import('obsidian')>()
  const Item = host.ItemView as unknown as new (leaf: unknown) => {
    app: { vault: Vault }
    load(): void
  }
  interface Vault {
    on(name: string, cb: (file: TFile) => void): unknown
  }
  class TextFileView extends Item {
    file: TFile | null = null
    data = ''
    contentEl = document.body.createDiv()
    constructor(leaf: { app: { vault: Vault } }) {
      super(leaf)
      this.app = leaf.app
      leaf.app.vault.on('modify', (file) => this.onModify(file))
    }
    addAction(icon: string, _name: string, run: () => void) {
      const el = document.body.createDiv({ cls: `action-${icon}` })
      el.addEventListener('click', run)
      return el
    }
    onModify(_file: TFile): void {}
    async onRename(_file: TFile): Promise<void> {}
    async onUnloadFile(_file: TFile): Promise<void> {}
    async onClose(): Promise<void> {
      if (this.file) await this.onUnloadFile(this.file)
    }
  }
  class TextComponent {
    inputEl: HTMLInputElement
    constructor(parent: HTMLElement) {
      this.inputEl = parent.createEl('input')
    }
    setPlaceholder() {}
  }
  return { ...host, TextFileView, TextComponent }
})

let view: CodeView
let text: string
let file: TFile
let changed: ((file: TFile) => void)[]
let raw: Uint8Array | undefined
let read: () => Promise<Uint8Array>
let write: (next: string) => Promise<void>

beforeEach(() => {
  useVault([])
  trust.note.mockReset().mockResolvedValue(undefined)
  Object.defineProperty(HTMLElement.prototype, 'setAttr', {
    configurable: true,
    value(this: HTMLElement, name: string, value: string) {
      this.setAttribute(name, value)
    },
  })
})
afterEach(() => {
  view.clear()
  document.body.replaceChildren()
  Reflect.deleteProperty(HTMLElement.prototype, 'setAttr')
})

async function open(content: string, bytes?: Uint8Array) {
  text = content
  changed = []
  raw = bytes
  read = async () => raw ?? encodeCode(text, 'utf8')
  write = async (next) => {
    text = next
  }
  file = Object.assign(new TFile(), {
    path: 'Scripts/sample.js',
    extension: 'js',
    stat: { size: bytes?.length ?? content.length },
  })
  const app = {
    vault: {
      modifyBinary: async (_file: TFile, buffer: ArrayBuffer) => {
        const bytes = new Uint8Array(buffer)
        await write(decodeCode(bytes, codeEncoding(bytes)))
        if (raw) raw = bytes
        for (const tell of changed) tell(file)
      },
      on: (name: string, cb: (file: TFile) => void) => {
        if (name === 'modify') changed.push(cb)
        return {}
      },
      offref: () => {},
    },
  }
  const Tab = CodeView as unknown as new (leaf: unknown) => CodeView
  view = new Tab({ app })
  view.file = file
  await view.onLoadFile(file)
  await flushPromises()
}

const editor = () => EditorView.findFromDOM(document.querySelector('.cm-editor')!)!
const shown = () => editor().state.doc.toString()
const saveShown = () => document.querySelector('.action-save')!.matches(':not([style*="none"])')
const type = (words: string) =>
  editor().dispatch({
    changes: { from: editor().state.doc.length, insert: words },
    userEvent: 'input.type',
  })

it('saves a generated 5 MiB file exactly when the tab closes immediately', async () => {
  const content = 'sample content!\n'.repeat(327680)
  await open('', encodeCode(content, 'utf8'))
  expect(editor().contentDOM.classList.contains('cm-lineWrapping')).toBe(false)
  type('last line\n')
  await view.onClose()
  expect(raw?.length).toBe(content.length + 10)
  expect(raw && decodeCode(raw, 'utf8')).toBe(content + 'last line\n')
})

it('keeps unsaved text when closing fails', async () => {
  await open('initial\n')
  type('unsaved\n')
  write = async () => {
    throw new Error('Sample disk full')
  }
  await expect(view.onClose()).rejects.toThrow('Sample disk full')
  expect(shown()).toBe('initial\nunsaved\n')
  expect(Notice.shown.at(-1)).toContain('Sample disk full')
})

it('saves before the host switches the file in the same tab', async () => {
  await open('initial\n')
  type('saved before switch\n')
  await view.onUnloadFile(file)
  expect(text).toBe('initial\nsaved before switch\n')
  text = 'second file'
  view.file = Object.assign(new TFile(), { path: 'sample.txt', extension: 'txt' })
  await view.onLoadFile(view.file)
  expect(shown()).toBe('second file')
})

it('maps the caret through a clean outside edit', async () => {
  await open('first\nsecond\nthird\n')
  const cm = editor()
  cm.dispatch({ selection: { anchor: 8 } })
  cm.scrollDOM.scrollTop = 42
  const dispatch = vi.spyOn(cm, 'dispatch')
  await arrives('inserted\nfirst\nsecond\nthird\n')
  expect(editor()).toBe(cm)
  expect(cm.state.selection.main.head).toBe(17)
  expect(cm.scrollDOM.scrollTop).toBe(42)
  expect(saveShown()).toBe(false)
  expect(dispatch).toHaveBeenCalledWith(
    expect.objectContaining({ annotations: isolateHistory.of('full') })
  )
})
/** The file written by something other than this tab. */
async function arrives(next: string) {
  text = next
  for (const tell of changed) tell(file)
  await flushPromises()
}

it('preserves UTF-16 BOM and CRLF after an edit and close', async () => {
  await open('', encodeCode('one\r\n', 'utf16le'))
  type('two\n')
  await view.onUnloadFile(file)
  expect(raw).toEqual(encodeCode('one\r\ntwo\r\n', 'utf16le'))
})

it('rechecks the bytes before saving if a text file was replaced by a binary', async () => {
  await open('sample\n')
  type('unsaved')
  const binary = new Uint8Array([0x61, 0, 0x62])
  raw = binary
  await view.save()
  expect(document.querySelector('.cm-editor')).toBeNull()
  expect(document.body.textContent).toContain('This file may be binary.')
  await view.onUnloadFile(file)
  expect(raw).toBe(binary)
})

it.each([new Uint8Array([0x61, 0x00]), new Uint8Array([0xc3, 0x28])])(
  'keeps a binary preview read only through edits, rename and close',
  async (bytes) => {
    await open('', bytes)
    expect(document.querySelector('.cm-editor')).toBeNull()
    expect(document.body.textContent).toContain('This file may be binary.')
    await view.save()
    const button = [...document.querySelectorAll('button')].find((item) =>
      item.textContent?.includes('Open anyway')
    )
    button!.click()
    await flushPromises()
    expect(editor().contentDOM.getAttribute('contenteditable')).toBe('false')
    type('discarded')
    file.path = 'sample-renamed'
    await view.onRename(file)
    await view.onUnloadFile(file)
    expect(raw).toBe(bytes)
  }
)

it('takes an outside change as it is when nothing was typed', async () => {
  await open('one\n')
  await arrives('one\ntwo\n')
  await arrives('one\ntwo\nthree\n')
  expect(shown()).toBe('one\ntwo\nthree\n')
  expect(saveShown()).toBe(false)
})

it('keeps typed text through one outside change after another, and still offers Save', async () => {
  await open('one\n')
  type('typed')
  await arrives('one\ntwo\n')
  expect(shown()).toBe('one\ntwo\ntyped')
  expect(saveShown()).toBe(true)
  await arrives('one\ntwo\nthree\n')
  expect(shown()).toContain('typed')
  expect(shown()).toContain('three')
  expect(saveShown()).toBe(true)

  document.querySelector<HTMLElement>('.action-save')!.click()
  await flushPromises()
  expect(text).toContain('typed')
  expect(trust.note).toHaveBeenCalledWith('Scripts/sample.js', text)
  expect(saveShown()).toBe(false)
})

it('keeps what was typed while the file that arrived was being read', async () => {
  await open('one\n')
  const held = deferred<void>()
  read = async () => {
    await held.promise
    return encodeCode(text, 'utf8')
  }
  await arrives('one\ntwo\n')
  type('typed')
  held.resolve()
  await flushPromises()
  expect(shown()).toBe('one\ntwo\ntyped')
  expect(saveShown()).toBe(true)
})

it('keeps text typed into an empty file when the file is filled from outside', async () => {
  await open('')
  type('typed')
  await arrives('one\n')
  expect(shown()).toContain('typed')
  expect(shown()).toContain('one\n')
  expect(saveShown()).toBe(true)
})

// The step itself is not taken back here: outside the host, the history package brings a state
// package of its own, and an editor made of the two keeps no history.
it('makes an outside change a step of its own to undo, apart from words typed just before', async () => {
  await open('one\n')
  type('typed')
  const dispatch = vi.spyOn(editor(), 'dispatch')
  await arrives('one\ntwo\n')
  expect(dispatch).toHaveBeenCalledOnce()
  expect(dispatch.mock.calls[0][0]).toMatchObject({
    annotations: { type: isolateHistory, value: 'full' },
  })
})

it('keeps typed text when a change arrives while a save is being recorded', async () => {
  await open('one\n')
  type('typed')
  const recorded = deferred<void>()
  trust.note.mockImplementationOnce(() => recorded.promise)
  document.querySelector<HTMLElement>('.action-save')!.click()
  await arrives('one\ntwo\n')
  expect(shown()).toBe('one\ntwo\ntyped')
  recorded.resolve()
  await flushPromises()
  expect(text).toBe('one\ntwo\ntyped')
  expect(saveShown()).toBe(false)
})

it('still holds unsaved text after a save the disk refused', async () => {
  await open('one\n')
  type('typed')
  write = async () => {
    throw new Error('sample disk full')
  }
  await expect(view.save()).rejects.toThrow('sample disk full')
  expect(saveShown()).toBe(true)
  await arrives('one\ntwo\n')
  expect(shown()).toBe('one\ntwo\ntyped')
})

it('writes merged text on close without vouching for the part nobody here wrote or saved', async () => {
  await open('one\n')
  type('typed')
  await arrives('one\ntwo\n')
  await view.onUnloadFile(file)
  expect(text).toBe('one\ntwo\ntyped')
  expect(trust.note).not.toHaveBeenCalled()
})

it('vouches for text typed here and written on close', async () => {
  await open('one\n')
  type('typed')
  await view.onUnloadFile(file)
  expect(text).toBe('one\ntyped')
  expect(trust.note).toHaveBeenCalledWith('Scripts/sample.js', 'one\ntyped')
})

// The host saves every unsaved tab with a bare `save()` when the app quits or goes to the
// background: nobody pressed Save.
it('writes merged text when the app goes to the background without vouching for it', async () => {
  await open('one\n')
  type('typed')
  await arrives('one\ntwo\n')
  await view.save()
  expect(text).toBe('one\ntwo\ntyped')
  expect(saveShown()).toBe(false)
  expect(trust.note).not.toHaveBeenCalled()
})

it('vouches for text typed here and written when the app goes to the background', async () => {
  await open('one\n')
  type('typed')
  await view.save()
  expect(trust.note).toHaveBeenCalledWith('Scripts/sample.js', 'one\ntyped')
})

it('does not vouch for merged text at a later background save, until Save is pressed', async () => {
  await open('one\n')
  type('typed')
  await arrives('one\ntwo\n')
  await view.save()
  type(' more')
  await view.save()
  expect(text).toBe('one\ntwo\ntyped more')
  expect(trust.note).not.toHaveBeenCalled()

  type(' still')
  document.querySelector<HTMLElement>('.action-save')!.click()
  await flushPromises()
  expect(trust.note).toHaveBeenCalledExactlyOnceWith('Scripts/sample.js', text)

  type(' own')
  await view.save()
  expect(trust.note).toHaveBeenLastCalledWith('Scripts/sample.js', text)
  expect(trust.note).toHaveBeenCalledTimes(2)
})

it('does not vouch for merged text after another change replaced it in a saved tab', async () => {
  await open('one\n')
  type('typed')
  await arrives('one\ntwo\n')
  await view.save()
  await arrives('one\ntwo\ntyped\nthree\n')
  type('own')
  await view.save()
  expect(text).toBe('one\ntwo\ntyped\nthree\nown')
  expect(trust.note).not.toHaveBeenCalled()
})

it('does not take Save for an answer about a change that arrived after it was pressed', async () => {
  await open('one\n')
  type('typed')
  const recorded = deferred<void>()
  trust.note.mockImplementationOnce(() => recorded.promise)
  document.querySelector<HTMLElement>('.action-save')!.click()
  await arrives('one\ntwo\n')
  recorded.resolve()
  await flushPromises()
  expect(trust.note).toHaveBeenCalledExactlyOnceWith('Scripts/sample.js', 'one\ntyped')
  type(' more')
  await view.save()
  expect(text).toBe('one\ntwo\ntyped more')
  expect(trust.note).toHaveBeenCalledOnce()
})

it('vouches for merged text saved with the keyboard', async () => {
  await open('one\n')
  type('typed')
  await arrives('one\ntwo\n')
  const press = (key: { ctrlKey?: boolean; metaKey?: boolean }) =>
    editor().contentDOM.dispatchEvent(
      new KeyboardEvent('keydown', { key: 's', bubbles: true, cancelable: true, ...key })
    )
  if (press({ ctrlKey: true })) press({ metaKey: true })
  await flushPromises()
  expect(text).toBe('one\ntwo\ntyped')
  expect(trust.note).toHaveBeenCalledWith('Scripts/sample.js', text)
})

it('saves the text though it could not be recorded as written here, and says so once', async () => {
  await open('one\n')
  Notice.shown.length = 0
  trust.note.mockRejectedValue(new Error('Sample storage is full'))
  type('typed')
  await view.save()
  expect(text).toBe('one\ntyped')
  expect(saveShown()).toBe(false)
  type(' more')
  await view.save()
  expect(text).toBe('one\ntyped more')
  expect(Notice.shown).toEqual([expect.stringMatching(/saved, but .* confirm/)])
})

it('says why when Save was pressed and the file refused the text', async () => {
  await open('one\n')
  Notice.shown.length = 0
  write = async () => {
    throw new Error('Sample refusal')
  }
  type('typed')
  document.querySelector<HTMLElement>('.action-save')!.click()
  await flushPromises()
  expect(Notice.shown).toEqual(['Not saved: Sample refusal'])
  expect(saveShown()).toBe(true)
})
