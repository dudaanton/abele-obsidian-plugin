import { createFixtureTab } from './helpers/phoneFixtureWorkspace'
/**
 * The gallery while the note around it is being worked on, in the running app.
 *
 * Generate a note and picture, place the cursor above the picture and insert a gallery. Exercise
 * edits above and below it, cursor movement, undo and redo, reading view, split panes, an external
 * file change, tab switch and window resize. After each step, every pane showing the note must
 * show the generated picture loaded at a nonzero size.
 *
 * The note lives in `Gallery editing e2e/` for the length of this file and is deleted after.
 * Pictures go to `/tmp/abele-gallery-editing/` — look at them.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { enterPhone, hasTestApi, isObsidianRunning, reloadApp } from './helpers/obsidianCli'
import { evalAsync } from './helpers/githubLive'
import { shotDir } from './helpers/shots'

const available = isObsidianRunning() && hasTestApi()
const DIR = 'Gallery editing e2e'
const NOTE = `${DIR}/Note.md`
const OTHER = `${DIR}/Other.md`
const IMG = `${DIR}/Attachments/sample-image.png`
const SHOTS = shotDir('abele-gallery-editing')

const PRELUDE = `
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const file = app.vault.getAbstractFileByPath(${JSON.stringify(NOTE)})
  const panes = () => app.workspace.getLeavesOfType('markdown').filter((l) => l.view.file?.path === ${JSON.stringify(NOTE)})
  const leaf = () => panes()[0]
  const ed = () => leaf().view.editor
  const lineOf = (prefix) => ed().getValue().split('\\n').findIndex((l) => l.startsWith(prefix))
  /** Each pane on the note: whether its gallery shows a loaded picture with a size. */
  const check = () => panes().map((l) => {
    const mode = l.view.getMode()
    // What is on screen in that mode: the editor's lines, or the rendered page. The view keeps
    // the other one around, hidden.
    const root = l.view.containerEl.querySelector(mode === 'preview' ? '.markdown-preview-view' : '.cm-content')
    const g = root.querySelector('.abele-gallery')
    g?.scrollIntoView({ block: 'nearest' })
    const imgs = Array.from(root.querySelectorAll('.abele-gallery img.abele-gallery__image')).map((i) => {
      const b = i.getBoundingClientRect()
      return i.complete && i.naturalWidth > 0 && b.width > 0 && b.height > 0
    })
    return { mode, boxes: root.querySelectorAll('.abele-gallery-widget-container, .abele-gallery-widget-container_rendered').length,
      pictures: imgs.length, ok: imgs.length === 1 && imgs.every(Boolean) }
  })
  const settle = async () => {
    const deadline = Date.now() + 5000
    let r = check()
    while (Date.now() < deadline && !(r.length && r.every((x) => x.ok))) { await wait(100); r = check() }
    return r
  }
  const shoot = async (name) => {
    try {
      require('fs').mkdirSync(${JSON.stringify(SHOTS)}, { recursive: true })
      const img = await Promise.race([require('@electron/remote').getCurrentWebContents().capturePage(), wait(8000).then(() => null)])
      if (img) require('fs').writeFileSync(${JSON.stringify(SHOTS)} + '/' + name + '.png', img.toPNG())
    } catch {}
  }
`

type Pane = { mode: string; boxes: number; pictures: number; ok: boolean }

/** Runs `action` in the app, then reports every pane showing the note. */
const step = (name: string, action: string): Pane[] =>
  evalAsync<Pane[]>(
    `(async () => {
    ${PRELUDE}
    ${action}
    await wait(300)
    const r = await settle()
    await shoot(${JSON.stringify(name)})
    return r
  })()`,
    60_000
  )

const expectShown = (panes: Pane[], count = 1) => {
  expect(panes).toHaveLength(count)
  for (const p of panes) expect(p, JSON.stringify(panes)).toMatchObject({ ok: true, pictures: 1 })
}

describe.skipIf(!available)('the gallery while the note is being edited', () => {
  beforeAll(() => {
    evalAsync(`(async () => {
      const old = app.vault.getAbstractFileByPath(${JSON.stringify(DIR)})
      if (old) await app.vault.delete(old, true)
      await app.vault.createFolder(${JSON.stringify(DIR + '/Attachments')})
      const c = document.createElement('canvas'); c.width = 320; c.height = 200
      const x = c.getContext('2d'); x.fillStyle = '#2a7ab0'; x.fillRect(0, 0, 320, 200)
      const bytes = Uint8Array.from(atob(c.toDataURL('image/png').split(',')[1]), (ch) => ch.charCodeAt(0))
      await app.vault.createBinary(${JSON.stringify(IMG)}, bytes.buffer)
      await app.vault.create(${JSON.stringify(NOTE)}, '# Note\\n\\nAbove.\\n![[' + ${JSON.stringify(IMG)} + ']]\\n\\nBelow.\\n')
      await app.vault.create(${JSON.stringify(OTHER)}, 'Other')
      const leaf = (${createFixtureTab})(app.workspace)
      await leaf.setViewState({ type: 'markdown', state: { file: ${JSON.stringify(NOTE)}, mode: 'source', source: false }, active: true })
      return { ok: true }
    })()`)
  })

  afterAll(() => {
    evalAsync(`(async () => {
      for (const l of app.workspace.getLeavesOfType('markdown'))
        if (l.view.file?.path.startsWith(${JSON.stringify(DIR + '/')})) l.detach()
      const f = app.vault.getAbstractFileByPath(${JSON.stringify(DIR)})
      if (f) await app.vault.delete(f, true)
      return { ok: true }
    })()`)
  })

  it('shows the picture once Insert Abele gallery is run above it', () => {
    expectShown(
      step(
        'insert',
        // In the note first, as a person running the command from it is: a field that still
        // had the focus (the chat's composer is a note editor too) is the active editor else.
        `app.workspace.setActiveLeaf(leaf(), { focus: true })
         ed().focus()
         ed().setCursor({ line: lineOf('![['), ch: 0 })
         app.commands.executeCommandById('abele:insert-gallery')`
      )
    )
  })

  const steps: Array<[string, string]> = [
    ['cursor away', `ed().setCursor({ line: 0, ch: 0 })`],
    [
      'type above',
      `for (let i = 0; i < 5; i++) { ed().replaceRange('y', { line: 2, ch: 0 }); await wait(40) }`,
    ],
    ['new line above', `ed().replaceRange('\\n', { line: 2, ch: 0 })`],
    ['type below', `ed().replaceRange('z', { line: ed().lineCount() - 1, ch: 0 })`],
    ['cursor on the header', `ed().setCursor({ line: lineOf('::abele'), ch: 3 })`],
    ['cursor off the header', `ed().setCursor({ line: 0, ch: 0 })`],
    ['undo', `ed().undo()`],
    ['redo', `ed().redo()`],
    [
      'reading view',
      `await leaf().setViewState({ type: 'markdown', state: { file: file.path, mode: 'preview' } })`,
    ],
    [
      'Live Preview again',
      `await leaf().setViewState({ type: 'markdown', state: { file: file.path, mode: 'source', source: false } })`,
    ],
    [
      'changed from outside, below',
      `await app.vault.process(file, (t) => t.replace('Below.', 'Below, changed.'))`,
    ],
    [
      'changed from outside, above',
      `await app.vault.process(file, (t) => t.replace('# Note', '# Note, changed'))`,
    ],
    [
      'tab away and back',
      `const o = (${createFixtureTab})(app.workspace); await o.openFile(app.vault.getAbstractFileByPath(${JSON.stringify(OTHER)})); await wait(600); app.workspace.setActiveLeaf(leaf(), { focus: true }); await wait(600); o.detach()`,
    ],
    [
      'window resize',
      `const w = require('@electron/remote').getCurrentWindow(); const [a, b] = w.getContentSize(); w.setContentSize(a - 200, b); await wait(600); w.setContentSize(a, b)`,
    ],
  ]
  for (const [name, action] of steps) {
    it(`still shows it after: ${name}`, () => expectShown(step(name, action)))
  }

  it('shows it in both panes when the note is split, and after typing in one', () => {
    expectShown(
      step('split', `const s = app.workspace.createLeafBySplit(leaf()); await s.openFile(file)`),
      2
    )
    expectShown(
      step('type in split', `panes()[1].view.editor.replaceRange('s', { line: 2, ch: 0 })`),
      2
    )
    expectShown(step('close split', `panes()[1].detach()`), 1)
  })

  for (const populated of [false, true]) {
    it(`drops files into the second ${populated ? 'populated' : 'empty'} gallery only`, () => {
      const result = evalAsync<{
        first: string
        second: string
        expectedFirst: string
      }>(`(async () => {
        ${PRELUDE}
        const first = '::abele-gallery::\\n![[' + ${JSON.stringify(IMG)} + ']]'
        const second = ${populated} ? first : '::abele-gallery::'
        const original = first + '\\n\\nBetween\\n\\n' + second + '\\n\\nEnd'
        const existing = new Set(app.vault.getFiles().map((f) => f.path))
        try {
          ed().setValue(original)
          ed().setCursor({ line: ed().lineCount() - 1, ch: 0 })
          let galleries
          const deadline = Date.now() + 5000
          do {
            await wait(100)
            galleries = leaf().view.containerEl.querySelectorAll('.cm-content .abele-gallery')
          } while (galleries.length !== 2 && Date.now() < deadline)
          if (galleries.length !== 2) throw new Error('Expected two gallery widgets')
          const bytes = await app.vault.readBinary(app.vault.getFileByPath(${JSON.stringify(IMG)}))
          const transfer = new DataTransfer()
          transfer.items.add(new File([bytes], 'sample-gallery-drop.png', { type: 'image/png' }))
          galleries[1].dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }))
          const end = Date.now() + 5000
          while (!ed().getValue().includes('sample-gallery-drop') && Date.now() < end) await wait(100)
          const text = ed().getValue()
          return { first: text.split('\\n\\nBetween')[0], second: text.split('Between\\n\\n')[1], expectedFirst: first }
        } finally {
          ed().setValue(original)
          for (const f of app.vault.getFiles()) {
            if (!existing.has(f.path) && f.basename.startsWith('sample-gallery-drop')) await app.vault.delete(f, true)
          }
        }
      })()`)
      expect(result.first).toBe(result.expectedFirst)
      expect(result.second).toContain('sample-gallery-drop')
    })
  }
  it.each(['desktop', 'phone'])(
    'imports gallery batches on %s',
    async (layout) => {
      try {
        if (layout === 'phone') await enterPhone(390, 844)
        const result = evalAsync<{
          direct: boolean
          multiple: boolean
          accept: string
          marked: boolean
          emptySearch: boolean
          emptyActions: number
          emptyAdd: boolean
          emptyCentered: boolean
          clipboardFirst: boolean
          order: string[]
        }>(
          `(async () => {
        ${PRELUDE}
        const prefix = 'sample-gallery-batch-'
        const existing = new Set(app.vault.getFiles().map(f => f.path))
        const paths = ['one', 'two', 'three', ...Array.from({ length: 33 }, (_, i) => 'extra-' + i)].map(name =>
          ${JSON.stringify(DIR + '/Attachments/')} + prefix + name + '.png')
        const bytes = await app.vault.readBinary(app.vault.getAbstractFileByPath(${JSON.stringify(IMG)}))
        const opened = leaf() || (${createFixtureTab})(app.workspace)
        await opened.setViewState({ type: 'markdown', state: { file: file.path, mode: 'source', source: false }, active: true })
        const editor = opened.view.editor
        const original = editor.getValue()
        const find = async (selector, root = document) => {
          const until = Date.now() + 5000
          let node
          while (!(node = root.querySelector(selector)) && Date.now() < until) await wait(50)
          if (!node) throw new Error('Missing ' + selector)
          return node
        }
        try {
          for (const [index, path] of paths.entries()) {
            const canvas = document.createElement('canvas')
            canvas.width = [360, 240, 180][index % 3]
            canvas.height = [180, 240, 360][index % 3]
            const ctx = canvas.getContext('2d')
            ctx.fillStyle = 'hsl(' + (index * 47 % 360) + ' 76% 43%)'
            ctx.fillRect(0, 0, canvas.width, canvas.height)
            ctx.fillStyle = 'white'
            ctx.font = 'bold 52px sans-serif'
            ctx.textAlign = 'center'
            ctx.textBaseline = 'middle'
            ctx.fillText(String(index + 1), canvas.width / 2, canvas.height / 2)
            const photo = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'))
            await app.vault.createBinary(path, await photo.arrayBuffer())
          }
          editor.setValue('::abele-gallery::\\n\\nEnd.')
          editor.setCursor({ line: 2, ch: 0 })
          const root = opened.view.containerEl
          const header = await find('.cm-content .abele-gallery__header', root)
          const gallery = header.closest('.abele-gallery')
          const device = await find('.abele-gallery__pick-device', gallery)
          const input = await find('input[type=file]', gallery)
          const actions = await find('.abele-gallery__empty-actions', gallery)
          const emptyActions = actions.querySelectorAll('.abele-obsidian-button').length
          const actionsStyle = getComputedStyle(actions)
          const emptyCentered = actionsStyle.display === 'flex' && actionsStyle.justifyContent === 'center'
            && actionsStyle.flexWrap === 'wrap' && parseFloat(actionsStyle.gap) > 0
          await shoot(${JSON.stringify(layout + '-empty')})
          let direct = false
          input.click = () => { direct = true }
          device.click()
          const directOnReturn = direct
          const transfer = new DataTransfer()
          for (const name of ['disk-two', 'disk-one'])
            transfer.items.add(new File([bytes], prefix + name + '.png', { type: 'image/png' }))
          input.files = transfer.files
          input.dispatchEvent(new Event('change', { bubbles: true }))
          const until = Date.now() + 5000
          while (!editor.getValue().includes('disk-one') && Date.now() < until) await wait(50)
          await shoot(${JSON.stringify(layout + '-header')})
          ;(await find('.cm-content .abele-gallery__pick-vault', root)).click()
          const picker = await find('.abele-gallery-picker')
          const search = await find('input', picker)
          const addButton = await find('.abele-modal__footer button.mod-cta', picker.closest('.modal'))
          const emptyAdd = addButton.disabled && addButton.textContent.trim() === 'Add'
          const type = async (value) => {
            search.value = value
            search.dispatchEvent(new Event('input', { bubbles: true }))
            await wait(100)
          }
          await type(prefix)
          const grid = await find('[role=listbox]', picker)
          const firstCell = (await find('[role=option]', grid)).title
          if (grid.scrollHeight <= grid.clientHeight) throw new Error('Fixture should scroll')
          grid.scrollTop = grid.scrollHeight
          await wait(200)
          if (Array.from(grid.querySelectorAll('[role=option]')).some(row => row.title === firstCell))
            throw new Error('The first row should have been virtualized out')
          await shoot(${JSON.stringify(layout + '-picker-scrolled')})
          await type('')
          await type(prefix)
          const thumbnailDeadline = Date.now() + 5000
          while (!picker.querySelector('img[src^="blob:"]') && Date.now() < thumbnailDeadline) await wait(50)
          await find('img[src^="blob:"]', picker)
          await shoot(${JSON.stringify(layout + '-picker-empty-selection')})
          const present = Array.from(picker.querySelectorAll('[aria-disabled=true]')).find(row => row.title.includes('disk-one'))
          present?.click()
          const marked = present?.getAttribute('aria-selected') === 'false'
            && present.querySelector('.abele-gallery-picker__existing')?.textContent.trim() === 'Added'
            && Number(getComputedStyle(present.querySelector('.abele-file-thumb')).opacity) < 1
          await type('sample-gallery-no-matches-xyz')
          const emptySearch = !picker.querySelector('[role=option]')
            && picker.querySelector('.abele-empty-state__description')?.textContent.trim() === 'No picture or video has that in its name.'
            && !picker.querySelector('.abele-empty-state__title')
          await shoot(${JSON.stringify(layout + '-picker-no-results')})
          await type(prefix)
          for (const index of [2, 0, 1]) {
            await type(paths[index].split('/').at(-1))
            const row = Array.from(picker.querySelectorAll('[role=option]')).find(row => row.title === paths[index])
            if (!row) throw new Error('Missing fixture media')
            if (${JSON.stringify(layout)} === 'desktop') {
              search.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
              row.closest('[role=listbox]').dispatchEvent(new KeyboardEvent('keydown', {
                key: ' ', code: 'Space', bubbles: true
              }))
            } else row.click()
          }
          await type(prefix)
          const populatedGrid = await find('[role=listbox]', picker)
          populatedGrid.scrollTop = populatedGrid.scrollHeight
          await wait(200)
          const chosen = Array.from(populatedGrid.querySelectorAll('[aria-selected=true]'))
          if (chosen.length !== 3 || chosen.some(row => {
            const badge = row.querySelector('.abele-gallery-picker__order')
            const icon = badge?.querySelector('.abele-obsidian-icon')
            const preview = row.querySelector('.abele-gallery-picker__preview')
            return !icon || getComputedStyle(icon).color !== getComputedStyle(badge).color
              || getComputedStyle(preview, '::after').borderTopStyle !== 'solid'
          }))
            throw new Error('Missing numbered selections')
          await shoot(${JSON.stringify(layout + '-picker-three-selected')})
          ;(await find('button.mod-cta', picker.closest('.modal').querySelector('.abele-modal__footer'))).click()
          const addedBy = Date.now() + 5000
          while (!editor.getValue().includes(paths[1]) && Date.now() < addedBy) await wait(50)
          const nextHeader = await find('.cm-content .abele-gallery__header', root)
          nextHeader.lastElementChild.click()
          const firstMenuItem = await find('.menu .menu-item .menu-item-title')
          const clipboardFirst = /clipboard/i.test(firstMenuItem.textContent)
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
          const order = Array.from(editor.getValue().matchAll(/sample-gallery-batch-([a-z-]+)\\.png/g), m => m[1])
          return { direct: directOnReturn, multiple: input.multiple, accept: input.accept, marked, emptySearch, emptyActions, emptyAdd, emptyCentered, clipboardFirst, order }
        } finally {
          editor.setValue(original)
          for (const f of app.vault.getFiles())
            if (!existing.has(f.path) && f.name.startsWith(prefix)) await app.vault.delete(f, true)
        }
      })()`,
          60_000
        )
        expect(result).toEqual({
          direct: true,
          multiple: true,
          accept: 'image/*,video/*',
          marked: true,
          emptySearch: true,
          emptyActions: 2,
          emptyAdd: true,
          emptyCentered: true,
          clipboardFirst: true,
          order: ['disk-two', 'disk-one', 'three', 'one', 'two'],
        })
      } finally {
        if (layout === 'phone') await reloadApp('app.emulateMobile(false)')
      }
    },
    120_000
  )
})
