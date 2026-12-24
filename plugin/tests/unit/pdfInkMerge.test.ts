/**
 * A PDF page drawn on from two devices at once: what each drew stays, what each erased stays
 * erased, whenever the other's file arrives (`src/reader/ink/PdfInk.ts`, `inkMerge.ts`).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Notice, TFile, type App } from 'obsidian'
import { buildFakeVault, type FakeApp } from '../helpers/fakeVault'
import { deferred } from '../helpers/deferred'
import { PdfInk, flushOpenInk, flushInkWhenHidden } from '@/reader/ink/PdfInk'
import { mergeInk } from '@/reader/ink/inkMerge'
import { inkSvg, parseInkSvg } from '@/reader/ink/inkFile'
import type { InkStroke } from '@/reader/ink/stroke'
import { emptyBookModel } from '@/reader/model'

const BOOK = 'Papers/Paper.pdf'
const INK = 'Papers/Paper ink/Paper page 1.svg'
const INK_2 = 'Papers/Paper ink/Paper page 2.svg'

/** A stroke told apart by where it starts. */
const stroke = (x: number): InkStroke => ({
  tool: 'pen',
  color: 'black',
  size: 2,
  points: [x, 20, 0.5, x + 5, 40, 0.7],
})
const xs = (strokes: InkStroke[]) => strokes.map((s) => s.points[0])

interface Inner {
  add(index: number, stroke: InkStroke): void
  eraseAt(index: number, x: number, y: number, radius: number): void
  fileChanged(path: string): Promise<void>
  pages: Map<number, { strokes: InkStroke[] }>
}

let app: FakeApp
const open: PdfInk[] = []

/** One device's reader over the vault, its page 1 on screen. */
function device(over: FakeApp = app) {
  const doc = document.implementation.createHTMLDocument('')
  const meta = doc.createElement('meta')
  meta.setAttribute('name', 'viewport')
  meta.setAttribute('content', 'width=612, height=792')
  doc.head.append(meta)
  const ink = new PdfInk({
    app: over as unknown as App,
    file: over.vault.getAbstractFileByPath(BOOK),
    model: emptyBookModel(),
    pdf: { pageEvents: new EventTarget() },
    engine: { renderer: { getContents: () => [0, 1].map((index) => ({ doc, index })) } },
    stage: () => null,
    where: () => ({
      title: 'Paper',
      author: '',
      target: { to: 'book', path: '', template: '', alsoIn: [] },
    }),
  } as never)
  open.push(ink)
  const inner = ink as unknown as Inner
  return {
    ink,
    draw: (x: number, page = 0) => inner.add(page, stroke(x)),
    erase: (x: number) => inner.eraseAt(0, x, 20, 1),
    arrived: () => inner.fileChanged(INK),
    shown: () => xs(inner.pages.get(0)?.strokes ?? []),
    strokes: () => inner.pages.get(0)?.strokes ?? [],
  }
}

const put = async (...at: number[]) => {
  const text = inkSvg({ width: 612, height: 792, strokes: at.map(stroke) })
  const file = app.vault.getAbstractFileByPath(INK)
  if (file instanceof TFile) await app.vault.modify(file, text)
  else await app.vault.create(INK, text)
}
const kept = async (path = INK) => {
  const file = app.vault.getAbstractFileByPath(path)
  return file instanceof TFile ? xs(parseInkSvg(await app.vault.read(file))?.strokes ?? []) : null
}

beforeEach(() => {
  app = buildFakeVault([{ path: BOOK }])
  const a = app as unknown as Record<'fileManager' | 'metadataCache', Record<string, unknown>>
  a.fileManager.generateMarkdownLink = (f: TFile, _from: string, sub = '') => `[[${f.path}${sub}]]`
  a.metadataCache.fileToLinktext = (f: TFile) => f.path
})
afterEach(() => {
  for (const ink of open.splice(0)) ink.destroy()
  vi.restoreAllMocks()
})

describe('merging a page against the copy last read', () => {
  it('keeps what both sides added and drops what either erased', () => {
    const [a, b, c, d, e] = [1, 2, 3, 4, 5].map(stroke)
    expect(xs(mergeInk([a, b, c], [a, c, d], [b, c, e]))).toEqual([3, 4, 5])
  })

  it('takes one stroke added on both sides once, and keeps two drawn alike', () => {
    expect(xs(mergeInk([], [stroke(1)], [stroke(1), stroke(2)]))).toEqual([1, 2])
    expect(xs(mergeInk([stroke(1)], [stroke(1), stroke(1)], [stroke(1)]))).toEqual([1, 1])
  })

  it('keeps the strokes in hand themselves, which undo names', () => {
    const mine = stroke(1)
    expect(mergeInk([stroke(1)], [mine], [stroke(1), stroke(2)])[0]).toBe(mine)
  })
})

describe('a page drawn on here while another device writes it', () => {
  it('keeps both when the file arrives while strokes wait to be written', async () => {
    const mac = device()
    mac.draw(1)
    await put(50)
    await mac.arrived()
    expect(mac.shown()).toEqual([1, 50])
    await mac.ink.flush()
    expect((await kept())?.sort()).toEqual([1, 50])
  })

  it('keeps both when the vault never said the file changed', async () => {
    const mac = device()
    mac.draw(1)
    await put(50)
    await mac.ink.flush()
    expect(await kept()).toEqual([1, 50])
    expect(mac.shown()).toEqual([1, 50])
  })

  it('keeps a stroke drawn while the arrived file is being read, and undo of it', async () => {
    await put(50)
    const mac = device()
    await mac.ink.load()
    await put(50, 60)
    const held = deferred()
    const read = app.vault.read.bind(app.vault)
    vi.spyOn(app.vault, 'read').mockImplementationOnce(async (f) => {
      const text = await read(f)
      await held.promise
      return text
    })
    const arriving = mac.arrived()
    mac.draw(1)
    held.resolve()
    await arriving
    expect(mac.shown()).toEqual([50, 1, 60])
    mac.ink.undo()
    expect(mac.shown()).toEqual([50, 60])
    await mac.ink.flush()
    expect(await kept()).toEqual([50, 60])
  })

  it('keeps what lands between the read and the write', async () => {
    await put(50)
    const mac = device()
    await mac.ink.load()
    mac.draw(1)
    const process = app.vault.process.bind(app.vault)
    vi.spyOn(app.vault, 'process').mockImplementationOnce(async (f, fn) => {
      await put(50, 60)
      return process(f, fn)
    })
    await mac.ink.flush()
    expect(await kept()).toEqual([50, 1, 60])
    expect(mac.shown()).toEqual([50, 1, 60])
  })

  it('keeps what was drawn before the ink in the vault had been read', async () => {
    await put(50)
    const mac = device()
    const loading = mac.ink.load()
    mac.draw(1)
    await loading
    expect((await Promise.resolve(mac.shown())).sort()).toEqual([1, 50])
    await mac.ink.flush()
    expect((await kept())?.sort()).toEqual([1, 50])
  })

  it('writes both when the tab closes before the ink in the vault had been read', async () => {
    await put(50)
    const mac = device()
    const loading = mac.ink.load()
    mac.draw(1)
    mac.ink.destroy()
    await loading
    await mac.ink.flush()
    expect((await kept())?.sort()).toEqual([1, 50])
  })

  it('does not take a file it cannot read for a page with everything erased', async () => {
    await put(50)
    const mac = device()
    await mac.ink.load()
    mac.draw(1)
    await app.vault.modify(app.vault.getAbstractFileByPath(INK) as TFile, '')
    await mac.arrived()
    expect(mac.shown()).toEqual([50, 1])
    await mac.ink.flush()
    expect(await kept()).toEqual([50, 1])
  })

  /** The page's file as it is when only its start has arrived: `whole` strokes and part of one. */
  const cut = async (whole: number, ...at: number[]) => {
    const lines = inkSvg({ width: 612, height: 792, strokes: at.map(stroke) }).split('\n')
    const text = [...lines.slice(0, 2 + whole), lines[2 + whole].slice(0, 30)].join('\n')
    await app.vault.modify(app.vault.getAbstractFileByPath(INK) as TFile, text)
  }

  it('does not take the strokes missing from a file cut short for erased ones', async () => {
    await put(1, 2, 3, 4, 5)
    const mac = device()
    await mac.ink.load()
    mac.draw(6)
    await mac.ink.flush()
    await cut(3, 1, 2, 3, 4, 5, 6)
    await mac.arrived()
    expect(mac.shown()).toEqual([1, 2, 3, 4, 5, 6])
    mac.ink.undo()
    expect(mac.shown()).toEqual([1, 2, 3, 4, 5])
    mac.draw(7)
    await mac.ink.flush()
    expect(await kept()).toEqual([1, 2, 3, 4, 5, 7])
  })

  it('keeps the new strokes a file cut short does hold when it is written over', async () => {
    await put(1, 2, 3)
    const mac = device()
    await mac.ink.load()
    await cut(2, 50, 1, 2, 3)
    mac.draw(7)
    await mac.ink.flush()
    expect((await kept())?.sort()).toEqual([1, 2, 3, 50, 7])
    expect(mac.shown().sort()).toEqual([1, 2, 3, 50, 7])
  })

  it('still takes another device’s page as it is when nothing waits here', async () => {
    await put(50, 60)
    const mac = device()
    await mac.ink.load()
    await put(60, 70)
    await mac.arrived()
    expect(mac.shown()).toEqual([60, 70])
    await app.fileManager.trashFile(app.vault.getAbstractFileByPath(INK) as TFile)
    await mac.arrived()
    expect(mac.shown()).toEqual([])
  })
})

describe('a page whose file was deleted elsewhere before that was heard here', () => {
  const remove = () =>
    app.fileManager.trashFile(app.vault.getAbstractFileByPath(INK) as TFile) as Promise<void>

  it('keeps only what was drawn since the last save', async () => {
    await put(50)
    const mac = device()
    await mac.ink.load()
    mac.draw(1)
    await mac.ink.flush()
    mac.draw(2)
    await remove()
    await mac.ink.flush()
    await mac.arrived()
    expect(await kept()).toEqual([2])
    expect(mac.shown()).toEqual([2])
    mac.draw(3)
    await mac.ink.flush()
    expect(await kept()).toEqual([2, 3])
  })

  it('is not made again when nothing new is on it', async () => {
    await put(50, 60)
    const mac = device()
    await mac.ink.load()
    mac.erase(50)
    await remove()
    await mac.ink.flush()
    expect(await kept()).toBeNull()
    expect(mac.shown()).toEqual([])
  })

  it('keeps only the new strokes when writing them fails at first', async () => {
    await put(50)
    const mac = device()
    await mac.ink.load()
    mac.draw(1)
    await remove()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(app.vault, 'create').mockRejectedValueOnce(new Error('Sample file is locked'))
    await mac.ink.flush()
    expect(await kept()).toBeNull()
    await mac.ink.flush()
    expect(await kept()).toEqual([1])
  })

  it('is written whole when the file was only moved with its book', async () => {
    await put(50)
    const mac = device()
    await mac.ink.load()
    mac.draw(1)
    const file = app.vault.getAbstractFileByPath(INK) as TFile
    await app.fileManager.renameFile(file, 'Papers/Sample moved.svg')
    await mac.ink.flush()
    expect(await kept()).toEqual([50, 1])
  })
})

describe('two devices writing in turn', () => {
  it('ends with every stroke drawn on either and none erased on either', async () => {
    await put(100, 200, 300)
    const mac = device()
    const tablet = device()
    await mac.ink.load()
    await tablet.ink.load()

    mac.erase(100)
    mac.draw(10)
    tablet.erase(200)
    tablet.draw(20)
    await mac.ink.flush()
    expect(await kept()).toEqual([200, 300, 10])
    await tablet.ink.flush()
    expect(await kept()).toEqual([300, 20, 10])

    // The tablet's file reaches the other with another change waiting there.
    mac.erase(10)
    mac.draw(40)
    await mac.arrived()
    await mac.ink.flush()
    tablet.draw(60)
    await tablet.arrived()
    await tablet.ink.flush()
    await mac.arrived()
    expect((await kept())?.sort()).toEqual([20, 300, 40, 60])
    expect(mac.shown().sort()).toEqual([20, 300, 40, 60])
    expect(tablet.shown().sort()).toEqual([20, 300, 40, 60])
  })

  it('drops the file only when both left the page empty', async () => {
    await put(100)
    const mac = device()
    await mac.ink.load()
    mac.erase(100)
    await put(100, 200)
    await mac.ink.flush()
    expect(await kept()).toEqual([200])
    mac.erase(200)
    await mac.ink.flush()
    expect(await kept()).toBeNull()
  })
})

describe('a pause in drawing on a full page', () => {
  it('makes each stroke into text for the file once, and compares only the new ones anew', async () => {
    await put(...Array.from({ length: 50 }, (_, i) => i + 1))
    const mac = device()
    await mac.ink.load()
    mac.draw(100)
    await mac.ink.flush()
    const [first] = mac.strokes()
    const join = vi.spyOn(first.points, 'join')
    const compared = vi.spyOn(JSON, 'stringify')
    mac.draw(101)
    await mac.ink.flush()
    expect(join).toHaveBeenCalledTimes(1)
    // A stroke's key is a list that starts with its tool.
    expect(compared.mock.calls.filter(([v]) => Array.isArray(v) && v[0] === 'pen')).toHaveLength(1)
    expect(await kept()).toHaveLength(52)
  })
})

describe('ink that could not be written', () => {
  /** The first `times` writes of page 1's file fail. */
  const locked = (times: number) => {
    const create = app.vault.create.bind(app.vault)
    let left = times
    vi.spyOn(app.vault, 'create').mockImplementation(async (path: string, text: string) => {
      if (path === INK && left-- > 0) throw new Error('Sample file is locked')
      return create(path, text)
    })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    Notice.shown.length = 0
  }

  it('holds up no other page, is said once, and is written when it can be', async () => {
    vi.useFakeTimers()
    try {
      locked(3)
      const mac = device()
      mac.draw(1)
      mac.draw(2, 1)
      await mac.ink.flush()
      expect(await kept()).toBeNull()
      expect(await kept(INK_2)).toEqual([2])
      await vi.advanceTimersByTimeAsync(60_000)
      expect(await kept()).toEqual([1])
      expect(Notice.shown).toHaveLength(1)
      await vi.advanceTimersByTimeAsync(60_000)
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('is tried again after its tab has closed, and not for ever', async () => {
    vi.useFakeTimers()
    try {
      locked(2)
      const mac = device()
      mac.draw(1)
      mac.ink.destroy()
      await vi.advanceTimersByTimeAsync(60_000)
      expect(await kept()).toEqual([1])
      await app.fileManager.trashFile(app.vault.getAbstractFileByPath(INK) as TFile)
      locked(Infinity)
      const next = device()
      next.draw(1)
      next.ink.destroy()
      await vi.advanceTimersByTimeAsync(3600_000)
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('ink still unwritten when its tab closes', () => {
  /** Page 1's file fails to be written until it is let go. */
  const lockedUntilFreed = () => {
    const create = app.vault.create.bind(app.vault)
    let free = false
    vi.spyOn(app.vault, 'create').mockImplementation(async (path: string, text: string) => {
      if (path === INK && !free) throw new Error('Sample file is locked')
      return create(path, text)
    })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    Notice.shown.length = 0
    return () => void (free = true)
  }

  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  it('has all its tries after the close, however many failed before it', async () => {
    const free = lockedUntilFreed()
    const mac = device()
    mac.draw(1)
    await vi.advanceTimersByTimeAsync(40_000)
    mac.ink.destroy()
    await vi.advanceTimersByTimeAsync(1000)
    free()
    await vi.advanceTimersByTimeAsync(5000)
    expect(await kept()).toEqual([1])
    expect(Notice.shown).toHaveLength(1)
  })

  it('is said to be unsaved when the tries end, and still written when the app is hidden', async () => {
    const free = lockedUntilFreed()
    const mac = device()
    mac.draw(1)
    mac.ink.destroy()
    await vi.advanceTimersByTimeAsync(3600_000)
    expect(vi.getTimerCount()).toBe(0)
    expect(Notice.shown).toHaveLength(2)
    await flushOpenInk()
    expect(await kept()).toBeNull()
    expect(Notice.shown).toHaveLength(2)
    free()
    await flushOpenInk()
    expect(await kept()).toEqual([1])
  })

  it('is waited for on quitting when an earlier write has just ended', async () => {
    const mac = device()
    const held = deferred()
    const create = app.vault.create.bind(app.vault)
    vi.spyOn(app.vault, 'create').mockImplementation(async (path: string, text: string) => {
      if (path === INK) await held.promise
      return create(path, text)
    })
    mac.draw(2, 1)
    void mac.ink.flush()
    mac.draw(1)
    mac.ink.destroy()
    await vi.advanceTimersByTimeAsync(100)
    expect(await kept(INK_2)).toEqual([2])
    let quit = false
    const quitting = flushOpenInk().then(() => (quit = true))
    await vi.advanceTimersByTimeAsync(100)
    expect(quit).toBe(false)
    held.resolve()
    await quitting
    expect(await kept()).toEqual([1])
  })
})

describe('ink just drawn', () => {
  it('is written at once when the app is hidden, and on asking for every open PDF', async () => {
    const mac = device()
    const stop = flushInkWhenHidden(window)
    mac.draw(1)
    const state = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.waitFor(async () => expect(await kept()).toEqual([1]))
    state.mockRestore()
    stop()
    mac.draw(2)
    await flushOpenInk()
    expect(await kept()).toEqual([1, 2])
  })
})
