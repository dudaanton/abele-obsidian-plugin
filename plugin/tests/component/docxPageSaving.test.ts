import { afterEach, expect, it, vi } from 'vitest'
import { nextTick, shallowReactive } from 'vue'
import { DocxView } from '@/word/DocxView'
import { useVault } from '../helpers/testEnv'
import { paragraph, sampleBody, sampleDocx, SAMPLE_IMAGE } from '../fixtures/docx/sampleDocx'
import { WordPicturePicker } from '@/word/WordPicturePicker'
import type { WordEdit } from '@/word/edit'
import { Modal, Notice, Platform, type TFile } from 'obsidian'
import { openDocx } from '@/word/package'

const views: DocxView[] = []
afterEach(async () => {
  for (const view of views.splice(0)) {
    await view.onUnloadFile()
    view.contentEl.remove()
  }
  vi.restoreAllMocks()
})

async function opened(body = paragraph('Sample original')) {
  const app = useVault([])
  const file = await app.vault.createBinary(
    'sample-page.docx',
    sampleDocx(body).buffer as ArrayBuffer
  )
  const state = shallowReactive({ model: { blocks: [], styles: [] }, save: { state: 'idle' } })
  const view = Object.assign(Object.create(DocxView.prototype) as DocxView, {
    app,
    file,
    contentEl: document.createElement('div'),
    token: 0,
    paragraph: 1,
    editing: false,
    saving: false,
    externalChange: false,
    document: null,
    vue: null,
    state,
    pending: Promise.resolve(),
    abort: new AbortController(),
  })
  views.push(view)
  await view.onLoadFile(file)
  const edit = (edit: WordEdit) =>
    (view as unknown as { enqueue(edit: WordEdit): Promise<void> }).enqueue(edit)
  return { app, file, view, state, edit }
}

it('mounts the accepted page and serializes typing then formatting through the real save path', async () => {
  const { app, file, view, edit } = await opened()
  expect(view.contentEl.querySelector('.abele-word-page')).not.toBeNull()
  expect(view.contentEl.querySelector('iframe')).toBeNull()
  const text = edit({
    operation: 'replace',
    paragraph: 1,
    old_text: 'original',
    new_text: 'edited',
  })
  const format = edit({
    operation: 'format',
    paragraph: 1,
    from: 0,
    to: 6,
    format: 'italic',
    enabled: true,
  })
  await Promise.all([text, format])
  expect(view.document?.paragraphs[0].text).toBe('Sample edited')
  expect(view.document?.xml.get('word/document.xml')).toContain('<w:i')
  expect(new Uint8Array(await app.vault.readBinary(file))).toEqual(view.document?.original)
})

it('rejects an external revision instead of overwriting it and leaves an error on the page', async () => {
  const { app, file, view, state, edit } = await opened()
  const changed = sampleDocx(paragraph('Sample competing change'))
  await app.vault.modifyBinary(file, changed.buffer as ArrayBuffer)
  await expect(edit({ operation: 'insert', paragraph: 1, text: ' draft' })).rejects.toThrow(
    /changed/
  )
  expect(state.save.state).toBe('failed')
  expect(new Uint8Array(await app.vault.readBinary(file))).toEqual(changed)
  expect(view.document?.paragraphs[0].text).toBe('Sample original')
})

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

const bodyText = async (app: ReturnType<typeof useVault>, file: TFile) =>
  (await openDocx(new Uint8Array(await app.vault.readBinary(file)))).paragraphs[0].text

async function type(view: DocxView, text: string) {
  document.body.append(view.contentEl)
  view.contentEl.querySelector<HTMLElement>('.abele-word-line__text')!.click()
  await flush()
  const field = view.contentEl.querySelector<HTMLTextAreaElement>('textarea')!
  field.value = text
  field.dispatchEvent(new Event('input'))
}

it('saves what is typed in an open paragraph when the file is closed', async () => {
  const { app, file, view } = await opened()
  await type(view, 'Sample original draft')
  await view.onUnloadFile()
  expect(await bodyText(app, file)).toBe('Sample original draft')
  expect(view.contentEl.childElementCount).toBe(0)
})

/** Presses Enter at a place in the open paragraph; the page has drawn what it draws by then. */
async function enter(view: DocxView, at: number) {
  const field = view.contentEl.querySelector<HTMLTextAreaElement>('textarea')!
  field.setSelectionRange(at, at)
  field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  await nextTick()
  await nextTick()
}
function write(text: string) {
  const field = document.activeElement as HTMLTextAreaElement
  expect(field.tagName).toBe('TEXTAREA')
  field.setRangeText(text, field.selectionStart, field.selectionEnd, 'end')
  field.dispatchEvent(new Event('input'))
}
const allText = async (app: ReturnType<typeof useVault>, file: TFile) =>
  (await openDocx(new Uint8Array(await app.vault.readBinary(file)))).paragraphs
    .filter((p) => p.part === 'word/document.xml')
    .map((p) => p.text)

it('writes on into the paragraph Enter made, through the real save', async () => {
  const { app, file, view } = await opened(paragraph('One two') + paragraph('Tail'))
  await type(view, 'One two')
  await enter(view, 4)
  write('first ')
  await vi.waitFor(() =>
    expect(view.contentEl.querySelector('[data-paragraph="2"] textarea')).not.toBeNull()
  )
  await flush()
  write('and ')
  await view.onUnloadFile()
  expect(await allText(app, file)).toEqual(['One ', 'first and two', 'Tail'])
})

it.each([0, 4, 7])(
  'keeps what was typed after Enter at %i when the file is closed at once',
  async (at) => {
    const { app, file, view } = await opened(paragraph('One two') + paragraph('Tail'))
    await type(view, 'One two')
    await enter(view, at)
    write('first\nsecond ')
    await view.onUnloadFile()
    expect(await allText(app, file)).toEqual([
      'One two'.slice(0, at),
      'first',
      `second ${'One two'.slice(at)}`,
      'Tail',
    ])
  }
)

it('saves work queued before the document is closed and rejects work that comes after', async () => {
  const { app, file, view, edit } = await opened()
  const pending = edit({ operation: 'insert', paragraph: 1, text: ' draft' })
  await view.onUnloadFile()
  await pending
  expect(await bodyText(app, file)).toBe('Sample original draft')
  const write = vi.spyOn(app.vault, 'modifyBinary')
  await expect(edit({ operation: 'insert', paragraph: 1, text: ' late' })).rejects.toThrow(
    /no longer open/
  )
  expect(write).not.toHaveBeenCalled()
  expect(file.path).toBe('sample-page.docx')
})

it('does not write over an outside change on closing, and says the text was not saved', async () => {
  const { app, file, view } = await opened()
  await type(view, 'Sample original draft')
  const changed = sampleDocx(paragraph('Sample competing change'))
  await app.vault.modifyBinary(file, changed.buffer as ArrayBuffer)
  Object.assign(view, { externalChange: true })
  Notice.shown.length = 0
  await view.onUnloadFile()
  expect(await bodyText(app, file)).toBe('Sample competing change')
  expect(Notice.shown).toEqual([expect.stringMatching(/Not saved: .*changed/)])
})

/** Obsidian quitting: it waits for what the views ask it to. */
async function quit(view: DocxView) {
  const work: Promise<unknown>[] = []
  view.onQuit({ add: (task: () => Promise<unknown>) => void work.push(task()) } as never)
  await Promise.all(work)
}

it('saves what is typed in an open paragraph when the app quits', async () => {
  const { app, file, view } = await opened()
  await type(view, 'Sample original draft')
  await quit(view)
  expect(await bodyText(app, file)).toBe('Sample original draft')
})

it('goes on saving a page that stayed open though the app was about to quit', async () => {
  const { app, file, view, edit } = await opened()
  await type(view, 'Sample original draft')
  await quit(view)
  await edit({ operation: 'insert', paragraph: 1, text: ' more' })
  expect(await bodyText(app, file)).toBe('Sample original draft more')
  const changed = sampleDocx(paragraph('Sample outside change'))
  await app.vault.modifyBinary(file, changed.buffer as ArrayBuffer)
  await view.onDocumentModified(file)
  expect(view.document?.paragraphs[0].text).toBe('Sample outside change')
})

it('keeps words that could not be saved on quitting when the app stays after all', async () => {
  const { app, file, view, mend } = await twoFailed()
  await quit(view)
  mend()
  await view.onUnloadFile()
  expect(await texts(app, file)).toEqual(['Sample one, changed', 'Sample two, changed'])
})

/** Presses Enter at the end of the second paragraph, types a line and quits with the split still on
 *  its way; `writes` tells which of the writes from then on go through, the rest are refused. */
async function quitWithLine(...writes: boolean[]) {
  const env = await opened(paragraph('First') + paragraph('Second') + paragraph('Third'))
  const { app, view } = env
  document.body.append(view.contentEl)
  const real = app.vault.modifyBinary.bind(app.vault)
  const spy = vi
    .spyOn(app.vault, 'modifyBinary')
    .mockImplementation(async (...args) =>
      writes.shift() ? real(...args) : Promise.reject(new Error('Sample failure'))
    )
  view.contentEl.querySelector<HTMLElement>('[data-paragraph="2"] .abele-word-line__text')!.click()
  await flush()
  await enter(view, 6)
  write(' typed line')
  await quit(view)
  await flush()
  const field = view.contentEl.querySelector('textarea')
  spy.mockImplementation(real)
  return { ...env, field }
}

it('gives the line typed after Enter back to the page when the app stays after all', async () => {
  const { app, file, view, field } = await quitWithLine()
  expect(field?.value).toBe('Second typed line')
  await view.onUnloadFile()
  expect(await texts(app, file)).toEqual(['First', 'Second typed line', 'Third'])
})

it('gives the line back to its own paragraph when that one was made on quitting', async () => {
  const { app, file, view, field } = await quitWithLine(false, true)
  expect(field?.value).toBe(' typed line')
  await view.onUnloadFile()
  expect(await texts(app, file)).toEqual(['First', 'Second', ' typed line', 'Third'])
})

it('gives words back to their paragraph when another before it was parted on quitting', async () => {
  const { app, file, view, state } = await opened(
    paragraph('First') + paragraph('Second') + paragraph('Third')
  )
  document.body.append(view.contentEl)
  const real = app.vault.modifyBinary.bind(app.vault)
  let refusing = 9
  const spy = vi
    .spyOn(app.vault, 'modifyBinary')
    .mockImplementation(async (...args) =>
      refusing-- > 0 ? Promise.reject(new Error('Sample failure')) : real(...args)
    )
  const press = async (number: number) => {
    view.contentEl
      .querySelector<HTMLElement>(`[data-paragraph="${number}"] .abele-word-line__text`)!
      .click()
    await flush()
  }
  await press(3)
  write(' typed')
  closeField(view)
  await vi.waitFor(() => expect(state.save.state).toBe('failed'))
  await flush()
  closeField(view)
  await flush()
  await press(1)
  await enter(view, 5)
  write('line')
  // The split under way, then the third paragraph twice; the first goes through after that.
  refusing = 3
  await quit(view)
  spy.mockImplementation(real)
  expect(await texts(app, file)).toEqual(['First', 'line', 'Second', 'Third'])
  await view.onUnloadFile()
  expect(await texts(app, file)).toEqual(['First', 'line', 'Second', 'Third typed'])
})

it('writes nothing on closing a page nothing was typed in', async () => {
  const { app, view } = await opened()
  const write = vi.spyOn(app.vault, 'modifyBinary')
  await type(view, 'Sample original')
  await view.onUnloadFile()
  expect(write).not.toHaveBeenCalled()
})

it('keeps the page when the file is only told to have changed after its own save', async () => {
  const { app, file, view, edit } = await opened()
  await type(view, 'Sample original')
  await edit({ operation: 'insert', paragraph: 1, text: ' draft' })
  const page = view.contentEl.querySelector('.abele-word-page')
  Object.assign(view, { externalChange: true })
  view.contentEl
    .querySelector('textarea')!
    .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  await flush()
  await flush()
  expect(view.contentEl.querySelector('.abele-word-page')).toBe(page)
  await view.onDocumentModified(file)
  expect(view.contentEl.querySelector('.abele-word-page')).toBe(page)

  const changed = sampleDocx(paragraph('Sample other words'))
  await app.vault.modifyBinary(file, changed.buffer as ArrayBuffer)
  await view.onDocumentModified(file)
  expect(view.contentEl.querySelector('.abele-word-page')).not.toBe(page)
  expect(view.document?.paragraphs[0].text).toBe('Sample other words')
})

type Dialogs = {
  advanced(paragraph: number, picture?: boolean): Promise<void>
  askLink(edit: Omit<WordEdit, 'url'>): Promise<void>
  pickImage(paragraph: number): void
}
const dialogs = (view: DocxView) => view as unknown as Dialogs
const modal = () => document.querySelector<HTMLElement>('.modal')
const button = (label: string) =>
  document.querySelector<HTMLButtonElement>(`.modal [aria-label="${label}"]`)

it('asks for a link on the words chosen on the page and links exactly those', async () => {
  const { view } = await opened()
  await dialogs(view).askLink({ operation: 'link', paragraph: 1, from: 0, to: 6 })
  await vi.waitFor(() => expect(modal()?.textContent).toContain('On «Sample»'))
  const field = document.querySelector<HTMLInputElement>('.modal input[aria-label="Link address"]')!
  field.value = 'https://example.com/sample'
  field.dispatchEvent(new Event('input'))
  await flush()
  button('Link the words to this address')!.click()
  await vi.waitFor(() =>
    expect(view.document?.xml.get('word/document.xml')).toContain('<w:hyperlink')
  )
  expect(modal()).toBeNull()
  const xml = view.document!.xml.get('word/document.xml')!
  const linked = xml.slice(xml.indexOf('<w:hyperlink'), xml.indexOf('</w:hyperlink>'))
  expect(linked).toContain('Sample')
  expect(linked).not.toContain('original')
})

it('closes the link window on Cancel without writing', async () => {
  const { app, view } = await opened()
  const write = vi.spyOn(app.vault, 'modifyBinary')
  await dialogs(view).askLink({ operation: 'link', paragraph: 1, from: 0, to: 6 })
  await vi.waitFor(() => expect(button('Close without linking')).not.toBeNull())
  button('Close without linking')!.click()
  await flush()
  expect(modal()).toBeNull()
  expect(write).not.toHaveBeenCalled()
})

it('opens what the ribbon has no room for as rows, and joins a paragraph with the next', async () => {
  const { view } = await opened(paragraph('Sample first') + paragraph('Sample second'))
  const title = vi.spyOn(Modal.prototype, 'setTitle')
  await dialogs(view).advanced(1)
  await vi.waitFor(() => expect(modal()?.textContent).toContain('Join with the next paragraph'))
  expect(title).toHaveBeenLastCalledWith('Paragraph 1')
  expect(document.querySelector('.abele-word-editor')).toBeNull()
  button('Join the next paragraph onto this one')!.click()
  const body = () => view.document?.paragraphs.filter((p) => p.part === 'word/document.xml')
  await vi.waitFor(() => expect(body()).toHaveLength(1))
  expect(body()?.[0].text).toBe('Sample firstSample second')
  expect(modal()).toBeNull()
})

it('resizes a chosen picture in proportion and keeps its window open', async () => {
  const { view } = await opened(sampleBody)
  const title = vi.spyOn(Modal.prototype, 'setTitle')
  const number = view.document!.images[0].paragraph
  await dialogs(view).advanced(number, true)
  await vi.waitFor(() => expect(title).toHaveBeenLastCalledWith('Picture'))
  const width = document.querySelector<HTMLInputElement>(
    '.modal input[aria-label="Width in pixels"]'
  )!
  const height = document.querySelector<HTMLInputElement>(
    '.modal input[aria-label="Height in pixels"]'
  )!
  expect([width.value, height.value]).toEqual(['100', '100'])
  width.value = '50'
  width.dispatchEvent(new Event('input'))
  await flush()
  expect(height.value).toBe('50')
  width.dispatchEvent(new Event('change'))
  width.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
  await vi.waitFor(() =>
    expect(view.document?.xml.get('word/document.xml')).toContain('cx="476250" cy="476250"')
  )
  expect(modal()).not.toBeNull()
})

it('puts a picture from the vault in at its own size, offering only what Word can hold', async () => {
  const { app, view } = await opened()
  await app.vault.createBinary('Attachments/sample-image.png', SAMPLE_IMAGE.buffer as ArrayBuffer)
  await app.vault.create('Attachments/sample-drawing.svg', '<svg/>')
  await app.vault.create('Notes/sample-note.md', 'Sample')
  const open = vi.spyOn(WordPicturePicker.prototype, 'open').mockImplementation(() => {})
  dialogs(view).pickImage(1)
  const picker = open.mock.contexts[0] as WordPicturePicker | undefined
  expect(picker).toBeDefined()
  expect(picker!.getSuggestions('').map((f) => f.path)).toEqual(['Attachments/sample-image.png'])
  picker!.selectSuggestion({ path: 'Attachments/sample-image.png' }, new KeyboardEvent('keydown'))
  await vi.waitFor(() => expect(view.document?.images).toHaveLength(1))
  // The invented picture is 16 pixels square: 16 × 9525 EMU.
  expect(view.document?.xml.get('word/document.xml')).toContain('cx="152400" cy="152400"')
})

it('opens the same rows read only on a phone without enabling document writes', async () => {
  const prior = Platform.isMobile
  Platform.isMobile = true
  try {
    const { app, view } = await opened(paragraph('Sample first') + paragraph('Sample second'))
    const write = vi.spyOn(app.vault, 'modifyBinary')
    await dialogs(view).advanced(1)
    await vi.waitFor(() => expect(modal()?.textContent).toContain('Read only'))
    expect(document.querySelector('.abele-word-editor')).toBeNull()
    expect(
      document.querySelectorAll(
        '.modal input,.modal select,.modal textarea,.modal button:not(.modal-close-button)'
      )
    ).toHaveLength(0)
    await view.onUnloadFile()
    expect(modal()).toBeNull()
    expect(write).not.toHaveBeenCalled()
  } finally {
    Platform.isMobile = prior
  }
})

/** The body's paragraphs as the file now holds them. */
const texts = async (app: ReturnType<typeof useVault>, file: TFile) =>
  (await openDocx(new Uint8Array(await app.vault.readBinary(file)))).paragraphs
    .filter((p) => p.part === 'word/document.xml')
    .map((p) => p.text)

it('puts an edit into the paragraph it was made in while a split is being saved', async () => {
  const { app, file, edit } = await opened(
    paragraph('Sample first') + paragraph('Sample second') + paragraph('Sample third')
  )
  await Promise.all([
    edit({ operation: 'paragraph_split', paragraph: 1, offset: 6 }),
    edit({ operation: 'insert', paragraph: 3, offset: 0, text: 'The ' }),
    edit({ operation: 'paragraph_delete', paragraph: 2 }),
    edit({ operation: 'insert', paragraph: 3, offset: 16, text: ' too' }),
  ])
  expect(await texts(app, file)).toEqual(['Sample', ' first', 'The Sample third too'])
})

it('refuses an edit in a paragraph another edit took away', async () => {
  const { app, file, edit, state } = await opened(paragraph('Same') + paragraph('Same'))
  const removed = edit({ operation: 'paragraph_delete', paragraph: 1 })
  const late = edit({ operation: 'insert', paragraph: 1, offset: 4, text: ' late' })
  await removed
  await expect(late).rejects.toThrow(/paragraph/)
  expect(state.save.state).toBe('failed')
  expect(await texts(app, file)).toEqual(['Same'])
})

it('asks about the paragraph pressed, wherever a queued edit moves it', async () => {
  const { app, file, view, edit } = await opened(paragraph('Sample one') + paragraph('Sample two'))
  const split = edit({ operation: 'paragraph_split', paragraph: 1, offset: 6 })
  await dialogs(view).askLink({ operation: 'link', paragraph: 2, from: 7, to: 10 })
  await split
  await vi.waitFor(() => expect(modal()?.textContent).toContain('On «two»'))
  const field = document.querySelector<HTMLInputElement>('.modal input[aria-label="Link address"]')!
  field.value = 'https://example.com/sample'
  field.dispatchEvent(new Event('input'))
  await flush()
  button('Link the words to this address')!.click()
  await vi.waitFor(async () => {
    const doc = await openDocx(new Uint8Array(await app.vault.readBinary(file)))
    expect(doc.links.map((link) => link.paragraph)).toEqual([3])
  })
})

it('puts a picked picture after the paragraph it was asked for', async () => {
  const { app, view, edit } = await opened(paragraph('Sample one') + paragraph('Sample two'))
  await app.vault.createBinary('sample-image.png', SAMPLE_IMAGE.buffer as ArrayBuffer)
  const open = vi.spyOn(WordPicturePicker.prototype, 'open').mockImplementation(() => {})
  const split = edit({ operation: 'paragraph_split', paragraph: 1, offset: 6 })
  dialogs(view).pickImage(2)
  await split
  const picker = open.mock.contexts[0] as WordPicturePicker
  picker.selectSuggestion({ path: 'sample-image.png' }, new KeyboardEvent('keydown'))
  await vi.waitFor(() => expect(view.document?.images[0]?.paragraph).toBe(3))
})

it('does not put a picked picture into a document opened since', async () => {
  const { app, file, view } = await opened()
  await app.vault.createBinary('sample-image.png', SAMPLE_IMAGE.buffer as ArrayBuffer)
  const open = vi.spyOn(WordPicturePicker.prototype, 'open').mockImplementation(() => {})
  dialogs(view).pickImage(1)
  await view.onLoadFile(file)
  const write = vi.spyOn(app.vault, 'modifyBinary')
  Notice.shown.length = 0
  const picker = open.mock.contexts[0] as WordPicturePicker
  picker.selectSuggestion({ path: 'sample-image.png' }, new KeyboardEvent('keydown'))
  await vi.waitFor(() => expect(Notice.shown).toHaveLength(1))
  expect(write).not.toHaveBeenCalled()
})

/** Types into two paragraphs one after another while every write fails. */
async function twoFailed() {
  const env = await opened(paragraph('Sample one') + paragraph('Sample two'))
  const { app, view, state } = env
  document.body.append(view.contentEl)
  const write = app.vault.modifyBinary.bind(app.vault)
  const spy = vi.spyOn(app.vault, 'modifyBinary').mockRejectedValue(new Error('Sample failure'))
  const line = (number: number) =>
    view.contentEl.querySelector<HTMLElement>(`[data-paragraph="${number}"] .abele-word-line__text`)
  const field = () => view.contentEl.querySelector<HTMLTextAreaElement>('textarea')
  const put = async (text: string) => {
    field()!.value = text
    field()!.dispatchEvent(new Event('input'))
    await flush()
  }
  line(1)!.click()
  await flush()
  await put('Sample one, changed')
  line(2)!.click()
  await flush()
  await put('Sample two, changed')
  field()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  await vi.waitFor(() => expect(state.save.state).toBe('failed'))
  await flush()
  await flush()
  Notice.shown.length = 0
  const mend = () => spy.mockImplementation(write)
  return { ...env, line, field, put, spy, mend }
}

it('saves every unsaved paragraph when the document closes, not only the one shown', async () => {
  const { app, file, view, mend } = await twoFailed()
  mend()
  await view.onUnloadFile()
  expect(await texts(app, file)).toEqual(['Sample one, changed', 'Sample two, changed'])
  expect(Notice.shown).toEqual([])
})

it('says so when an unsaved paragraph still cannot be saved on closing', async () => {
  const { app, file, view } = await twoFailed()
  await view.onUnloadFile()
  expect(await texts(app, file)).toEqual(['Sample one', 'Sample two'])
  expect(Notice.shown).toEqual([expect.stringMatching(/Not saved: .*Sample failure/)])
})

it('leaves out a draft that was put back to what the file holds', async () => {
  const { app, file, view, put, mend } = await twoFailed()
  await put('Sample one')
  mend()
  await view.onUnloadFile()
  expect(await texts(app, file)).toEqual(['Sample one', 'Sample two, changed'])
})

it('saves an unsaved paragraph when it is opened again after another one was saved', async () => {
  const { app, file, line, field, put, state, mend } = await twoFailed()
  mend()
  field()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  await vi.waitFor(() => expect(state.save.state).toBe('saved'))
  await flush()
  line(2)!.click()
  await flush()
  expect(field()!.value).toBe('Sample two, changed')
  await put('Sample two, changed twice')
  field()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  await vi.waitFor(async () =>
    expect(await texts(app, file)).toEqual(['Sample one, changed', 'Sample two, changed twice'])
  )
})

it('does not read the document anew over paragraphs that are not saved yet', async () => {
  const { app, file, view, put, spy, mend } = await twoFailed()
  await put('Sample one')
  mend()
  const changed = sampleDocx(paragraph('Sample one') + paragraph('Sample outside change'))
  await app.vault.modifyBinary(file, changed.buffer as ArrayBuffer)
  spy.mockClear()
  Object.assign(view, { editing: false })
  await view.onDocumentModified(file)
  Notice.shown.length = 0
  await view.onUnloadFile()
  expect(await texts(app, file)).toEqual(['Sample one', 'Sample outside change'])
  expect(Notice.shown).toEqual([expect.stringMatching(/Not saved: .*changed/)])
})

it('says so when a change the page keeps nothing of fails on closing, and saves the words', async () => {
  const { app, file, view, edit } = await opened()
  await type(view, 'Sample original draft')
  const real = app.vault.modifyBinary.bind(app.vault)
  vi.spyOn(app.vault, 'modifyBinary')
    .mockImplementationOnce(async () => {
      throw new Error('Sample failure')
    })
    .mockImplementation(real)
  Notice.shown.length = 0
  void edit({ operation: 'paragraph_add', paragraph: 1, text: '' }).catch(() => {})
  await view.onUnloadFile()
  expect(await texts(app, file)).toEqual(['Sample original draft'])
  expect(Notice.shown).toEqual(['Not saved: Sample failure'])
})

const again = (view: DocxView) =>
  [...view.contentEl.querySelectorAll('button')].find((b) => b.textContent === 'Read again')
const closeField = (view: DocxView) =>
  view.contentEl
    .querySelector('textarea')!
    .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
/** Three paragraphs, the first typed in, while another program writes the file. */
async function changedUnderfoot(body: string) {
  const env = await opened(paragraph('First') + paragraph('Second') + paragraph('Third'))
  await type(env.view, 'First, typed here')
  await env.app.vault.modifyBinary(env.file, sampleDocx(body).buffer as ArrayBuffer)
  closeField(env.view)
  await vi.waitFor(() => expect(env.state.save.state).toBe('failed'))
  await flush()
  Notice.shown.length = 0
  return env
}

it('reads a document changed outside again with the words typed here, and goes on saving', async () => {
  const { app, file, view, state, edit } = await changedUnderfoot(
    paragraph('New start') + paragraph('First') + paragraph('Second') + paragraph('Third outside')
  )
  again(view)!.click()
  await vi.waitFor(() => expect(state.save.state).toBe('saved'))
  expect(await texts(app, file)).toEqual([
    'New start',
    'First, typed here',
    'Second',
    'Third outside',
  ])
  expect(again(view)).toBeUndefined()
  await edit({ operation: 'insert', paragraph: 3, text: ' later' })
  expect((await texts(app, file))[2]).toBe('Second later')
  expect(Notice.shown).toEqual([])
})

/** A press as it is made: it takes the focus unless the control keeps it, and lands on what is
 *  still there when it ends. */
async function pressAgain(view: DocxView, by: 'mouse' | 'tap' | 'keyboard') {
  const button = again(view)!
  const field = view.contentEl.querySelector('textarea')!
  expect(document.activeElement).toBe(field)
  if (by === 'tap') {
    const point = { identifier: 1, clientX: 5, clientY: 5 }
    const touch = (type: string, touches: unknown[]) =>
      button.dispatchEvent(
        Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
          touches,
          changedTouches: [point],
        })
      )
    touch('touchstart', [point])
    touch('touchend', [])
    return
  }
  if (by === 'mouse') {
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    if (button.dispatchEvent(down)) button.focus()
    expect(document.activeElement).toBe(field)
  } else button.focus()
  await nextTick()
  if (button.isConnected) button.click()
}

it.each(['mouse', 'tap', 'keyboard'] as const)(
  'reads the document again from the open field by %s',
  async (by) => {
    const { app, file, view, state } = await changedUnderfoot(
      paragraph('First') + paragraph('Second') + paragraph('Third outside')
    )
    await pressAgain(view, by)
    await vi.waitFor(() => expect(state.save.state).toBe('saved'))
    expect(await texts(app, file)).toEqual(['First, typed here', 'Second', 'Third outside'])
    await vi.waitFor(() => expect(again(view)).toBeUndefined())
  }
)

it('shows typed words to be copied when their paragraph changed outside too', async () => {
  const { app, file, view } = await changedUnderfoot(
    paragraph('First, by others') + paragraph('Second') + paragraph('Third')
  )
  document.querySelectorAll('.notice').forEach((el) => el.remove())
  again(view)!.click()
  await vi.waitFor(() =>
    expect(document.querySelector('.notice')?.textContent).toContain('First, typed here')
  )
  expect(document.querySelector('.notice button')?.textContent).toBe('Copy')
  expect(view.contentEl.textContent).toContain('First, by others')
  expect((await texts(app, file))[0]).toBe('First, by others')
})

it('keeps the page and its words when the changed document cannot be read', async () => {
  const { app, file, view, state } = await changedUnderfoot(paragraph('First'))
  await app.vault.modifyBinary(file, new Uint8Array([1, 2, 3]).buffer)
  again(view)!.click()
  await flush()
  await flush()
  expect(state.save.state).toBe('failed')
  expect(view.contentEl.querySelector('textarea')?.value).toBe('First, typed here')
  expect(again(view)).toBeDefined()
})

it('offers no reading again when only the write failed', async () => {
  const { view } = await twoFailed()
  expect(again(view)).toBeUndefined()
})

it('counts an edit as saved when the file has it and only reading it back failed', async () => {
  const { app, file, state, edit } = await opened()
  const read = app.vault.readBinary.bind(app.vault)
  const write = app.vault.modifyBinary.bind(app.vault)
  vi.spyOn(app.vault, 'modifyBinary').mockImplementationOnce(async (...args) => {
    await write(...args)
    vi.spyOn(app.vault, 'readBinary')
      .mockRejectedValueOnce(new Error('Sample read failure'))
      .mockImplementation(read)
  })
  await edit({ operation: 'insert', paragraph: 1, text: ' one' })
  expect(state.save.state).toBe('saved')
  await edit({ operation: 'insert', paragraph: 1, text: ' two' })
  expect(await bodyText(app, file)).toBe('Sample original one two')
})
