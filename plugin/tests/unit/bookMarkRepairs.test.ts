import { describe, expect, it, vi } from 'vitest'
import { pageOf } from '../helpers/pageDocument'
import { findQuote } from '@/reader/bookQuote'
import { BookMarks } from '@/reader/marks'
import type { Highlight } from '@/reader/highlights'
import { fromRange, parse, toRange } from '@/vendor/foliate-js/epubcfi.js'

vi.mock('@/reader/vocab/vocabMarks', () => ({ VocabMarks: class { redraw() {} } }))
const h = (cfi: string, text: string): Highlight => ({ cfi, text, color: 'yellow', comment: '', label: 'Part' })
const flush = async () => { await Promise.resolve(); await Promise.resolve() }

describe('known misplaced marks', () => {
  it('keeps the stored annotation identity, proposes a verified destination only once, and invalidates quote edits', async () => {
    const doc = pageOf('<p>Ordinary opening sentence.</p><p>Fabricated later sentence.</p>')
    const old = fromRange(findQuote(doc, 'Ordinary opening sentence.')[0])
    const expected = fromRange(findQuote(doc, 'Fabricated later sentence.')[0])
    const added = vi.fn(async () => {})
    const engine = new EventTarget() as EventTarget & Record<string, unknown>
    engine.renderer = { getContents: () => [{ index: 0, doc }] }
    engine.resolveNavigation = (cfi: string) => ({ index: 0, anchor: (d: Document) => toRange(d, parse(cfi)) })
    engine.getCFI = (_: number, r: Range) => fromRange(r)
    engine.addAnnotation = added
    engine.deleteAnnotation = vi.fn(async () => {})
    const marks = new BookMarks(engine as never, document.body, false, () => {})
    const changed = vi.fn()
    marks.onRepairsChanged = changed
    marks.set([h(old, 'Fabricated later sentence.')])
    await flush()
    expect(added).toHaveBeenCalledWith({ value: old, cfi: expected })
    expect(marks.repairs()).toMatchObject([{ cfi: old, suggested: expected }])
    marks.redraw()
    await flush()
    expect(changed).toHaveBeenCalledTimes(1)
    engine.renderer = { getContents: () => [] }
    marks.redraw()
    await flush()
    expect(marks.repairs()).toMatchObject([{ cfi: old, suggested: expected }])
    engine.renderer = { getContents: () => [{ index: 0, doc }] }
    marks.set([h(old, 'Ordinary opening sentence.')])
    await flush()
    expect(marks.repairs()).toEqual([])
    marks.set([])
    expect(marks.repairs()).toEqual([])
  })

  it('does not revive a removed mark when its asynchronous drawing finishes late', async () => {
    const doc = pageOf('<p>Ordinary beginning words.</p><p>Fabricated ending words.</p>')
    const old = fromRange(findQuote(doc, 'Ordinary beginning words.')[0])
    let finish: () => void = () => {}
    const engine = Object.assign(new EventTarget(), {
      renderer: { getContents: () => [{ index: 0, doc }] },
      resolveNavigation: (cfi: string) => ({ index: 0, anchor: (d: Document) => toRange(d, parse(cfi)) }),
      getCFI: (_: number, range: Range) => fromRange(range),
      addAnnotation: () => new Promise<void>((resolve) => { finish = resolve }),
      deleteAnnotation: async () => {},
    })
    const marks = new BookMarks(engine as never, document.body, false, () => {})
    marks.set([h(old, 'Fabricated ending words.')])
    marks.set([])
    finish()
    await flush()
    expect(marks.repairs()).toEqual([])
  })

  it('draws a mark on its words when its place is past the end of the text there now', async () => {
    const doc = pageOf('<p>Short.</p><p>Fabricated later sentence.</p>')
    const expected = fromRange(findQuote(doc, 'Fabricated later sentence.')[0])
    const old = 'epubcfi(/4/2,/1:40,/1:66)'
    const added = vi.fn(async () => {})
    const engine = Object.assign(new EventTarget(), {
      renderer: { getContents: () => [{ index: 0, doc }] },
      resolveNavigation: (cfi: string) => ({ index: 0, anchor: (d: Document) => toRange(d, parse(cfi)) }),
      getCFI: (_: number, range: Range) => fromRange(range),
      addAnnotation: added,
      deleteAnnotation: async () => {},
    })
    expect(() => toRange(doc, parse(old))).toThrow()
    const marks = new BookMarks(engine as never, document.body, false, () => {})
    marks.set([h(old, 'Fabricated later sentence.')])
    await flush()
    expect(added).toHaveBeenCalledWith({ value: old, cfi: expected })
  })

  it('does not offer repairs for fixed-page books', async () => {
    const engine = Object.assign(new EventTarget(), {
      renderer: { getContents: () => [] },
      resolveNavigation: () => ({ index: 0 }),
      addAnnotation: vi.fn(),
    })
    const marks = new BookMarks(engine as never, document.body, true, () => {})
    marks.set([h('epubcfi(/4/2)', 'Invented quoted words.')])
    await flush()
    expect(marks.repairs()).toEqual([])
    expect(engine.addAnnotation).not.toHaveBeenCalled()
  })
})
