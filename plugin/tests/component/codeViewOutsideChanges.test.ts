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
import { useVault } from '../helpers/testEnv'
import { deferred } from '../helpers/deferred'

const inspect = vi.hoisted(() => ({ read: vi.fn() }))
vi.mock('@/views/codeFileDisk', () => ({ readCodeFile: inspect.read }))

const trust = vi.hoisted(() => ({ note: vi.fn(async () => {}) }))
vi.mock('@/scripting/ScriptTrust', () => ({ noteLocalScriptWrite: trust.note }))
vi.mock('@/views/codeViewChats', () => ({ mountFileChats: () => () => {} }))
vi.mock('obsidian', async (original) => {
  const host = await original<typeof import('obsidian')>()
  const Item = host.ItemView as unknown as new (leaf: unknown) => {
    app: { vault: Vault }
    load(): void
  }
  interface Vault {
    read(file: TFile): Promise<string>
    modify(file: TFile, text: string): Promise<void>
    on(name: string, cb: (file: TFile) => void): unknown
  }
  /** What the host's own text view does of a change on disk, a merge and a save. */
  class TextFileView extends Item {
    file: TFile | null = null
    data: string | null = null
    lastSavedData: string | null = null
    dirty = false
    writing: Promise<void> | null = null
    contentEl = document.body.createDiv()
    constructor(leaf: { app: { vault: Vault } }) {
      super(leaf)
      this.app = leaf.app
    }
    addAction(icon: string, name: string, run: () => void) {
      const el = document.body.createDiv({ cls: `action-${icon}` })
      el.addEventListener('click', run)
      return el
    }
    getViewData(): string {
      return ''
    }
    setViewData(_data: string, _clear: boolean): void {}
    clear(): void {}
    async onLoadFile(file: TFile): Promise<void> {
      this.file = file
      this.app.vault.on('modify', (changed) => {
        void this.onModify(changed)
      })
      await this.loadFileInternal(file, true)
    }
    async onUnloadFile(_file: TFile): Promise<void> {
      await this.save(true)
      this.dirty = false
    }
    get saving(): boolean {
      return this.writing !== null
    }
    onModify(file: TFile): void {
      if (!this.writing && file === this.file) void this.loadFileInternal(file, false)
    }
    async loadFileInternal(_file: TFile, clear: boolean): Promise<void> {
      const disk = await this.app.vault.read(this.file!)
      const was = this.lastSavedData
      this.lastSavedData = disk
      let text = disk
      if (!clear && was) {
        if (was === disk) return
        if (this.dirty) {
          const mine = this.getViewData()
          if (mine === disk) return
          if (mine !== was) text = merged(was, mine, disk)
        }
      }
      if (this.data === text && !clear) return
      this.data = text
      this.setViewData(text, clear)
    }
    async save(clear?: boolean): Promise<void> {
      this.dirty = false
      while (this.writing) await this.writing.catch(() => {})
      const text = this.getViewData()
      const was = this.lastSavedData
      if (text === was || was === null) return
      this.data = this.lastSavedData = text
      this.writing = this.app.vault.modify(this.file!, text).catch((error) => {
        this.lastSavedData = was
        throw error
      })
      try {
        await this.writing
      } finally {
        this.writing = null
      }
      if (clear) {
        this.data = this.lastSavedData = null
        this.clear()
      }
    }
  }
  /** These tests only ever append, so mine is what was appended here after what arrived. */
  const merged = (was: string, mine: string, theirs: string) => theirs + mine.slice(was.length)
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
let read: () => Promise<string>
let write: (next: string) => Promise<void>

beforeEach(() => {
  useVault([])
  inspect.read.mockReset().mockResolvedValue({ bytes: new Uint8Array(), size: 0, binary: false })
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

async function open(content: string) {
  text = content
  changed = []
  read = async () => text
  write = async (next) => {
    text = next
  }
  file = Object.assign(new TFile(), { path: 'Scripts/sample.js', extension: 'js' })
  const app = {
    vault: {
      read: () => read(),
      modify: async (_file: TFile, next: string) => {
        await write(next)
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
/** The file written by something other than this tab. */
async function arrives(next: string) {
  text = next
  for (const tell of changed) tell(file)
  await flushPromises()
}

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
    return text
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
  await flushPromises()
  expect(text).toBe('one\ntyped')
  type(' more')
  await arrives('one\ntwo\ntyped')
  expect(shown()).toBe('one\ntwo\ntyped more')
  recorded.resolve()
  await flushPromises()
  expect(trust.note).toHaveBeenCalledExactlyOnceWith('Scripts/sample.js', 'one\ntyped')
  expect(saveShown()).toBe(true)
  await view.save()
  expect(text).toBe('one\ntwo\ntyped more')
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
  await flushPromises()
  type(' ')
  await arrives('one\ntwo\ntyped')
  recorded.resolve()
  await flushPromises()
  expect(trust.note).toHaveBeenCalledExactlyOnceWith('Scripts/sample.js', 'one\ntyped')
  type('more')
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

it.each(['binary', 'oversized', 'unreadable'])(
  'retains the dirty editor when disk becomes %s',
  async (kind) => {
    await open('initial\n')
    type('unsaved')
    const cm = editor()
    if (kind === 'unreadable') inspect.read.mockRejectedValueOnce(new Error('Unavailable'))
    else
      inspect.read.mockResolvedValueOnce({
        bytes: kind === 'binary' ? null : new Uint8Array(),
        binary: kind === 'binary',
        size: kind === 'oversized' ? 33 * 1024 * 1024 : 16,
      })
    await arrives('outside')
    expect(editor()).toBe(cm)
    expect(shown()).toBe('initial\nunsaved')
    await expect(view.save(true)).rejects.toThrow()
    expect(text).toBe('outside')
  }
)

it('waits for the host reload before delegating a background save', async () => {
  await open('initial\n')
  type('local')
  const ready = deferred<string>()
  read = () => ready.promise
  await arrives('initial\noutside\n')
  const saving = view.save()
  ready.resolve(text)
  await saving
  expect(text).toBe('initial\noutside\nlocal')
})

it('delegates concurrent save requests to the host', async () => {
  await open('initial\n')
  type('local')
  const host = Object.getPrototypeOf(CodeView.prototype) as { save(): Promise<void> }
  const save = vi.spyOn(host, 'save')
  try {
    await Promise.all([view.save(), view.save()])
    expect(save).toHaveBeenCalledTimes(2)
    expect(text).toBe('initial\nlocal')
  } finally {
    save.mockRestore()
  }
})

it('uses the host result for overlapping outside edits', async () => {
  await open('count = 1')
  editor().dispatch({ changes: { from: 8, to: 9, insert: '2' } })
  const host = view as unknown as {
    lastSavedData: string
    loadFileInternal(): Promise<void>
  }
  const load = vi.spyOn(host, 'loadFileInternal').mockImplementation(async () => {
    host.lastSavedData = 'count = 3'
    view.setViewData('count = 2', false)
  })
  await arrives('count = 3')
  expect(load).toHaveBeenCalledWith(file, false)
  expect(shown()).toBe('count = 2')
})

it('saves a 5 MiB edit through the host unload before switching files', async () => {
  const content = 'sample content!\n'.repeat(327680)
  await open(content)
  type('last line\n')
  await view.onUnloadFile(file)
  expect(text.length).toBe(content.length + 10)
  expect(text === content + 'last line\n').toBe(true)
  text = 'second file'
  view.file = Object.assign(new TFile(), { path: 'sample.txt', extension: 'txt' })
  await view.onLoadFile(view.file)
  expect(shown()).toBe('second file')
})
