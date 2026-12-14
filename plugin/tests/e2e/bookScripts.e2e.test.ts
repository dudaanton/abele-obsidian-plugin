import { createFixtureTab } from './helpers/phoneFixtureWorkspace'
/**
 * Scripts run on words in a book, and notes linking into a book marked in it, in the running app.
 *
 * With the rich book and the plain PDF and a scripts folder of the run's own (all written for the
 * run and removed after it):
 *
 * - a script whose header says `@book` has an action in the selection menu; chosen on selected
 *   words it runs with `book` — the words, their sentence, a link to the place — and its
 *   `selection` parameter filled, and here makes a card note holding the link;
 * - the words the card links to are marked (a dotted underline) and a tap on them opens the card;
 *   a second note linking to the same place makes the tap a menu of both; deleting the notes
 *   takes the mark away;
 * - "Run a script…" lists every script;
 * - the book menu: a pin in that list puts a script in More without running it, before the
 *   book header's; the menu runs the one tapped, in an
 *   EPUB and in a PDF;
 * - in a PDF the same card is marked over the page, and a tap opens it;
 * - on a phone (390×844, `emulateMobile`) the bar with the More button is one row, pictured to
 *   `/tmp/abele-phone/book-scripts-bar.png`; so are the folded button, its menu, the list with its
 *   pins and the book menu's settings, none reaching past the screen's edge.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import {
  evalJson,
  evalRaw,
  hasTestApi,
  isObsidianRunning,
  phoneEntry,
  reloadApp,
} from './helpers/obsidianCli'
import { evalAsync } from './helpers/githubLive'
import { buildRichEpub } from '../fixtures/books/richBook'
import { buildPlainPdf } from '../fixtures/books/pdfFixture'
import { shotDir } from './helpers/shots'
import { WAIT_PRELUDE } from './helpers/wait'
import { SCRIPT_FIXTURE, type ScriptFixtureSnapshot } from './helpers/scriptFixture'

const available = isObsidianRunning() && hasTestApi()
const DIR = 'Abele reader scripts e2e'
const BOOK = `${DIR}/rich.epub`
const PDF = `${DIR}/plain.pdf`
const SCRIPTS = `${DIR}/Scripts`
const CARDS = `${DIR}/Cards`
const SHOTS = shotDir('abele-phone')

const SCRIPT = `// @name E2E word card
// @description Makes a card for the words, linking back to the book
// @icon languages
// @book
// @param word string "Word" selection
const path = ${JSON.stringify(CARDS)} + '/' + params.word.replace(/[^\\p{L}\\p{N} ]/gu, '') + '.md'
await create(path, '**' + params.word + '**\\n\\n> ' + book.sentence + '\\n> — ' + book.link + '\\n\\n' + book.title + ' / ' + book.chapter + '\\n')
return path`

/** Plain scripts for the book menu: each says what it was given. */
const ECHO = (n: string) => `// @name E2E echo ${n}
// @param w string "W" selection
return '${n} ' + params.w`
const ECHOES = ['one', 'two', 'three']

// Through the tier's own reload, so phone emulation stays this window's alone.
const reload = async (how: string): Promise<void> => {
  await reloadApp(how)
}
const setWindowSize = async (width: number, height: number): Promise<void> => {
  evalRaw(
    `(() => { require('@electron/remote').getCurrentWindow().setContentSize(${width}, ${height}); return 'ok' })()`,
    30_000
  )
  const sized = evalAsync<boolean>(`(async () => {
    ${WAIT_PRELUDE}
    return !!(await until(() => innerWidth === ${width} && innerHeight === ${height}))
  })()`)
  if (!sized) throw new Error('The window did not reach its requested size')
}

const PRELUDE = `
  ${WAIT_PRELUDE}
  const pinSaved = async (pin) => {
    // Settings mutate before their async save publishes to the reader. The pin acknowledges
    // that save only afterwards; a fixed sleep can open the reader's previous menu.
    if (!(await until(() => pin.getAttribute('data-place') === 'setting')))
      throw Error('The script pin was not saved and published')
  }
  const open = async (path) => {
    const old = app.workspace.getLeavesOfType('abele-book')
    let main = null
    app.workspace.iterateRootLeaves((l) => { if (!main) main = l })
    if (main) app.workspace.setActiveLeaf(main, { focus: false })
    let leaf
    try { leaf = (${createFixtureTab})(app.workspace) } catch { leaf = main ?? app.workspace.createLeafInParent(app.workspace.rootSplit, 0) }
    await Promise.race([
      leaf.setViewState({ type: 'abele-book', state: { file: path }, active: true }),
      wait(15000),
    ])
    for (const l of old) if (l !== leaf) l.detach()
    if (!(await until(() => {
      const view = leaf.view
      const doc = view?.engine?.renderer?.getContents()[0]?.doc
      const frame = doc?.defaultView?.frameElement?.getBoundingClientRect()
      return view?.model?.status === 'ready' && view.reading &&
        frame?.width > 0 && frame?.height > 0 && doc.body.getBoundingClientRect().height > 0
    }, 15000))) throw Error('The script page did not draw')
    return { leaf, view: leaf.view }
  }
  const moreItems = async (bar) => {
    const previousMenus = [...document.querySelectorAll('.menu')]
    bar.querySelector('.abele-book-selection__more').click()
    const items = await until(() => {
      const rows = [...document.querySelectorAll('.menu .menu-item')]
        .filter(row => !previousMenus.includes(row.closest('.menu')))
      return rows.length ? rows : null
    }, 3000)
    if (!items) throw Error('The selection menu did not open')
    return items
  }
  const selectedBar = async (view) => {
    const bar = await until(() => {
      const el = view.contentEl.querySelector('.abele-book-selection')
      return view.model.selection && !view.model.selecting && el?.getBoundingClientRect().height > 0 ? el : null
    }, 3000)
    if (!bar) throw Error('The PDF script selection bar did not appear')
    return bar
  }
  const menuChoice = async (bar, title) => {
    const item = (await moreItems(bar)).find(row => row.querySelector('.menu-item-title')?.textContent.trim() === title)
    if (!item) throw Error('Missing selection action: ' + title)
    return item
  }
  const closeMenu = () => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  const docOf = (view) => view.engine.renderer.getContents()[0].doc
  const paragraph = (doc) => [...doc.querySelectorAll('p')].find((x) => x.textContent.length > 40)
  const closePanel = async (view) => {
    view.model.panel = false
    if (!(await until(() => !view.contentEl.querySelector('.abele-book-reader__panel'))))
      throw Error('The book contents panel did not close')
  }
  const chapterStart = async (view, chapter) => {
    await view.engine.goTo(view.model.toc[chapter].href)
    if (!(await until(() => docOf(view).querySelector('h1')?.textContent === 'Chapter ' + (chapter + 1) &&
      view.engine.renderer.page === 1 && paragraph(docOf(view))?.getBoundingClientRect().height > 0)))
      throw Error('The requested script chapter did not open at its start')
  }
  const selectIn = async (view, chapter, from, to) => {
    await chapterStart(view, chapter)
    const doc = docOf(view)
    const p = paragraph(doc)
    const range = doc.createRange(); range.setStart(p.firstChild, from); range.setEnd(p.firstChild, to)
    doc.getSelection().removeAllRanges(); doc.getSelection().addRange(range)
    if (!(await until(() => view.model.selection?.text === range.toString() && !view.model.selecting &&
      view.contentEl.querySelector('.abele-book-selection')?.getBoundingClientRect().height > 0, 3000)))
      throw Error('The script selection bar did not appear')
    return range
  }
  const tapOn = (range) => {
    const doc = range.startContainer.ownerDocument
    const r = range.getClientRects()[0]
    const x = r.left + r.width / 2, y = r.top + r.height / 2
    doc.elementFromPoint(x, y)?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: doc.defaultView, clientX: x, clientY: y }))
  }
  const read = async (path) => {
    const f = app.vault.getAbstractFileByPath(path)
    return f ? app.vault.read(f) : ''
  }
  const marks = (view) => view.engine.renderer.getContents()[0]?.overlayer?.element?.querySelectorAll('.abele-link-mark').length ?? 0
  const bookLeaf = () => app.workspace.getLeavesOfType('abele-book')[0]
  const closeOthers = () => {
    for (const l of app.workspace.getLeavesOfType('markdown')) l.detach()
  }
`

const run = <T>(body: string, timeout = 90_000): T =>
  evalAsync<T>(
    `(async () => { ${PRELUDE}
      try { ${body} } catch (e) { return { error: String((e && e.stack) || e) } }
    })()`,
    timeout
  )

describe.skipIf(!available)('scripts on words in a book, and notes linking into it', () => {
  let saved: { scripts?: ScriptFixtureSnapshot; reader?: unknown; native?: boolean | null } = {}
  let size: [number, number] = [0, 0]
  let card = ''

  beforeAll(() => {
    const files = {
      'rich.epub': Buffer.from(buildRichEpub()).toString('base64'),
      'plain.pdf': Buffer.from(buildPlainPdf()).toString('base64'),
    }
    size = evalJson<[number, number]>(
      `require('@electron/remote').getCurrentWindow().getContentSize()`
    )
    saved = evalAsync(
      `(async () => { ${SCRIPT_FIXTURE}; return { scripts: await saveScriptFixture(), reader: window.__abeleTest.AbeleConfig.getInstance().reader, native: app.vault.getConfig('nativeMenus') ?? null } })()`
    )
    evalRaw(
      `(async () => {
        ${SCRIPT_FIXTURE}
        const old = app.vault.getAbstractFileByPath(${JSON.stringify(DIR)})
        if (old) await app.vault.delete(old, true)
        await app.vault.createFolder(${JSON.stringify(DIR)})
        await app.vault.createFolder(${JSON.stringify(SCRIPTS)})
        for (const [name, data] of Object.entries(${JSON.stringify(files)})) {
          const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
          await app.vault.createBinary(${JSON.stringify(DIR)} + '/' + name, bytes.buffer)
        }
        await app.vault.create(${JSON.stringify(`${SCRIPTS}/card.js`)}, ${JSON.stringify(SCRIPT)})
        for (const n of ${JSON.stringify(ECHOES)}) {
          const code = ${JSON.stringify(ECHO('@@'))}.split('@@').join(n)
          await app.vault.create(${JSON.stringify(SCRIPTS)} + '/echo-' + n + '.js', code)
        }
        const config = window.__abeleTest.AbeleConfig.getInstance()
        config.reader = { ...config.reader, flow: 'paginated', pdfLayout: 'paginated', selectionScripts: [] }
        await enableScriptFixture(${JSON.stringify(SCRIPTS)})
        await approveScriptFixture(${JSON.stringify(`${SCRIPTS}/card.js`)}, ${JSON.stringify(SCRIPT)})
        for (const n of ${JSON.stringify(ECHOES)}) {
          const code = ${JSON.stringify(ECHO('@@'))}.split('@@').join(n)
          await approveScriptFixture(${JSON.stringify(SCRIPTS)} + '/echo-' + n + '.js', code)
        }
        // A menu drawn by the page, not the system's: the system's cannot be read from here.
        app.vault.setConfig('nativeMenus', false)
        return 'ok'
      })()`,
      60_000
    )
  }, 90_000)

  afterAll(async () => {
    evalRaw(
      `(() => { for (const leaf of app.workspace.getLeavesOfType('abele-book')) leaf.detach(); return 'ok' })()`
    )
    if (evalJson<boolean>('app.isMobile')) {
      if (size[0]) await setWindowSize(size[0], size[1])
      await reload('app.emulateMobile(false)')
    }
    evalRaw(
      `(async () => {
        ${SCRIPT_FIXTURE}
        try {
        for (const leaf of app.workspace.getLeavesOfType('abele-book')) leaf.detach()
        for (const leaf of app.workspace.getLeavesOfType('markdown')) {
          if (leaf.view.file?.path.startsWith(${JSON.stringify(DIR)})) leaf.detach()
        }
        app.vault.setConfig('nativeMenus', ${JSON.stringify(saved.native ?? null)})
        const config = window.__abeleTest.AbeleConfig.getInstance()
        config.reader = ${JSON.stringify(saved.reader ?? {})}
        await config.saveSettings()
        const dir = app.vault.getAbstractFileByPath(${JSON.stringify(DIR)})
        if (dir) await app.vault.delete(dir, true)
        return 'ok'
        } finally { await restoreScriptFixture(${JSON.stringify(saved.scripts ?? null)}) }
      })()`,
      60_000
    )
  }, 180_000)

  it('a @book script has a button on the bar, and runs on the words with book and the selection', () => {
    const r = run<{
      error?: string
      button?: boolean
      card?: string
      text?: string
      source?: string
      marked?: number
    }>(`
      const { view } = await open(${JSON.stringify(BOOK)})
      await closePanel(view)
      await selectIn(view, 2, 0, 5)
      const button = await menuChoice(await selectedBar(view), 'Run E2E word card')
      if (!button) return { button: false }
      button.click()
      const card = await until(() => app.vault.getFiles().find((f) => f.path.startsWith(${JSON.stringify(CARDS)}))?.path, 10000)
      const text = await read(card)
      view.reading.clearSelection()
      const marked = await until(() => marks(view), 5000)
      if (!(await until(() => !view.contentEl.querySelector('.abele-book-selection') && docOf(view).getSelection().isCollapsed)))
        throw Error('The script selection did not clear before picturing the mark')
      const img = await require('@electron/remote').getCurrentWebContents().capturePage()
      require('fs').mkdirSync(${JSON.stringify(SHOTS)}, { recursive: true })
      require('fs').writeFileSync(${JSON.stringify(SHOTS)} + '/book-scripts-mark.png', img.toPNG())
      const run = window.__abeleTest.ScriptRuns.getInstance().runs.value[0]
      return { button: true, card, text, source: run?.source, marked }
    `)
    expect(r.error).toBeUndefined()
    expect(r.button).toBe(true)
    card = r.card ?? ''
    expect(card).toBe(`${CARDS}/Plain.md`)
    expect(r.text).toMatch(/^\*\*Plain\*\*\n\n> Plain text of the ch/)
    expect(r.text).toMatch(/> — \[\[.*rich\.epub#cfi=\/6\/.*\]\]/)
    expect(r.source).toBe('book')
    expect(r.marked).toBeGreaterThan(0)
  })

  it('a tap on the marked words opens the card; two notes there make it a menu; gone with them', () => {
    const r = run<{
      error?: string
      opened?: string | null
      menu?: string[]
      why?: unknown
      after?: number
      picker?: string[]
    }>(`
      const view = bookLeaf().view
      app.workspace.setActiveLeaf(bookLeaf(), { focus: true })
      await chapterStart(view, 2)
      if (!(await until(() => marks(view)))) throw Error('The card mark did not draw before the tap')
      const p = paragraph(docOf(view))
      const range = docOf(view).createRange(); range.setStart(p.firstChild, 1); range.setEnd(p.firstChild, 3)
      tapOn(range)
      const opened = await until(() => {
        const f = app.workspace.getActiveFile()
        return f?.path.startsWith(${JSON.stringify(CARDS)}) ? f.path : null
      }, 5000)
      closeOthers()
      app.workspace.setActiveLeaf(bookLeaf(), { focus: true })

      // A second note linking to the same words.
      const text = await read(${JSON.stringify(card)})
      const link = /\\[\\[[^\\]]*rich\\.epub#cfi=[^\\]]*\\]\\]/.exec(text)[0]
      await app.vault.create(${JSON.stringify(`${DIR}/Another note.md`)}, 'See ' + link + '\\n')
      if (!(await until(() => view.linked.places().some(c => {
        const paths = view.linked.at(c).map(n => n.path)
        return paths.includes(${JSON.stringify(card)}) && paths.includes(${JSON.stringify(`${DIR}/Another note.md`)})
      }) && marks(view)))) throw Error('Both card links did not reach the book mark')
      // The page is made again once its tab shows again: the words are found on it anew.
      const p2 = paragraph(docOf(view))
      const again = docOf(view).createRange(); again.setStart(p2.firstChild, 1); again.setEnd(p2.firstChild, 3)
      tapOn(again)
      const titles = (sel) => { const t = [...document.querySelectorAll(sel)].map((e) => e.textContent); return t.length ? t : null }
      const menu = await until(() => titles('.menu .menu-item-title'), 3000)
      const why = { at: view.linked.places().map((c) => view.linked.at(c).map((n) => n.path)) }
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      document.querySelector('.menu')?.remove()

      // Every script is offered by the picker.
      await selectIn(view, 2, 0, 5)
      ;(await menuChoice(view.contentEl.querySelector('.abele-book-selection'), 'Run a script…')).click()
      const picker = await until(() => titles('.prompt .suggestion-item'), 3000)
      document.querySelector('.prompt')?.closest('.modal-container')?.querySelector('.modal-bg')?.click()
      document.querySelector('.prompt input')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      view.reading.clearSelection()

      for (const path of [${JSON.stringify(card)}, ${JSON.stringify(`${DIR}/Another note.md`)}])
        await app.vault.delete(app.vault.getAbstractFileByPath(path))
      const after = await until(() => marks(view) === 0 ? 'none' : null, 5000)
      return { opened, menu, why, after: after ? 0 : marks(view), picker }
    `)
    expect(r.error).toBeUndefined()
    expect(r.opened).toBe(card)
    expect(r.menu, JSON.stringify(r.why)).toEqual(['Another note', 'Plain'])
    expect(r.picker?.some((t) => t.startsWith('E2E word card'))).toBe(true)
    expect(r.after).toBe(0)
  })

  it('the book menu: pinned from the picker without running, then run through More', () => {
    const r = run<{
      error?: string
      stillOpen?: boolean
      ranOnPin?: number
      order?: string[]
      menu?: string[] | null
      ran?: { source?: string; result?: string } | null
      pdfFolded?: boolean
    }>(`
      const config = window.__abeleTest.AbeleConfig.getInstance()
      const runs = () => window.__abeleTest.ScriptRuns.getInstance().runs.value
      const bar = () => bookLeaf().view.contentEl.querySelector('.abele-book-selection')
      const titles = (sel) => { const t = [...document.querySelectorAll(sel)].map((e) => e.textContent); return t.length ? t : null }
      const { view } = await open(${JSON.stringify(BOOK)})
      await closePanel(view)
      await selectIn(view, 2, 0, 5)

      // A pin in the list of every script puts one on the bar, and runs nothing.
      ;(await menuChoice(bar(), 'Run a script…')).click()
      const rows = await until(() => { const r = [...document.querySelectorAll('.prompt .suggestion-item')]; return r.length ? r : null }, 3000)
      const row = rows.find((r) => r.querySelector('.suggestion-title')?.textContent === 'E2E echo one')
      const before = runs().length
      const pin = row.querySelector('.abele-book-script-pin')
      pin.click()
      await pinSaved(pin)
      await until(() => config.reader.selectionScripts.some((c) => c.script === 'E2E echo one'), 3000)
      // Observation window: pinning must neither run the script nor dismiss its picker.
      await wait(300)
      const stillOpen = !!document.querySelector('.prompt')
      const ranOnPin = runs().length - before
      document.querySelector('.prompt input')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      await until(() => !document.querySelector('.prompt'), 2000)
      if (!bar()) await selectIn(view, 2, 0, 5)
      const order = (await moreItems(bar())).map(row => row.querySelector('.menu-item-title')?.textContent.trim()).filter(title => title.startsWith('Run ') && title !== 'Run a script…')
      closeMenu()

      // Four on the menu: one button, whose menu runs the one tapped.
      config.reader = { ...config.reader, selectionScripts: [
        { script: 'E2E echo one', name: '', icon: '' },
        { script: 'E2E echo two', name: '', icon: '' },
        { script: 'E2E echo three', name: 'Third', icon: 'star' },
      ] }
      await config.saveSettings()
      const folded = await until(() => bar()?.querySelector('.abele-book-selection__more'), 3000)
      if (!folded) return { stillOpen, ranOnPin, order, menu: null }
      folded.click()
      const menu = await until(() => titles('.menu .menu-item-title'), 3000)
      ;[...document.querySelectorAll('.menu .menu-item')].find((i) => i.textContent.trim() === 'Run Third')?.click()
      const done = await until(() => runs().find((x) => x.name === 'E2E echo three' && x.status !== 'running'), 8000)
      view.reading.clearSelection()

      // The same in a PDF.
      const pdf = (await open(${JSON.stringify(PDF)})).view
      await Promise.race([pdf.engine.goTo(0), wait(5000)])
      const doc = await until(() => pdf.engine.renderer.getContents().map((c) => c.doc).find((d) => d?.querySelector('.textLayer span')), 10000)
      let pdfFolded = false
      if (doc) {
        if (!(await until(() => doc.querySelector('.textLayer span')?.getBoundingClientRect().height > 0)))
          throw Error('The PDF script text did not draw')
        const span = doc.querySelector('.textLayer span')
        const range = doc.createRange(); range.setStart(span.firstChild, 0); range.setEnd(span.firstChild, 5)
        doc.getSelection().removeAllRanges(); doc.getSelection().addRange(range)
        await until(() => pdf.model.selection, 3000)
        pdfFolded = !!(await until(() => pdf.contentEl.querySelector('.abele-book-selection .abele-book-selection__more'), 3000))
        pdf.reading.clearSelection()
      }
      bookLeaf()?.detach()
      config.reader = { ...config.reader, selectionScripts: [] }
      await config.saveSettings()
      return { stillOpen, ranOnPin, order, menu, ran: done ? { source: done.source, result: done.result } : null, pdfFolded }
    `)
    expect(r.error).toBeUndefined()
    expect(r.stillOpen).toBe(true)
    expect(r.ranOnPin).toBe(0)
    expect(r.order).toEqual(['Run E2E echo one', 'Run E2E word card'])
    expect(r.menu).toEqual([
      'Read aloud from here',
      'Copy a link to this place',
      'Quote into the last note',
      'Run E2E echo one',
      'Run E2E echo two',
      'Run Third',
      'Run E2E word card',
      'Run a script…',
    ])
    expect(r.ran).toEqual({ source: 'book', result: 'three Plain' })
    expect(r.pdfFolded).toBe(true)
  })

  it('in a PDF the card is marked over the page, and a tap on it opens the card', () => {
    const r = run<{ error?: string; card?: string; marked?: boolean; opened?: string | null }>(`
      const { view } = await open(${JSON.stringify(PDF)})
      await closePanel(view)
      await Promise.race([view.engine.goTo(0), wait(5000)])
      const doc = await until(() => view.engine.renderer.getContents().map((c) => c.doc).find((d) => d?.querySelector('.textLayer span')), 10000)
      if (!doc) return { error: 'the page never drew its text' }
      if (!(await until(() => doc.querySelector('.textLayer span')?.getBoundingClientRect().height > 0)))
        throw Error('The PDF card text did not draw')
      const span = doc.querySelector('.textLayer span')
      const range = doc.createRange(); range.setStart(span.firstChild, 0); range.setEnd(span.firstChild, 5)
      doc.getSelection().removeAllRanges(); doc.getSelection().addRange(range)
      await until(() => view.model.selection, 3000)
      const button = await menuChoice(await selectedBar(view), 'Run E2E word card')
      button.click()
      const card = await until(() => app.vault.getFiles().find((f) => f.path.startsWith(${JSON.stringify(CARDS)}))?.path, 10000)
      view.reading.clearSelection()
      closeOthers()
      const page = await until(() => view.engine.renderer.getContents().map((c) => c.doc).find((d) => d?.querySelector('.abele-marks__box[data-link]')), 5000)
      if (!page) return { card, marked: false }
      const box = page.querySelector('.abele-marks__box[data-link]').getBoundingClientRect()
      const x = box.left + 2, y = box.top + box.height / 2
      page.elementFromPoint(x, y)?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: page.defaultView, clientX: x, clientY: y }))
      const opened = await until(() => {
        const f = app.workspace.getActiveFile()
        return f?.path.startsWith(${JSON.stringify(CARDS)}) ? f.path : null
      }, 5000)
      closeOthers()
      await app.vault.delete(app.vault.getAbstractFileByPath(card))
      bookLeaf()?.detach()
      return { card, marked: true, opened }
    `)
    expect(r.error).toBeUndefined()
    expect(r.marked).toBe(true)
    expect(r.opened).toBe(r.card)
  })

  it('on a phone the bar with the script is one row', async () => {
    await reload(phoneEntry(390, 844))
    const r = run<{
      error?: string
      bar?: number
      foot?: number
      button?: boolean
      pins?: number
      pickerOver?: string[]
      folded?: boolean
      foldedRow?: number
      menuOver?: string[]
      settingsOver?: string[]
      entries?: number
    }>(`
      // Scripts may be off in this vault: the run's folder is read by hand, as at the start.
      await window.__abeleTest.ScriptService.getInstance().discover()
      const { view } = await open(${JSON.stringify(BOOK)})
      await selectIn(view, 2, 0, 5)
      // Observe stable mounted geometry, without waiting for the overflow assertions to pass.
      const settledLayout = async (root) => {
        let previous
        if (!(await until(() => {
          if (!root?.isConnected || !root.getBoundingClientRect().height) return false
          const boxes = JSON.stringify([root, ...root.querySelectorAll('*')].map(el => {
            const r = el.getBoundingClientRect()
            return [r.x, r.y, r.width, r.height]
          }))
          const stable = boxes === previous
          previous = boxes
          return stable
        }))) throw Error('The phone script controls did not settle')
      }
      const bar = view.contentEl.querySelector('.abele-book-selection')
      await settledLayout(bar)
      const foot = view.contentEl.querySelector('.abele-book-reader__foot')
      const button = !!(await menuChoice(bar, 'Run E2E word card'))
      closeMenu()
      const img = await require('@electron/remote').getCurrentWebContents().capturePage()
      require('fs').mkdirSync(${JSON.stringify(SHOTS)}, { recursive: true })
      require('fs').writeFileSync(${JSON.stringify(SHOTS)} + '/book-scripts-bar.png', img.toPNG())
      const shot = async (name, root) => {
        await settledLayout(root)
        const img = await require('@electron/remote').getCurrentWebContents().capturePage()
        require('fs').writeFileSync(${JSON.stringify(SHOTS)} + '/' + name + '.png', img.toPNG())
      }
      // Whatever reaches past the right edge of the screen, by its class.
      const over = (root) => [...root.querySelectorAll('*')]
        .filter((e) => { const b = e.getBoundingClientRect(); return b.width > 0 && b.right > window.innerWidth + 1 })
        .map((e) => e.className && String(e.className).slice(0, 60))
      const config = window.__abeleTest.AbeleConfig.getInstance()
      const barRow = bar.getBoundingClientRect().height

      // The list of every script, a pin at the end of each row.
      ;(await menuChoice(bar, 'Run a script…')).click()
      const prompt = await until(() => document.querySelector('.prompt .suggestion-item') && document.querySelector('.prompt'), 3000)
      await shot('book-scripts-picker', prompt)
      const pickerOver = prompt ? over(prompt) : ['no list']
      const pins = prompt ? prompt.querySelectorAll('.abele-book-script-pin').length : 0
      document.querySelector('.prompt input')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      await until(() => !document.querySelector('.prompt'), 2000)

      // Four on the menu: one button, and its menu.
      config.reader = { ...config.reader, selectionScripts: [
        { script: 'E2E echo one', name: '', icon: '' },
        { script: 'E2E echo two', name: 'Second one', icon: 'star' },
        { script: 'E2E echo three', name: '', icon: '' },
      ] }
      await config.saveSettings()
      if (!view.contentEl.querySelector('.abele-book-selection')) await selectIn(view, 2, 0, 5)
      const folded = await until(() => view.contentEl.querySelector('.abele-book-selection__more'), 3000)
      const bar2 = view.contentEl.querySelector('.abele-book-selection')
      await shot('book-scripts-folded', bar2)
      const foldedRow = bar2 ? bar2.getBoundingClientRect().height : 0
      folded?.click()
      const menuEl = await until(() => document.querySelector('.menu'), 3000)
      await shot('book-scripts-menu', menuEl)
      const menuOver = menuEl ? over(menuEl) : ['no menu']
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      document.querySelector('.menu')?.remove()
      view.reading.clearSelection()

      // The book menu's settings, as a phone shows them.
      app.setting.open()
      app.setting.openTabById('abele')
      await until(() => document.querySelector('.abele-settings__nav .abele-tabs__tab'), 5000)
      ;[...document.querySelectorAll('.abele-settings__nav .abele-tabs__tab')].find((t) => t.textContent.trim() === 'Books')?.click()
      const section = await until(() => document.querySelector('.abele-book-scripts-settings'), 5000)
      let settingsOver = ['no section']
      let entries = 0
      if (section) {
        section.scrollIntoView({ block: 'start' })
        await shot('book-scripts-settings', section)
        settingsOver = over(section)
        entries = section.querySelectorAll('.abele-book-scripts-settings__entry').length
      }
      app.setting.close()
      config.reader = { ...config.reader, selectionScripts: [] }
      await config.saveSettings()
      return {
        bar: barRow, foot: foot.getBoundingClientRect().height, button,
        pins, pickerOver, folded: !!folded, foldedRow, menuOver, settingsOver, entries,
      }
    `)
    expect(r.error).toBeUndefined()
    expect(r.button).toBe(true)
    expect(Math.abs((r.bar ?? 0) - (r.foot ?? 0))).toBeLessThanOrEqual(1)
    expect(r.pins).toBeGreaterThan(3)
    expect(r.pickerOver).toEqual([])
    expect(r.folded).toBe(true)
    expect(Math.abs((r.foldedRow ?? 0) - (r.foot ?? 0))).toBeLessThanOrEqual(1)
    expect(r.menuOver).toEqual([])
    expect(r.entries).toBe(3)
    expect(r.settingsOver).toEqual([])
  }, 120_000)
})
