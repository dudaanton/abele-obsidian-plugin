/**
 * Kindle and Mobipocket books as the engine makes their pages (`vendor/foliate-js/mobi.js`) and the
 * reader takes them (`reader/otherFormats.ts`).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { strToU8 } from 'fflate'
import { MOBI } from '@/vendor/foliate-js/mobi.js'
import { cleanSections, openOtherFormat } from '@/reader/otherFormats'
import type { FoliateBook } from '@/vendor/foliate-js/view.js'
import { buildKf8, pdb, type Kf8Options } from '../fixtures/books/kf8'

const page = (body = '|', head = '') =>
  `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>T</title>${head}</head><body>${body}</body></html>`

const blobs = new Map<string, Blob>()
beforeEach(() => {
  blobs.clear()
  vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
    const url = `blob:test/${blobs.size}`
    blobs.set(url, blob as Blob)
    return url
  })
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())

const engine = (opts: Kf8Options) =>
  new MOBI({ unzlib: (data) => data }).open(new Blob([buildKf8(opts) as BlobPart]))
const textOf = async (book: FoliateBook, index: number) =>
  (await book.sections[index].createDocument!()).body.textContent
const shown = async (book: FoliateBook, index: number) =>
  blobs.get(await book.sections[index].load())!

describe('a Kindle book', () => {
  it('opens and reads its parts', async () => {
    const book = await engine({
      parts: [
        { skeleton: page(), fragment: '<p>First part.</p>' },
        { skeleton: page(), fragment: '<p>Second part.</p>' },
      ],
    })
    expect(await textOf(book, 0)).toBe('First part.')
    expect(await textOf(book, 1)).toBe('Second part.')
  })

  it('gives its stylesheets and drawings their types, without which they are refused', async () => {
    const book = await engine({
      parts: [
        {
          skeleton: page(
            '|',
            '<link rel="stylesheet" type="text/css" href="kindle:flow:0001?mime=text/css"/>'
          ),
          fragment: '<p><img src="kindle:flow:0002?mime=image/svg+xml"/></p>',
        },
      ],
      flows: [
        'p { color: red }',
        '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0h9v9z"/></svg>',
      ],
    })
    await shown(book, 0)
    expect([...blobs.values()].map((blob) => blob.type).slice(0, 2)).toEqual([
      'text/css',
      'image/svg+xml',
    ])
  })

  it('opens when one of its parts is a shell with nothing in it', async () => {
    const data = buildKf8({
      parts: [
        { skeleton: page(''), fragment: undefined },
        { skeleton: page(), fragment: '<p>After the empty one.</p>' },
      ],
    })
    const { book } = await openOtherFormat('mobi', 'book.azw3', data)
    expect(book.sections[0].linear).toBe('no')
    expect(await textOf(book, 1)).toContain('After the empty one.')
  })

  it('reads its parts right when several are asked for at once', async () => {
    const parts = Array.from({ length: 6 }, (_, i) => ({
      skeleton: page(),
      fragment: `<p>${`part ${i} `.repeat(20)}</p>`,
    }))
    const data = new Blob([buildKf8({ parts, recordSize: 128 }) as BlobPart])
    // A disk that answers a later request before an earlier one.
    let asked = 0
    const slow = {
      size: data.size,
      slice: (from?: number, to?: number) => ({
        arrayBuffer: async () => {
          for (let turns = asked++ % 2 ? 0 : 12; turns; turns--) await Promise.resolve()
          return data.slice(from, to).arrayBuffer()
        },
      }),
    }
    const book = await new MOBI({ unzlib: (bytes) => bytes }).open(slow as unknown as Blob)
    const read = await Promise.all(parts.map((_, i) => textOf(book, i)))
    expect(read).toEqual(parts.map((_, i) => `part ${i} `.repeat(20)))
  })

  it('goes on reading rightly after its file could not be read once', async () => {
    const fragment = `<p>${'steady words '.repeat(40)}</p>`
    const data = new Blob([
      buildKf8({ parts: [{ skeleton: page(), fragment }], recordSize: 128 }) as BlobPart,
    ])
    let fail = false
    const flaky = {
      size: data.size,
      slice: (from?: number, to?: number) => ({
        arrayBuffer: async () => {
          if (fail) throw new Error('not readable now')
          return data.slice(from, to).arrayBuffer()
        },
      }),
    }
    const book = await new MOBI({ unzlib: (bytes) => bytes }).open(flaky as unknown as Blob)
    fail = true
    await expect(textOf(book, 0)).rejects.toThrow('not readable now')
    fail = false
    expect(await textOf(book, 0)).toBe('steady words '.repeat(40))
  })

  it('shows a part whose picture is missing, without the picture', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const book = await engine({
      parts: [
        {
          skeleton: page(),
          fragment: '<p>Words beside it.</p><img src="kindle:embed:000A?mime=image/jpeg"/>',
        },
      ],
    })
    expect(await (await shown(book, 0)).text()).toContain('Words beside it.')
  })

  it('shows a drawing with a picture in it every time the part has it', async () => {
    const drawing = '<img src="kindle:flow:0001?mime=image/svg+xml"/>'
    const book = await engine({
      parts: [{ skeleton: page(), fragment: `<p>${drawing}</p><p>${drawing}</p>` }],
      flows: [
        '<svg xmlns="http://www.w3.org/2000/svg"><image href="kindle:embed:0001?mime=image/png"/></svg>',
      ],
      resources: [strToU8('picture')],
    })
    const html = await (await shown(book, 0)).text()
    expect(html.match(/<svg/g)).toHaveLength(2)
  })
})

describe('a Kindle book with a damaged header', () => {
  /** The book with one 32-bit number of its metadata, counted from the start of it, changed. */
  const damaged = (...changes: [offset: number, value: number][]) => {
    const data = buildKf8({ parts: [{ skeleton: page(), fragment: '<p>Text.</p>' }] })
    const at = Buffer.from(data).indexOf('EXTH')
    const view = new DataView(data.buffer, data.byteOffset)
    for (const [offset, value] of changes) view.setUint32(at + offset, value)
    return new MOBI({ unzlib: (bytes) => bytes }).open(new Blob([data as BlobPart]))
  }

  it('is refused when it counts more metadata than it has, not read on past its end', async () => {
    await expect(damaged([8, 3])).rejects.toThrow('EXTH')
  })

  it('is not read over and over at an entry of no length', async () => {
    // The author, of no length, counted five times.
    const book = await damaged([8, 5], [12, 100], [16, 0])
    expect(book.metadata?.author).toHaveLength(1)
  })
})

describe('a part of a Kindle book that is not well-formed', () => {
  const parts = [
    { skeleton: page(), fragment: '<p>Broken <br> words.</p>' },
    { skeleton: page(), fragment: '<p>Whole words.</p>' },
  ]
  // The parser of the test environment forgives what the app's does not.
  beforeEach(() => {
    const parse = DOMParser.prototype.parseFromString
    vi.spyOn(DOMParser.prototype, 'parseFromString').mockImplementation(function (
      this: DOMParser,
      text,
      type
    ) {
      return type === 'application/xhtml+xml' && text.includes('<br>')
        ? parse.call(this, '<html><body><parsererror>bad</parsererror></body></html>', type)
        : parse.call(this, text, type)
    })
  })

  it('is read for search and the agent as it is shown', async () => {
    expect(await textOf(await engine({ parts }), 0)).toBe('Broken  words.')
  })

  it('does not change how the other parts are read', async () => {
    const book = await engine({ parts })
    expect((await shown(book, 0)).type).toBe('text/html')
    expect((await shown(book, 1)).type).toBe('application/xhtml+xml')
  })
})

describe('an old Mobipocket book', () => {
  /** Version 4: a header of 116 bytes, with the title where later ones keep their flags. */
  const build = (title: string) => {
    const text = strToU8('<html><body><p>All of the old book is here.</p></body></html>')
    const name = strToU8(title)
    const record0 = new Uint8Array(132 + name.length)
    const v = new DataView(record0.buffer)
    v.setUint16(0, 1)
    v.setUint32(4, text.length)
    v.setUint16(8, 1)
    v.setUint16(10, 4096)
    record0.set(strToU8('MOBI'), 16)
    v.setUint32(20, 116)
    v.setUint32(24, 2)
    v.setUint32(28, 65001)
    v.setUint32(36, 4)
    v.setUint32(84, 132)
    v.setUint32(88, name.length)
    v.setUint32(108, 0xffffffff)
    record0.set(name, 132)
    return new Blob([pdb([record0, text]) as BlobPart])
  }

  it.each([
    ['short', 'Old book'],
    ['long', 'An old book with a long name '.repeat(6)],
  ])('with a %s title keeps all of its text', async (_, title) => {
    const book = await new MOBI({ unzlib: (data) => data }).open(build(title))
    expect(book.metadata?.title).toBe(title)
    expect(await textOf(book, 0)).toContain('All of the old book is here.')
  })
})

it('a section without a page is left as it is by the cleaning', () => {
  const book = { sections: [{ linear: 'no' }] } as unknown as FoliateBook
  expect(() => cleanSections(book)).not.toThrow()
})
