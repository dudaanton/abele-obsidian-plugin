import { afterEach, describe, expect, it, vi } from 'vitest'
import { Notice, TFile } from 'obsidian'
import { openXlsx } from '@/spreadsheet/package'
import { flushPromises } from '@vue/test-utils'
import { XlsxView } from '@/spreadsheet/XlsxView'
import { useVault } from '../helpers/testEnv'
import { strToU8, zipSync } from 'fflate'
import { sampleParts, sampleXlsx, sheetXml } from '../fixtures/xlsx/sampleXlsx'

const attached: XlsxView[] = []
afterEach(async () => {
  for (const view of attached.splice(0)) {
    await view.onUnloadFile()
    view.contentEl.remove()
  }
})

async function opened(data = sampleXlsx()) {
  const app = useVault([])
  const file = await app.vault.createBinary('sample.xlsx', data.buffer as ArrayBuffer)
  const contentEl = document.createElement('div')
  document.body.append(contentEl)
  const view = Object.assign(Object.create(XlsxView.prototype) as XlsxView, {
    app,
    file,
    contentEl,
    token: 0,
    workbook: null,
    vue: null,
    sheetName: '',
    cell: 'A1',
    zoom: 1,
    saving: false,
    loadedPath: '',
  })
  attached.push(view)
  await view.onLoadFile(file)
  await flushPromises()
  const cell = (address: string) =>
    contentEl.querySelector<HTMLElement>(`button[data-cell="${address}"]`)
  const field = () => contentEl.querySelector<HTMLInputElement>('input[data-cell]')
  const press = (el: HTMLElement, key: string) =>
    el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
  const type = async (address: string, text: string) => {
    cell(address)!.click()
    press(cell(address)!, text[0])
    await flushPromises()
    field()!.value = text
    field()!.dispatchEvent(new Event('input'))
  }
  const cells = async () =>
    (await (await openXlsx(new Uint8Array(await app.vault.readBinary(file)))).sheet('Sample')).cells
  return { app, file, view, contentEl, cell, field, press, type, cells }
}
const focused = () => document.activeElement?.getAttribute('data-cell')

it.each([
  ['Enter', 'A2'],
  ['Tab', 'B1'],
])('goes on to the next cell after %s saves a changed one', async (key, next) => {
  const { view, type, field, press, cells } = await opened()
  await type('A1', '1')
  press(field()!, key)
  await vi.waitFor(async () => expect((await cells()).get('A1')?.value).toBe(1))
  await vi.waitFor(() => expect(focused()).toBe(next))
  expect(view.cell).toBe(next)
  // The next number goes straight into it.
  await vi.waitFor(() => {
    press(document.activeElement as HTMLElement, '2')
    expect(field()?.dataset.cell).toBe(next)
  })
})

it('does not take the focus from outside when a cell is saved by leaving it', async () => {
  const { type, field, cells, contentEl } = await opened()
  const outside = document.createElement('input')
  document.body.append(outside)
  await type('A1', '1')
  field()!.dispatchEvent(new FocusEvent('blur'))
  outside.focus()
  await vi.waitFor(async () => expect((await cells()).get('A1')?.value).toBe(1))
  await vi.waitFor(() => expect(contentEl.querySelector('button[data-cell="A1"]')).not.toBeNull())
  await flushPromises()
  expect(document.activeElement).toBe(outside)
  outside.remove()
})

it('keeps what is being typed in a cell when the file changes underneath', async () => {
  const { app, file, view, type, field, press, contentEl } = await opened()
  await type('A1', 'Sample words')
  const other = sampleXlsx('<row r="1"><c r="A1"><v>7</v></c></row>', '')
  await app.vault.modifyBinary(file, other.buffer as ArrayBuffer)
  expect(file).toBeInstanceOf(TFile)
  await view.onWorkbookModified(file)
  await flushPromises()
  expect(field()?.value).toBe('Sample words')

  // It cannot go over the other change: it stays in its cell with the reason above it.
  press(field()!, 'Enter')
  await vi.waitFor(() =>
    expect(contentEl.querySelector('.mod-error')?.textContent).toMatch(/changed/)
  )
  await vi.waitFor(() => expect(field()?.value).toBe('Sample words'))

  // Let go, the page shows the file as it now is.
  press(field()!, 'Escape')
  await vi.waitFor(() =>
    expect(contentEl.querySelector('button[data-cell="A1"]')?.textContent?.trim()).toBe('7')
  )
})
it('does not replace the grid for a delayed modify event with identical workbook bytes', async () => {
  const app = useVault([])
  const data = sampleXlsx()
  const file = await app.vault.createBinary('sample.xlsx', data.buffer as ArrayBuffer)
  const reload = vi.fn()
  const view = {
    app,
    file,
    workbook: await openXlsx(data),
    token: 1,
    saving: false,
    editing: false,
    loadedPath: file.path,
    onLoadFile: reload,
  }
  await XlsxView.prototype.onWorkbookModified.call(view as never, file)
  expect(reload).not.toHaveBeenCalled()
})
it('keeps the selected sheet and cell after the workbook is reloaded following an edit', async () => {
  const app = useVault([])
  const data = sampleXlsx()
  const file = await app.vault.createBinary('sample.xlsx', data.buffer as ArrayBuffer)
  const contentEl = document.createElement('div')
  const view = {
    app,
    file,
    contentEl,
    token: 0,
    workbook: null,
    vue: null,
    sheetName: 'Other',
    cell: 'A1',
    saving: false,
    onLoadFile: XlsxView.prototype.onLoadFile,
  }
  await view.onLoadFile(file)
  await flushPromises()
  expect(contentEl.querySelector('select')?.value).toBe('Other')
  expect(contentEl.querySelector('.abele-workbook-formula')?.textContent).toContain('Sample!C1*2')
  await XlsxView.prototype.onUnloadFile.call(view as never)
})

/** Holds the workbook's next write until it is let through. */
function heldWrite(app: ReturnType<typeof useVault>) {
  const write = app.vault.modifyBinary.bind(app.vault)
  let release = () => {}
  const gate = new Promise<void>((resolve) => (release = resolve))
  const spy = vi.spyOn(app.vault, 'modifyBinary').mockImplementation(async (...args) => {
    await gate
    return write(...args)
  })
  return { spy, release }
}

it('does not draw a workbook again when another took its place while it was written', async () => {
  const { app, file, view, type, field, press, cells } = await opened()
  const other = await app.vault.createBinary('other.xlsx', sampleXlsx().buffer as ArrayBuffer)
  const { spy, release } = heldWrite(app)
  await type('A1', '1')
  press(field()!, 'Enter')
  await vi.waitFor(() => expect(spy).toHaveBeenCalled())
  view.file = other
  await view.onLoadFile(other)
  const load = vi.spyOn(view, 'onLoadFile')
  release()
  await vi.waitFor(async () => expect((await cells()).get('A1')?.value).toBe(1))
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(load.mock.calls.map(([loaded]) => loaded.path)).not.toContain(file.path)
})

it('leaves the focus with a note clicked into while the saved sheet is drawn', async () => {
  const { view, type, field, press, cells, cell } = await opened()
  const outside = document.createElement('input')
  document.body.append(outside)
  await type('A1', '1')
  const load = view.onLoadFile.bind(view)
  let drawn = false
  view.onLoadFile = async (...args) => {
    outside.focus()
    await load(...args)
    drawn = true
  }
  press(field()!, 'Enter')
  await vi.waitFor(async () => expect((await cells()).get('A1')?.value).toBe(1))
  await vi.waitFor(() => expect(drawn && cell('A2')).toBeTruthy())
  await flushPromises()
  expect(document.activeElement).toBe(outside)
  outside.remove()
})

it('leaves the focus where it went when a cell is left unchanged', async () => {
  const { cell, press, field } = await opened()
  const outside = document.createElement('input')
  document.body.append(outside)
  cell('A1')!.focus()
  press(cell('A1')!, 'Enter')
  await flushPromises()
  expect(document.activeElement).toBe(field())
  outside.focus()
  await flushPromises()
  expect(field()).toBeNull()
  expect(document.activeElement).toBe(outside)
  outside.remove()
})

describe('the editor under the bar with something typed in it', () => {
  async function typedInEditor() {
    const all = await opened()
    const { contentEl } = all
    contentEl.querySelector<HTMLElement>('.abele-workbook-edit')!.click()
    await flushPromises()
    const area = () => contentEl.querySelector('textarea')
    const press = async (label: string) => {
      contentEl
        .querySelectorAll<HTMLElement>('.abele-workbook-editor button, .clickable-icon')
        .forEach((el) => {
          if (el.textContent?.trim() === label || el.getAttribute('aria-label') === label)
            el.click()
        })
      await flushPromises()
    }
    area()!.value = 'Sample title'
    area()!.dispatchEvent(new Event('input'))
    await flushPromises()
    const title = async () => (await all.cells()).get('A1')
    return { ...all, area, press, title }
  }

  it('is saved together with a format', async () => {
    const { press, title } = await typedInEditor()
    await press('Italic')
    await press('Apply formatting')
    await vi.waitFor(async () => expect((await title())?.style.italic).toBe(false))
    expect((await title())?.value).toBe('Sample title')
  })

  it('takes a chosen format along when the value is saved', async () => {
    const { press, title } = await typedInEditor()
    await press('Italic')
    await press('Save')
    await vi.waitFor(async () => expect((await title())?.value).toBe('Sample title'))
    expect((await title())?.style.italic).toBe(false)
  })

  it.each(['a recalculation', 'a new row', 'a cell written beside it'])(
    'is saved before %s',
    async (act) => {
      const { press, title, type, field, view, cells } = await typedInEditor()
      if (act === 'a recalculation') await press('Recalculate the formulas')
      else if (act === 'a new row') {
        const grid = Reflect.get(view, 'grid') as { $: { setupState: Record<string, any> } }
        void grid.$.setupState.changeRow('row_add')
      } else {
        await type('B1', '11')
        field()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      }
      await vi.waitFor(async () => expect((await title())?.value).toBe('Sample title'))
      if (act === 'a cell written beside it') expect((await cells()).get('B1')?.value).toBe(11)
    }
  )

  it('is still there when the last row is deleted under it', async () => {
    const parts = sampleParts()
    parts['xl/worksheets/sheet1.xml'] = strToU8(
      sheetXml(
        '<row r="1"><c r="A1"><v>1</v></c></row><row r="2"><c r="A2"><v>2</v></c></row>'
      ).replace('A1:D6', 'A1:A2')
    )
    parts['xl/worksheets/sheet2.xml'] = strToU8(sheetXml(''))
    const { view, contentEl, cells } = await opened(zipSync(parts))
    const address = contentEl.querySelector<HTMLInputElement>('.abele-workbook-address')!
    address.value = 'A3'
    address.dispatchEvent(new Event('input'))
    address.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
    await flushPromises()
    contentEl.querySelector<HTMLElement>('.abele-workbook-edit')!.click()
    await flushPromises()
    const area = contentEl.querySelector('textarea')!
    area.value = 'Sample title'
    area.dispatchEvent(new Event('input'))
    const grid = Reflect.get(view, 'grid') as { $: { setupState: Record<string, any> } }
    await grid.$.setupState.changeRow('row_delete')
    expect((await cells()).get('A3')?.value).toBe('Sample title')
    expect((await cells()).get('A2')).toBeUndefined()
    expect((await cells()).get('A1')?.value).toBe(1)
  })

  it('is let go, not saved, by a press on Cancel from a cell written in beside it', async () => {
    const { type, field, title, contentEl, area } = await typedInEditor()
    await type('B1', '11')
    expect(document.activeElement).toBe(field())
    const cancel = [...contentEl.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === 'Cancel'
    )!
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    if (cancel.dispatchEvent(down)) field()!.blur()
    await flushPromises()
    if (cancel.isConnected) cancel.click()
    await flushPromises()
    expect(area()).toBeNull()
    expect(field()?.value).toBe('11')
    expect((await title())?.value).toBe('Sample heading')
  })

  it('waits through a look at another sheet, and goes into the cell it was opened on', async () => {
    const { press, title, contentEl, area } = await typedInEditor()
    const sheets = contentEl.querySelector<HTMLSelectElement>('.abele-workbook-sheet')!
    sheets.value = 'Other'
    sheets.dispatchEvent(new Event('change'))
    await flushPromises()
    expect(area()?.value).toBe('Sample title')
    expect(contentEl.querySelector('.abele-workbook-editor__where')?.textContent).toBe('Sample!A1')
    await press('Save')
    await vi.waitFor(async () => expect((await title())?.value).toBe('Sample title'))
  })

  it('is saved, not started afresh, by the pencil', async () => {
    const { press, title } = await typedInEditor()
    await press('Edit this cell and its formatting')
    await vi.waitFor(async () => expect((await title())?.value).toBe('Sample title'))
  })

  it('stays open and says why when it cannot be saved with the rest', async () => {
    const { app, contentEl, area, press } = await typedInEditor()
    const type = contentEl.querySelector<HTMLSelectElement>('.abele-workbook-editor select')!
    type.value = 'number'
    type.dispatchEvent(new Event('change'))
    const write = vi.spyOn(app.vault, 'modifyBinary')
    await press('Italic')
    await press('Apply formatting')
    expect(write).not.toHaveBeenCalled()
    expect(area()?.value).toBe('Sample title')
    expect(contentEl.querySelector('.abele-workbook-status')?.textContent?.trim()).not.toBe('')
  })
})

describe('quitting with a workbook open', () => {
  const quit = async (view: XlsxView) => {
    const work: Promise<unknown>[] = []
    view.onQuit({ add: (task: () => Promise<unknown>) => void work.push(task()) } as never)
    await Promise.all(work)
  }

  it('saves the open cell and what is written in the editor under the bar', async () => {
    const { view, type, cells, contentEl } = await opened()
    contentEl.querySelector<HTMLElement>('.abele-workbook-edit')!.click()
    await flushPromises()
    const area = contentEl.querySelector('textarea')!
    area.value = 'Sample title'
    area.dispatchEvent(new Event('input'))
    await type('B1', '11')
    await quit(view)
    expect((await cells()).get('A1')?.value).toBe('Sample title')
    expect((await cells()).get('B1')?.value).toBe(11)
  })

  /** The editor on A1 with a value, a type and Italic pressed, as the app quits and stays. */
  async function quitWithEditor(kind: string, refuse = 0) {
    const all = await opened()
    const { app, view, contentEl } = all
    contentEl.querySelector<HTMLElement>('.abele-workbook-edit')!.click()
    await flushPromises()
    const area = () => contentEl.querySelector('textarea')
    area()!.value = 'Sample title'
    area()!.dispatchEvent(new Event('input'))
    const select = contentEl.querySelector<HTMLSelectElement>('.abele-workbook-editor select')!
    select.value = kind
    select.dispatchEvent(new Event('change'))
    const italic = () =>
      contentEl.querySelector<HTMLElement>('.abele-workbook-editor [aria-label="Italic"]')
    italic()!.click()
    await flushPromises()
    const real = app.vault.modifyBinary.bind(app.vault)
    let write = 0
    vi.spyOn(app.vault, 'modifyBinary').mockImplementation(async (...args) => {
      if (++write === refuse) throw new Error('Sample failure')
      return real(...args)
    })
    await quit(view)
    await flushPromises()
    const save = async () => {
      contentEl.querySelector<HTMLElement>('.abele-workbook-editor [type="submit"]')!.click()
      await vi.waitFor(() => expect(area()).toBeNull())
      return (await all.cells()).get('A1')
    }
    return { ...all, area, select, save, status: '.abele-workbook-status' }
  }

  it('keeps the editor with a value that was refused though its format was saved', async () => {
    const { area, select, save, cells, contentEl, status } = await quitWithEditor('number')
    expect((await cells()).get('A1')?.style.italic).toBe(false)
    expect(area()?.value).toBe('Sample title')
    expect(contentEl.querySelector(status)?.textContent?.trim()).not.toBe('')
    select.value = 'text'
    select.dispatchEvent(new Event('change'))
    await flushPromises()
    expect(await save()).toMatchObject({ value: 'Sample title', style: { italic: false } })
  })

  it('keeps the editor with a format that was refused though its value was saved', async () => {
    const { area, save, cells } = await quitWithEditor('text', 2)
    expect((await cells()).get('A1')).toMatchObject({
      value: 'Sample title',
      style: { italic: true },
    })
    expect(area()?.value).toBe('Sample title')
    expect(await save()).toMatchObject({ value: 'Sample title', style: { italic: false } })
  })

  it('shows what was saved once the editor kept open is closed', async () => {
    const { area, contentEl, cell } = await quitWithEditor('text', 2)
    ;[...contentEl.querySelectorAll('button')]
      .find((b) => b.textContent?.trim() === 'Cancel')!
      .click()
    await vi.waitFor(() => expect(cell('A1')?.textContent?.trim()).toBe('Sample title'))
    expect(area()).toBeNull()
  })

  it('goes on saving a workbook that stayed open', async () => {
    const { view, type, cells, field, press } = await opened()
    await type('A1', '1')
    await quit(view)
    await flushPromises()
    await type('B1', '2')
    press(field()!, 'Enter')
    await vi.waitFor(async () => expect((await cells()).get('B1')?.value).toBe(2))
    expect((await cells()).get('A1')?.value).toBe(1)
  })
})

describe('closing a workbook', () => {
  it('saves the open cell', async () => {
    const { view, type, cells, contentEl } = await opened()
    await type('A1', 'Sample words')
    await view.onUnloadFile()
    expect((await cells()).get('A1')?.value).toBe('Sample words')
    expect(contentEl.childElementCount).toBe(0)
  })

  it('waits for a cell already being saved, and does not draw it again', async () => {
    const { app, view, type, field, cells, contentEl } = await opened()
    const { spy, release } = heldWrite(app)
    await type('A1', 'Sample words')
    field()!.dispatchEvent(new FocusEvent('blur'))
    const closed = view.onUnloadFile()
    await vi.waitFor(() => expect(spy).toHaveBeenCalled())
    release()
    await closed
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect((await cells()).get('A1')?.value).toBe('Sample words')
    expect(contentEl.childElementCount).toBe(0)
    expect(view.workbook).toBeNull()
  })

  it('says so when what was typed could not be saved', async () => {
    const { app, file, view, type, cells } = await opened()
    await type('A1', 'Sample words')
    const other = sampleXlsx('<row r="1"><c r="A1"><v>7</v></c></row>', '')
    await app.vault.modifyBinary(file, other.buffer as ArrayBuffer)
    Notice.shown.length = 0
    await view.onUnloadFile()
    expect((await cells()).get('A1')?.value).toBe(7)
    expect(Notice.shown).toEqual([expect.stringMatching(/Not saved: .*changed/)])
  })

  it('saves what is written in the editor under the bar, and the cell open beside it', async () => {
    const { view, type, cells, contentEl } = await opened()
    contentEl.querySelector<HTMLElement>('.abele-workbook-edit')!.click()
    await flushPromises()
    const area = contentEl.querySelector('textarea')!
    area.value = 'Sample title'
    area.dispatchEvent(new Event('input'))
    await type('B1', '11')
    await view.onUnloadFile()
    expect((await cells()).get('A1')?.value).toBe('Sample title')
    expect((await cells()).get('B1')?.value).toBe(11)
  })

  it('writes nothing when nothing was changed', async () => {
    const { app, view, cell, press, contentEl } = await opened()
    const write = vi.spyOn(app.vault, 'modifyBinary')
    contentEl.querySelector<HTMLElement>('.abele-workbook-edit')!.click()
    press(cell('A1')!, 'Enter')
    await flushPromises()
    Notice.shown.length = 0
    await view.onUnloadFile()
    expect(write).not.toHaveBeenCalled()
    expect(Notice.shown).toEqual([])
  })
})
