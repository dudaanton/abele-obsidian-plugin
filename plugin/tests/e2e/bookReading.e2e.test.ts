import { createFixtureTab } from './helpers/phoneFixtureWorkspace'
/**
 * Reading a book in the running app: notes, links, contents, where the book was left, and the
 * text and layout settings, on the desktop. The book is `tests/fixtures/books/richBook.ts`,
 * written to the vault for the run and removed after it; the settings are put back as they were.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { hasTestApi, isObsidianRunning, evalRaw } from './helpers/obsidianCli'
import { evalAsync } from './helpers/githubLive'
import { buildRichEpub } from '../fixtures/books/richBook'
import { READER_REST } from './helpers/readerRest'

const available = isObsidianRunning() && hasTestApi()
const DIR = 'Abele reader reading e2e'
const BOOK = `${DIR}/rich.epub`
const RENAMED = `${DIR}/moved/renamed.epub`

const PRELUDE = `
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const until = async (fn, ms = 10000) => {
    const deadline = Date.now() + ms
    while (Date.now() < deadline) { try { const v = fn(); if (v) return v } catch {} await wait(100) }
    return null
  }
  const need = async (fn, label, ms) => {
    const value = await until(fn, ms)
    if (!value) throw Error('Timed out waiting for ' + label)
    return value
  }
  ${READER_REST}
  /** A tab to open a book in. Right after the last one closes, the workspace still puts a new pane in its place; one asked for then is lost with the old group. */
  const newTab = () => need(() => {
    let made
    try { made = (${createFixtureTab})(app.workspace) } catch { made = app.workspace.createLeafInParent(app.workspace.rootSplit, 0) }
    let found = false
    app.workspace.iterateAllLeaves((l) => { if (l === made) found = true })
    if (found) return made
    made.detach()
  }, 'a tab in the workspace')
  const open = async (path) => {
    const leaf = await newTab()
    await leaf.openFile(app.vault.getAbstractFileByPath(path))
    const view = leaf.view
    await need(() => view.model?.status === 'ready' && view.reading, 'the book to open')
    await rest(view)
    return { leaf, view }
  }
  const pageDoc = (view) => view.engine.renderer.getContents()[0].doc
  const escape = () => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
`

const run = <T>(body: string): T =>
  evalAsync<T>(
    `(async () => { ${PRELUDE}
      try { ${body} } catch (e) { return { error: String((e && e.stack) || e) } }
    })()`,
    120_000
  )

describe.skipIf(!available)('reading a book', () => {
  beforeAll(() => {
    const data = Buffer.from(buildRichEpub()).toString('base64')
    evalRaw(
      `(async () => {
        window.__abeleReaderSaved = { ...window.__abeleTest.AbeleConfig.getInstance().reader }
        // A run stopped while the book was renamed leaves it at the other name.
        const left = app.vault.getAbstractFileByPath(${JSON.stringify(DIR)})
        if (left) await app.vault.delete(left, true)
        for (const p of [${JSON.stringify(DIR)}, ${JSON.stringify(`${DIR}/moved`)}]) await app.vault.createFolder(p)
        const bytes = Uint8Array.from(atob(${JSON.stringify(data)}), (c) => c.charCodeAt(0))
        await app.vault.createBinary(${JSON.stringify(BOOK)}, bytes.buffer)
        return 'ok'
      })()`,
      60_000
    )
  }, 90_000)

  afterAll(() => {
    evalRaw(
      `(async () => {
        for (const leaf of app.workspace.getLeavesOfType('abele-book')) leaf.detach()
        const cfg = window.__abeleTest.AbeleConfig.getInstance()
        if (window.__abeleReaderSaved) { cfg.reader = window.__abeleReaderSaved; await cfg.saveSettings() }
        delete window.__abeleReaderSaved
        document.body.classList.toggle('theme-dark', false)
        document.body.classList.toggle('theme-light', true)
        app.workspace.trigger('css-change')
        const dir = app.vault.getAbstractFileByPath(${JSON.stringify(DIR)})
        if (dir) await app.vault.delete(dir, true)
        return 'ok'
      })()`,
      60_000
    )
  }, 90_000)

  it('opens a note in a dialog over the page, whether marked as a note or only by a superscript', () => {
    const r = run<{
      error?: string
      first?: { type: string | null; text: string; inDialog: boolean; findings: string[] }
      second?: { type: string | null; text: string }
      closed?: boolean
    }>(`
      const { leaf, view } = await open(${JSON.stringify(BOOK)})
      // From the first chapter, wherever an earlier run left the book.
      await view.engine.goTo(view.model.toc[0].href)
      await rest(view, { until: () => pageDoc(view).getElementById('ref1'), label: 'The first chapter' })
      const read = async (name) => {
        const note = (await need(() => view.model.footnote, name + ' note to open')).view
        // The dialog takes the engine in, and the engine keeps only the note's own words.
        let previous = '', times = 0
        const doc = await need(() => {
          const page = note.renderer?.getContents?.()?.[0]?.doc, text = page?.body?.innerText?.trim()
          times = text && text === previous ? times + 1 : 0
          previous = text
          return times >= 2 && note.closest('.modal') && page
        }, name + ' note to be drawn')
        return { type: view.model.footnote?.type ?? null, text: doc?.body?.innerText?.trim() ?? '', inDialog: !!note?.closest('.modal'), findings: view.pages.flatMap((p) => p.findings) }
      }
      pageDoc(view).getElementById('ref1').click()
      const first = await read('the first')
      escape()
      await until(() => !view.model.footnote && !document.querySelector('.modal-container'))
      const closed = !view.model.footnote
      pageDoc(view).getElementById('ref2').click()
      const second = await read('the second')
      escape()
      leaf.detach()
      return { first, second, closed }
    `)
    expect(r.error).toBeUndefined()
    expect(r.first).toEqual({
      type: 'footnote',
      text: 'The first note, from the same chapter.',
      inDialog: true,
      findings: [],
    })
    expect(r.closed).toBe(true)
    expect(r.second?.text).toContain('The second note, at the end of the book.')
  })

  it('follows a link to another chapter and offers the way back', () => {
    const r = run<{ error?: string; after?: string; back?: boolean; returned?: string }>(`
      const { leaf, view } = await open(${JSON.stringify(BOOK)})
      await view.engine.goTo(view.model.toc[0].href)
      await rest(view, { until: () => view.model.chapter === 'Chapter 1' })
      pageDoc(view).getElementById('to-three').click()
      await until(() => view.model.chapter === 'Chapter 3' && view.model.canGoBack)
      const after = view.model.chapter
      const back = view.model.canGoBack
      view.contentEl.querySelector('.abele-book-reader__footer .abele-obsidian-icon').click()
      await until(() => view.model.chapter === 'Chapter 1')
      const returned = view.model.chapter
      leaf.detach()
      return { after, back, returned }
    `)
    expect(r.error).toBeUndefined()
    expect(r).toMatchObject({ after: 'Chapter 3', back: true, returned: 'Chapter 1' })
  })

  it('shows the contents beside the page and goes to a chapter picked there', () => {
    const r = run<{ error?: string; rows?: string[]; beside?: boolean; chapter?: string }>(`
      const { leaf, view } = await open(${JSON.stringify(BOOK)})
      await view.engine.goTo(view.model.toc[0].href)
      await rest(view, { until: () => view.model.chapter === 'Chapter 1' })
      view.model.panel = true
      await rest(view, { until: () => view.contentEl.querySelectorAll('.abele-book-contents .tree-item-self').length > 1, label: 'The page beside its contents' })
      const panel = view.contentEl.querySelector('.abele-book-reader__panel').getBoundingClientRect()
      const stage = view.contentEl.querySelector('.abele-book-reader__stage').getBoundingClientRect()
      const rows = [...view.contentEl.querySelectorAll('.abele-book-contents .tree-item-self')].map((el) => el.textContent.trim())
      ;[...view.contentEl.querySelectorAll('.abele-book-contents .tree-item-self')].find((el) => el.textContent.trim() === 'Chapter 3').click()
      await until(() => view.model.chapter === 'Chapter 3')
      const chapter = view.model.chapter
      // Beside the page when the tab is wide enough to share; a drawer over it when it is not.
      const wide = view.contentEl.querySelector('.abele-book-reader').clientWidth > 640
      view.model.panel = false
      leaf.detach()
      return { rows, beside: panel.right <= stage.left + 1 === wide, chapter }
    `)
    expect(r.error).toBeUndefined()
    expect(r.rows).toEqual(expect.arrayContaining(['Chapter 1', 'Chapter 2', 'Chapter 3', 'Notes']))
    expect(r.beside).toBe(true)
    expect(r.chapter).toBe('Chapter 3')
  })

  it('opens where it was left, also after the file is renamed and moved', () => {
    const r = run<{ error?: string; left?: string; reopened?: string; moved?: string }>(`
      let { leaf, view } = await open(${JSON.stringify(BOOK)})
      await view.engine.goTo(view.model.toc[1].children[0].href)
      await rest(view, { until: () => view.model.chapter === 'Chapter 2, part two' })
      const left = view.model.chapter
      leaf.detach()
      ;({ leaf, view } = await open(${JSON.stringify(BOOK)}))
      const reopened = view.model.chapter
      leaf.detach()
      await app.fileManager.renameFile(app.vault.getAbstractFileByPath(${JSON.stringify(BOOK)}), ${JSON.stringify(RENAMED)})
      ;({ leaf, view } = await open(${JSON.stringify(RENAMED)}))
      const moved = view.model.chapter
      leaf.detach()
      await app.fileManager.renameFile(app.vault.getAbstractFileByPath(${JSON.stringify(RENAMED)}), ${JSON.stringify(BOOK)})
      return { left, reopened, moved }
    `)
    expect(r.error).toBeUndefined()
    expect(r.left).toBe('Chapter 2, part two')
    expect(r.reopened).toBe(r.left)
    expect(r.moved).toBe(r.left)
  })

  it('opens at the chapter gone to after the text was made larger on it', () => {
    const r = run<{ error?: string; left?: string; reopened?: string; shown?: boolean }>(`
      const cfg = window.__abeleTest.AbeleConfig.getInstance()
      let leaf, view
      const size = async (fontSize) => {
        cfg.reader = { ...cfg.reader, flow: 'paginated', fontSize }
        await cfg.saveSettings()
        await rest(view, {
          until: () => getComputedStyle(pageDoc(view).documentElement).fontSize === 16 * fontSize / 100 + 'px',
          label: 'The page at its new size',
        })
      }
      try {
        ;({ leaf, view } = await open(${JSON.stringify(BOOK)}))
        await size(100)
        await view.engine.goTo(view.model.toc[1].children[0].href)
        await rest(view, { until: () => view.model.chapter === 'Chapter 2, part two' })
        await size(200)
        const left = view.model.chapter
        leaf.detach()
        ;({ leaf, view } = await open(${JSON.stringify(BOOK)}))
        const reopened = view.model.chapter
        const shown = view.engine.lastLocation.range.intersectsNode(pageDoc(view).getElementById('c2-s2'))
        return { left, reopened, shown }
      } finally {
        leaf?.detach()
        cfg.reader = { ...window.__abeleReaderSaved }
        await cfg.saveSettings()
      }
    `)
    expect(r.error).toBeUndefined()
    expect(r.left).toBe('Chapter 2, part two')
    expect(r.reopened).toBe(r.left)
    expect(r.shown).toBe(true)
  })

  it('redraws the page as the text and layout settings change, and in a dark theme', () => {
    const r = run<{
      error?: string
      flow?: string | null
      size?: string
      family?: string
      columns?: string | null
      dark?: { color: string; scheme: string; theme: string }
    }>(`
      const { leaf, view } = await open(${JSON.stringify(BOOK)})
      const cfg = window.__abeleTest.AbeleConfig.getInstance()
      cfg.reader = { ...cfg.reader, flow: 'scrolled', fontSize: 150, font: 'serif', columns: 1 }
      await cfg.saveSettings()
      await rest(view, {
        until: () => view.engine.renderer.getAttribute('flow') === 'scrolled' && getComputedStyle(pageDoc(view).querySelector('p')).fontSize === '24px',
        label: 'The page in its new settings',
      })
      const doc = pageDoc(view)
      const p = doc.querySelector('p')
      const renderer = view.engine.renderer
      const out = {
        flow: renderer.getAttribute('flow'),
        size: getComputedStyle(p).fontSize,
        family: getComputedStyle(p).fontFamily,
        columns: renderer.getAttribute('max-column-count'),
      }
      document.body.classList.toggle('theme-light', false)
      document.body.classList.toggle('theme-dark', true)
      app.workspace.trigger('css-change')
      await until(() => getComputedStyle(pageDoc(view).documentElement).colorScheme === 'dark')
      const theme = getComputedStyle(view.contentEl).getPropertyValue('--text-normal').trim()
      const probe = document.createElement('span')
      probe.style.color = theme
      document.body.appendChild(probe)
      out.dark = { color: getComputedStyle(pageDoc(view).querySelector('p')).color, scheme: getComputedStyle(pageDoc(view).documentElement).colorScheme, theme: getComputedStyle(probe).color }
      probe.remove()
      document.body.classList.toggle('theme-dark', false)
      document.body.classList.toggle('theme-light', true)
      app.workspace.trigger('css-change')
      cfg.reader = { ...window.__abeleReaderSaved }
      await cfg.saveSettings()
      leaf.detach()
      return out
    `)
    expect(r.error).toBeUndefined()
    expect(r.flow).toBe('scrolled')
    expect(r.columns).toBe('1')
    // 150% of the 16px a page starts from.
    expect(r.size).toBe('24px')
    expect(r.family).toMatch(/Charter|Georgia|serif/)
    expect(r.dark?.scheme).toBe('dark')
    expect(r.dark?.color).toBe(r.dark?.theme)
  })
})
