import { createFixtureTab } from './helpers/phoneFixtureWorkspace'
/** Discussion markers must leave glyphs readable without leaving their text column. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { evalJson, evalLong, evalRaw, hasTestApi, isObsidianRunning } from './helpers/obsidianCli'
import { onPhone, targets } from './helpers/target'
import { shotDir } from './helpers/shots'
import { WAIT_PRELUDE } from './helpers/wait'
import { buildJustifiedEpub } from '../fixtures/books/justifiedBook'

targets('desktop', 'phone')
const available = isObsidianRunning() && hasTestApi()
const DIR = `Sample comment marker placement ${Date.now()}`
const BOOK = `${DIR}/sample-book.epub`
const SHOTS = shotDir('abele-comment-marker-placement')

// Keep the complete paragraph on one visible page, including its short final line. No book's
// text is used. Retain the normal EPUB packaging so the probe opens the production reader.
const files = unzipSync(buildJustifiedEpub())
files['OEBPS/content.opf'] = strToU8(
  strFromU8(files['OEBPS/content.opf']).replace(
    'urn:uuid:abele-justified-book',
    `urn:uuid:sample-comment-marker-${Date.now()}`
  )
)
files['OEBPS/c1.xhtml'] = strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" lang="ru"><head><title>Sample passage</title>
<link rel="stylesheet" type="text/css" href="style.css"/></head><body>
<p id="sample-passage">Утром садовник открыл калитку и увидел маленькую птицу на ветке. За оградой тихо шумели деревья и блестела река. Он поставил корзину около скамейки и стал рассматривать цветы вдоль дорожки. Вскоре над садом поднялось солнце.</p>
<p>Потом по дорожке прошёл сосед и остановился возле старого дерева.</p>
</body></html>`)
files['OEBPS/style.css'] = strToU8(
  'body { font-family: serif; } p { text-align: justify; text-indent: 0; margin: 0 0 1em; }'
)
const EPUB = Buffer.from(zipSync({ ...files, mimetype: [files.mimetype, { level: 0 }] })).toString(
  'base64'
)

type Box = {
  left: number
  top: number
  right: number
  bottom: number
  width: number
  height: number
}
type Placement = {
  name: string
  text: string
  expectedText: string
  marker: Box
  anchor: Box
  column: Box
  frame: Box
  overlaps: number
  hit: string
  cfi: string
  followingOnLine: boolean
  initialFollowingOnLine: boolean
  initialLine: number
  lines: number
  fontSize: number
}
type Report = { error?: string; width: number; justified: boolean; placements: Placement[] }
type Backup = {
  reader: unknown
  eink: unknown
  panels: boolean[]
  places: { path: string; text: string | null }
}

describe.skipIf(!available)('book comment marker placement', () => {
  let backup: Backup | undefined
  let size: number[] | undefined
  let zoom: number | undefined

  beforeAll(async () => {
    backup = JSON.parse(
      await evalLong(`(async () => {
        const cfg = window.__abeleTest.AbeleConfig.getInstance()
        const path = cfg.reader.placesPath || 'abele-book-places.json'
        const file = app.vault.getFileByPath(path)
        return JSON.stringify({ reader: cfg.reader, eink: window.__abeleTest.reader.eink.state(),
          panels: [app.workspace.leftSplit.collapsed, app.workspace.rightSplit.collapsed],
          places: { path, text: file ? await app.vault.read(file) : null } })
      })()`)
    ) as Backup
    if (!onPhone()) {
      size = evalJson<number[]>(`require('@electron/remote').getCurrentWindow().getContentSize()`)
      zoom = evalJson<number>(`require('@electron/remote').getCurrentWebContents().getZoomFactor()`)
      evalRaw(`require('@electron/remote').getCurrentWebContents().setZoomFactor(1)`)
      evalRaw(`require('@electron/remote').getCurrentWindow().setContentSize(390, 844)`)
    }
    evalRaw(`(async () => {
      const cfg = window.__abeleTest.AbeleConfig.getInstance()
      app.workspace.leftSplit.collapse(); app.workspace.rightSplit.collapse()
      window.__abeleTest.reader.eink.set({ on: false })
      cfg.reader = { ...cfg.reader, flow: 'paginated', columns: 1, font: 'serif', fontSize: 100,
        lineHeight: 1.65, margin: 'normal', maxWidth: 1000, bookStyles: true, notesTo: 'book', bookNotes: {} }
      await cfg.saveSettings()
      if (app.vault.getAbstractFileByPath(${JSON.stringify(DIR)})) throw Error('Fixture folder already exists')
      await app.vault.createFolder(${JSON.stringify(DIR)})
      const bytes = Uint8Array.from(atob(${JSON.stringify(EPUB)}), c => c.charCodeAt(0))
      await app.vault.createBinary(${JSON.stringify(BOOK)}, bytes.buffer)
      return 'ok'
    })()`)
  }, 90000)

  afterAll(async () => {
    if (!backup) return
    try {
      evalRaw(`(() => {
        for (const leaf of app.workspace.getLeavesOfType('abele-book'))
          if (leaf.view.file?.path === ${JSON.stringify(BOOK)}) leaf.detach()
        return 'ok'
      })()`)
      evalRaw(`(async () => {
        const saved = ${JSON.stringify(backup)}
        const cfg = window.__abeleTest.AbeleConfig.getInstance()
        cfg.reader = saved.reader; await cfg.saveSettings()
        window.__abeleTest.reader.eink.set(saved.eink)
        const folder = app.vault.getAbstractFileByPath(${JSON.stringify(DIR)})
        if (folder) await app.vault.delete(folder, true)
        const file = app.vault.getFileByPath(saved.places.path)
        if (saved.places.text !== null) {
          if (file) await app.vault.modify(file, saved.places.text)
          else await app.vault.create(saved.places.path, saved.places.text)
        } else if (file) await app.vault.delete(file)
        if (!saved.panels[0]) app.workspace.leftSplit.expand()
        if (!saved.panels[1]) app.workspace.rightSplit.expand()
        return 'ok'
      })()`)
    } finally {
      if (!onPhone() && size)
        evalRaw(
          `(() => { require('@electron/remote').getCurrentWindow().setContentSize(${size[0]}, ${size[1]}); require('@electron/remote').getCurrentWebContents().setZoomFactor(${zoom ?? 1}); return 'ok' })()`
        )
    }
  }, 90000)

  it('keeps mid-line, line-end and paragraph-end markers inside the column and clear of every glyph', async () => {
    const report = JSON.parse(
      await evalLong(
        `(async () => {
        ${WAIT_PRELUDE}
        try {
          const ready = async (fn, label) => {
            const value = await until(fn, 15000)
            if (!value) throw Error('Timed out: ' + label)
            return value
          }
          ${!onPhone() ? `await ready(() => innerWidth === 390 && innerHeight === 844, 'phone-size desktop viewport')` : ''}
          let main
          app.workspace.iterateRootLeaves(leaf => { if (!main) main = leaf })
          if (main) app.workspace.setActiveLeaf(main, { focus: false })
          const leaf = (${createFixtureTab})(app.workspace)
          await leaf.setViewState({ type: 'abele-book', state: { file: ${JSON.stringify(BOOK)} }, active: true })
          const v = await ready(() => leaf.view.model?.status === 'ready' && leaf.view.reading && leaf.view, 'reader')
          v.model.panel = false
          await v.engine.goTo(0)
          const content = await ready(() => v.engine.renderer.getContents().find(c =>
            c.doc?.getElementById('sample-passage') && c.overlayer?.element), 'chapter overlay')
          const doc = content.doc
          await doc.fonts.ready
          // The lines are read once: from the page as laid out last, with nothing beside it.
          await ready(() => !v.contentEl.querySelector('.abele-book-reader__panel') &&
            v.layout.completed === v.layout.requested, 'page laid out')
          const p = doc.getElementById('sample-passage')
          const node = p.firstChild
          const makeRange = (from, to) => {
            const range = doc.createRange(); range.setStart(node, from); range.setEnd(node, to); return range
          }
          const box = r => ({left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height})
          const frame = box(doc.defaultView.frameElement.getBoundingClientRect())
          const hostBox = r => box({left:r.left+frame.left,top:r.top+frame.top,right:r.right+frame.left,
            bottom:r.bottom+frame.top,width:r.width,height:r.height})
          // Infer lines from independent per-character ranges, never from annotation geometry.
          const lines = []
          for (let i=0; i<node.length; i++) {
            if (!node.data[i].trim()) continue
            const r = makeRange(i,i+1).getBoundingClientRect()
            let line = lines.find(line => Math.abs(line.top-r.top)<1)
            if (!line) { line={top:r.top, chars:[]}; lines.push(line) }
            line.chars.push(i)
          }
          if (lines.length < 3) throw Error('Fixture needs at least three lines at phone width')
          const words = [...node.data.matchAll(/[^\\s]+/g)].map(m => ({from:m.index,to:m.index+m[0].length}))
          const firstLineWords = words.filter(w => lines[0].chars.includes(w.from) && lines[0].chars.includes(w.to-1))
          if (firstLineWords.length < 3) throw Error('Fixture needs at least three whole words on its first line')
          const cases = [
            {name:'mid-line',word:firstLineWords[Math.floor((firstLineWords.length-1)/2)],line:0},
            {name:'line-end',word:words.find(w => w.to-1 === lines[0].chars.at(-1)),line:0},
            {name:'paragraph-end',word:words.at(-1),line:lines.length-1},
          ]
          // Keep logical locations before layout-only wrappers split text nodes. Resolve these
          // independently again after reflow, as a saved discussion is resolved on reopening.
          for (const entry of cases) {
            if (!entry.word) throw Error('Could not locate whole word at ' + entry.name)
            entry.cfi = v.engine.getCFI(content.index,makeRange(entry.word.from,entry.word.to))
            entry.expectedText = makeRange(entry.word.from,entry.word.to).toString()
            const following = words.find(w => w.from > entry.word.to)
            entry.followingCfi = following && v.engine.getCFI(content.index,makeRange(following.from,following.to))
            entry.initialFollowingOnLine = !!following && Math.abs(makeRange(following.from,following.to).getBoundingClientRect().top-lines[entry.line].top)<1
          }
          const placements = []
          for (const entry of cases) {
            const cfi = entry.cfi
            const resolve = cfi => v.engine.resolveNavigation(cfi).anchor(doc)
            const currentRange = () => resolve(cfi)
            let range = currentRange()
            // The production annotation path, with an invented discussion id; no provider runs.
            v.reading.marks.set([{ cfi, text:String(range), color:'purple', plain:true,
              discussion:'sample', comment:'', label:entry.name }])
            const overlay = content.overlayer.element
            await ready(() => {
              range = currentRange()
              const r = [...range.getClientRects()].at(-1)
              return overlay.querySelectorAll('.abele-discussion-bubble').length === 1 &&
                content.overlayer.hitTest({x:(r.left+r.right)/2,y:(r.top+r.bottom)/2})[0] === cfi
            }, entry.name+' bubble')
            let previous = ''
            await ready(() => {
              range = currentRange()
              const geometry = JSON.stringify([box(overlay.querySelector('.abele-discussion-bubble').getBoundingClientRect()),
                box(range.getBoundingClientRect())])
              const stable = geometry === previous; previous = geometry; return stable
            }, entry.name+' stable geometry')
            const marker = box(overlay.querySelector('.abele-discussion-bubble').getBoundingClientRect())
            const anchor = hostBox([...range.getClientRects()].at(-1))
            const column = hostBox([...p.getClientRects()].find(r => r.top <= anchor.top-frame.top && r.bottom >= anchor.bottom-frame.top))
            let overlaps = 0
            const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT)
            while (walker.nextNode()) {
              const text = walker.currentNode
              for (let i=0; i<text.length; i++) {
                if (!text.data[i].trim()) continue
                const glyph = doc.createRange(); glyph.setStart(text,i); glyph.setEnd(text,i+1)
                for (const rect of glyph.getClientRects()) {
                  const r = hostBox(rect)
                  if (marker.left < r.right && marker.right > r.left && marker.top < r.bottom && marker.bottom > r.top) overlaps++
                }
              }
            }
            const localAnchor = [...range.getClientRects()].at(-1)
            const hit = content.overlayer.hitTest({x:(localAnchor.left+localAnchor.right)/2,y:(localAnchor.top+localAnchor.bottom)/2})[0]
            const followingOnLine = !!entry.followingCfi && Math.abs(resolve(entry.followingCfi).getBoundingClientRect().top-localAnchor.top)<1
            placements.push({name:entry.name,text:String(range),expectedText:entry.expectedText,marker,anchor,column,frame,overlaps,hit,cfi,
              followingOnLine,initialFollowingOnLine:entry.initialFollowingOnLine,initialLine:entry.line,lines:lines.length,fontSize:parseFloat(doc.defaultView.getComputedStyle(p).fontSize)})
            ${onPhone() ? `await window.__e2eHost.shot(${JSON.stringify(SHOTS)} + '/' + entry.name + '-phone.png')` : `const image = await require('@electron/remote').getCurrentWebContents().capturePage(); require('fs').writeFileSync(${JSON.stringify(SHOTS)} + '/' + entry.name + '-phone-size.png', image.toPNG())`}
          }
          return JSON.stringify({width:innerWidth,justified:doc.defaultView.getComputedStyle(p).textAlign==='justify',placements})
        } catch (error) { return JSON.stringify({error:String(error?.stack || error)}) }
      })()`,
        90000
      )
    ) as Report
    expect(report.error).toBeUndefined()
    expect(report.width).toBeGreaterThanOrEqual(320)
    expect(report.width).toBeLessThanOrEqual(450)
    expect(report.justified).toBe(true)
    expect(report.placements.map((p) => p.name)).toEqual(['mid-line', 'line-end', 'paragraph-end'])
    for (const placement of report.placements) {
      const { name, marker, anchor, column, frame } = placement
      const detail = `${name}: ${JSON.stringify(placement)}`
      expect(marker.width, detail).toBeGreaterThan(0)
      expect(marker.height, detail).toBeGreaterThan(0)
      expect(placement.overlaps, detail).toBe(0)
      // Check the actual text-column fragment, not just the wider iframe or screen.
      for (const bounds of [column, frame]) {
        expect(marker.left, detail).toBeGreaterThanOrEqual(bounds.left)
        expect(marker.right, detail).toBeLessThanOrEqual(bounds.right)
        expect(marker.top, detail).toBeGreaterThanOrEqual(bounds.top)
        expect(marker.bottom, detail).toBeLessThanOrEqual(bounds.bottom)
      }
      expect(placement.hit, detail).toBe(placement.cfi)
      expect(placement.text, detail).toBe(placement.expectedText)
      expect(marker.bottom, detail).toBeLessThanOrEqual(anchor.bottom)
      expect(marker.bottom, detail).toBeGreaterThanOrEqual(anchor.top - placement.fontSize)
      expect(marker.left - anchor.right, detail).toBeGreaterThanOrEqual(0)
      expect(marker.left - anchor.right, detail).toBeLessThanOrEqual(4)
      expect(Math.abs(marker.top - anchor.top), detail).toBeLessThanOrEqual(1)
    }
    expect(report.placements[0].followingOnLine).toBe(true)
    // Reserving space may move the last word together with its marker to the following line.
    expect(report.placements[1].initialFollowingOnLine).toBe(false)
    expect(report.placements[2].initialLine).toBe(report.placements[2].lines - 1)
  }, 120000)
})
