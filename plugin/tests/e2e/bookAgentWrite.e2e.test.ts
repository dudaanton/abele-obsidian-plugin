import { createFixtureTab } from './helpers/phoneFixtureWorkspace'
/**
 * The agent working a book in the running app: listing the books, searching some chapters a page
 * at a time, highlighting words it quotes — in an EPUB and across two lines of a PDF — changing and
 * removing highlights, and bookmarking. What it marks is checked the way the reader sees it: the
 * book opened, the same words selected by hand, and the reader finding its highlight there — the
 * same place, not merely the same words. The files are written to a folder for the run and removed
 * after it; the places and bookmarks files, the layout and the scope are put back as they were.
 */
import { randomUUID } from 'node:crypto'
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { hasTestApi, isObsidianRunning, evalRaw, reloadApp } from './helpers/obsidianCli'
import { evalAsync } from './helpers/githubLive'
import { READER_REST } from './helpers/readerRest'
import { WAIT_PRELUDE } from './helpers/wait'
import { buildRichEpub } from '../fixtures/books/richBook'
import { buildPlainPdf } from '../fixtures/books/pdfFixture'

const available = isObsidianRunning() && hasTestApi()
const RUN_ID = randomUUID()
const DIR = `Sample reader agent write ${RUN_ID}`
const BOOK = `${DIR}/rich.epub`
const PDF = `${DIR}/plain.pdf`
const NOTE = `${DIR}/rich highlights.md`
const PDF_NOTE = `${DIR}/plain highlights.md`

const PRELUDE = `
  ${WAIT_PRELUDE}
  ${READER_REST}
  /** What the probe cannot go on without: says which of its waits ran out. */
  const need = async (label, fn, ms = 10000) => {
    const v = await until(fn, ms)
    if (!v) throw new Error('Timed out waiting for ' + label)
    return v
  }
  const tools = Object.fromEntries(window.__abeleTest.createBookTools().map((t) => [t.name, t]))
  const call = async (name, params = {}) => {
    try {
      const r = await tools[name].execute('t', params)
      return r.content.map((c) => c.text).join('')
    } catch (e) {
      return 'ERROR: ' + (e?.message ?? String(e))
    }
  }
  const read = async (path) => {
    const f = app.vault.getAbstractFileByPath(path)
    return f ? app.vault.read(f) : ''
  }
  const firstLink = (text, prefix) =>
    /\\[\\[[^\\]]+\\]\\]/.exec(text.split('\\n').find((l) => l.startsWith(prefix)) ?? '')?.[0]
  const open = async (path) => {
    const leaf = (${createFixtureTab})(app.workspace)
    await leaf.setViewState({ type: 'abele-book', state: { file: path }, active: true })
    const view = leaf.view
    await rest(view)
    return { leaf, view }
  }
  /** Selects words in a page by hand, as a person's drag would. */
  const select = (doc, from, fromOffset, to, toOffset) => {
    const range = doc.createRange()
    range.setStart(from, fromOffset)
    range.setEnd(to, toOffset)
    doc.getSelection().removeAllRanges()
    doc.getSelection().addRange(range)
  }
  const textNode = (doc, root, words) => {
    const walker = doc.createTreeWalker(root, 4)
    for (let n = walker.nextNode(); n; n = walker.nextNode()) if (n.nodeValue.includes(words)) return n
    return null
  }
`

const run = <T>(body: string): T =>
  evalAsync<T>(
    `(async () => { ${PRELUDE}
      try { ${body} } catch (e) { return { error: String((e && e.stack) || e) } }
    })()`,
    44_000
  )

describe.skipIf(!available)('the agent marking books', () => {
  beforeAll(() => {
    const files = {
      // A book of its own: bookmarks follow the identifier, and other files bookmark the shared one.
      'rich.epub': Buffer.from(buildRichEpub(`urn:uuid:${RUN_ID}`)).toString('base64'),
      'plain.pdf': Buffer.from(buildPlainPdf()).toString('base64'),
    }
    evalRaw(
      `(async () => {
        if (app.vault.getAbstractFileByPath(${JSON.stringify(DIR)})) throw Error('Owned book fixture already exists')
        const places = window.__abeleTest.AbeleConfig.getInstance().reader.placesPath || 'abele-book-places.json'
        const bookmarks = (places.includes('/') ? places.slice(0,places.lastIndexOf('/'))+'/' : '')+'abele-book-bookmarks.json'
        const pluginDir = window.__abeleTest.plugin.manifest.dir
        const state = {}
        for(const path of [places,bookmarks,pluginDir+'/book-places.backup.json',pluginDir+'/book-places.json',pluginDir+'/book-bookmarks.backup.json'])
          state[path] = await app.vault.adapter.exists(path) ? await app.vault.adapter.read(path) : null
        await app.vault.createFolder(${JSON.stringify(DIR)})
        for (const [name, data] of Object.entries(${JSON.stringify(files)})) {
          const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
          await app.vault.createBinary(${JSON.stringify(DIR)} + '/' + name, bytes.buffer)
        }
        const scope = window.__abeleTest.ScopeResolver.getInstance()
        window.__abeleBookWriteE2E = {
          full: scope.fullVaultAccess.value,
          entries: JSON.parse(JSON.stringify(scope.entries.value)), state,
          layout: app.workspace.getLayout(),
        }
        scope.clear()
        scope.setFullVaultAccess(false)
        scope.addFolder(${JSON.stringify(DIR)})
        return 'ok'
      })()`,
      44_000
    )
  }, 60_000)

  afterAll(async () => {
    evalRaw(
      `(async () => {
        for (const leaf of app.workspace.getLeavesOfType('abele-book')) if(leaf.view.file?.path.startsWith(${JSON.stringify(DIR + '/')})){await leaf.setViewState({type:'empty'});leaf.detach()}
        const saved = window.__abeleBookWriteE2E
        try {
          if (saved) {
            const scope = window.__abeleTest.ScopeResolver.getInstance()
            scope.clear()
            for (const e of saved.entries) {
              if (e.type === 'file') scope.addFile(e.path)
              else if (e.type === 'folder') scope.addFolder(e.path)
              else if (e.type === 'pattern') scope.addPattern(e.path ?? e.pattern)
              else if (e.type === 'group') scope.addGroup(e.path)
            }
            scope.setFullVaultAccess(saved.full)
          }
          if(saved?.layout)await app.workspace.changeLayout(saved.layout)
        } finally {
          delete window.__abeleBookWriteE2E
          const dir = app.vault.getAbstractFileByPath(${JSON.stringify(DIR)})
          if (dir) await app.vault.delete(dir, true)
          // Longer than the reader waits before it writes a bookmark: nothing of ours comes after.
          await new Promise((r) => setTimeout(r, 1500))
          for (const [path,text] of Object.entries(saved?.state ?? {})) {
            if(text!==null)await app.vault.adapter.write(path,text)
            else if(await app.vault.adapter.exists(path))await app.vault.adapter.remove(path)
          }
        }
        return 'ok'
      })()`,
      44_000
    )
    // Reinitialize reader caches from the restored bytes, not the just-removed fixture's records.
    await reloadApp()
  }, 120_000)

  it('book_list lists the books in scope; book_search searches the parts named, a page at a time', () => {
    const r = run<{
      error?: string
      list?: string
      first?: string
      second?: string
      none?: string
    }>(`
      const list = await call('book_list')
      const first = await call('book_search', { book: ${JSON.stringify(BOOK)}, query: 'plain text', parts: '2', limit: 5 })
      const second = await call('book_search', { book: ${JSON.stringify(BOOK)}, query: 'plain text', parts: '2', limit: 5, after: 5 })
      const none = await call('book_search', { book: ${JSON.stringify(BOOK)}, query: 'second note', parts: '1-3' })
      return { list, first, second, none }
    `)
    expect(r.error).toBeUndefined()
    expect(r.list).toMatch(/^2 books:/)
    expect(r.list).toContain(`- ${BOOK}`)
    expect(r.list).toContain(`- ${PDF}`)
    expect(r.first).toMatch(/^60 finds of "plain text" in Rich test book in part 2; 1–5:/)
    const lines = (r.first ?? '').split('\n').filter((l) => /^\d+\. /.test(l))
    expect(lines).toHaveLength(5)
    for (const l of lines) expect(l).toMatch(/^\d+\. part 2 \[\[rich\.epub#cfi=/)
    expect(r.first).toContain('[More: book_search with after 5.]')
    // Each find is one short line of the words around it.
    const snippets = (r.first ?? '').split('\n').filter((l) => l.startsWith('   '))
    for (const s of snippets) expect(s.length).toBeLessThan(220)
    expect(r.second).toMatch(/; 6–10:/)
    expect(r.second).toMatch(/^6\. part 2/m)
    expect(r.none).toBe('"second note" is not in Rich test book in parts 1, 2, 3.')
  })

  it('highlights words it quotes at a find, where the reader finds them selected by hand', () => {
    const r = run<{
      error?: string
      refused?: string
      made?: string
      note?: string
      active?: string | null
      cfiMade?: string
      diag?: unknown
      edited?: string
      shown?: string
      removed?: string
      left?: number
      listed?: string
    }>(`
      for (const l of app.workspace.getLeavesOfType('abele-book')) l.detach()
      // The same sentence is thirty times in a chapter: said where, or refused.
      const refused = await call('book_highlight', { book: ${JSON.stringify(BOOK)}, text: 'long enough to wrap onto several lines', part: 3 })
      const search = await call('book_search', { book: ${JSON.stringify(BOOK)}, query: 'Chapter 3, part two' })
      const link = firstLink(search, '1.')
      const made = await call('book_highlight', { book: link, text: 'Chapter 3, part two', color: 'green', note: 'Where the second half starts.' })
      const note = await read(${JSON.stringify(NOTE)})
      const { leaf, view } = await open(${JSON.stringify(BOOK)})
      await need('the highlight in the open book', () => view.model.highlights.length === 1, 5000)
      const part = () => view.engine.renderer.getContents().find((c) => c.doc?.getElementById('c3-s2'))
      await view.engine.goTo(view.model.highlights[0].cfi)
      await rest(view, { until: part, label: 'The chapter of the highlight' })
      const content = part()
      const heading = content?.doc.getElementById('c3-s2')
      const t = heading?.firstChild
      if (t) select(content.doc, t, 0, t, t.nodeValue.length)
      const active = await until(() => view.model.active?.cfi, 3000)
      const diag = { sel: view.model.selection?.cfi, hls: view.model.highlights.map((h) => h.cfi), found: !!t, contents: view.engine.renderer.getContents().length }
      const cfiMade = view.model.highlights[0]?.cfi
      const listed = await call('book_highlights', { book: ${JSON.stringify(BOOK)} })
      const hl = firstLink(listed, '1.')
      const edited = await call('book_highlight_edit', { highlight: hl, color: 'purple', note: '' })
      const shown = await until(() => view.model.highlights[0]?.color === 'purple' ? 'purple' : null, 5000)
      const removed = await call('book_highlight_remove', { highlight: hl })
      await until(() => view.model.highlights.length === 0, 5000)
      const left = view.model.highlights.length
      leaf.detach()
      return { diag, refused, made, note, active, cfiMade, edited, shown, removed, left, listed }
    `)
    expect(r.error).toBeUndefined()
    expect(r.refused).toMatch(/^ERROR: These words are in more than 20 places in part 3/)
    expect(r.made).toMatch(/^Highlighted in green: \[\[rich\.epub#cfi=/)
    expect(r.note).toMatch(
      /> \[!quote\|green\] \[\[rich\.epub#cfi=[^|]+\|Chapter 3\]\]\n> Chapter 3, part two\n>\n> Where the second half starts\./
    )
    // The words selected by hand are the highlight the agent made: same CFI.
    expect(r.active, JSON.stringify(r.diag)).toBeTruthy()
    expect(r.active).toBe(r.cfiMade)
    expect(r.listed).toMatch(/^1 highlight in Rich test book/)
    expect(r.edited).toMatch(/^Changed: purple/)
    expect(r.shown).toBe('purple')
    expect(r.removed).toMatch(/^Removed the purple highlight/)
    expect(r.left).toBe(0)
  })

  it('highlights words across two lines of a PDF page, drawn on the page and found by a hand selection', () => {
    const r = run<{
      error?: string
      made?: string
      note?: string
      boxes?: number
      active?: string | null
      cfi?: string
    }>(`
      for (const l of app.workspace.getLeavesOfType('abele-book')) l.detach()
      const made = await call('book_highlight', { book: ${JSON.stringify(PDF)} + '#page=2', text: 'for the text layer. The quick brown', color: 'blue' })
      const note = await read(${JSON.stringify(PDF_NOTE)})
      const cfi = /#cfi=([^|\\]]+)/.exec(note)?.[1]
      const { leaf, view } = await open(${JSON.stringify(PDF)})
      await view.engine.goTo(1)
      const pageDocs = () => view.engine.renderer.getContents().map((c) => c.doc).filter(Boolean)
      const doc = await need('page 2 drawn with its text', () => pageDocs().find((d) => d.querySelector('#canvas img') && d.querySelector('.textLayer')?.textContent.includes('Page 2')), 10000)
      const boxes = await until(() => doc.querySelectorAll('.abele-marks__box').length, 5000)
      const layer = doc.querySelector('.textLayer')
      const a = layer && textNode(doc, layer, 'for the text layer.')
      const b = layer && textNode(doc, layer, 'The quick brown')
      if (a && b) select(doc, a, a.nodeValue.indexOf('for the'), b, b.nodeValue.indexOf('The quick brown') + 'The quick brown'.length)
      const active = await until(() => view.model.active?.cfi, 3000)
      const made0 = view.model.highlights[0]?.cfi
      leaf.detach()
      return { made, note, boxes, active, cfi: made0 }
    `)
    expect(r.error).toBeUndefined()
    expect(r.made).toMatch(/^Highlighted in blue: \[\[plain\.pdf#cfi=/)
    expect(r.note).toMatch(
      /> \[!quote\|blue\] \[\[plain\.pdf#cfi=[^|]+\|Page 2\]\]\n> for the text layer\.\n> The quick brown/
    )
    expect(r.boxes).toBeGreaterThan(0)
    expect(r.active).toBe(r.cfi)
  })

  it('bookmarks a place and removes the bookmark by its id', () => {
    const r = run<{
      error?: string
      made?: string
      listed?: string
      removed?: string
      after?: string
    }>(`
      const search = await call('book_search', { book: ${JSON.stringify(BOOK)}, query: 'second note' })
      const link = firstLink(search, '1.')
      const made = await call('book_bookmark', { book: link })
      const listed = await call('book_highlights', { book: ${JSON.stringify(BOOK)} })
      const id = /\\(id (\\S+)\\)\\.$/.exec(made)?.[1]
      if(!id)throw Error('Created bookmark did not return its id: '+made)
      const removed = await call('book_bookmark', { book: ${JSON.stringify(BOOK)}, remove: id })
      const after = await call('book_highlights', { book: ${JSON.stringify(BOOK)} })
      return { made, listed, removed, after }
    `)
    expect(r.error).toBeUndefined()
    expect(r.made).toMatch(/^Bookmarked \[\[rich\.epub#cfi=[^|]+\|Notes\]\] \(id \S+\)\.$/)
    expect(r.listed).toMatch(
      /Bookmarks: 1\n- \S+: \[\[rich\.epub#cfi=[^|]+\|Notes\]\] — second note, at the end of the book\./
    )
    expect(r.removed).toMatch(/^Removed the bookmark/)
    expect(r.after).not.toContain('Bookmarks:')
  })
})
