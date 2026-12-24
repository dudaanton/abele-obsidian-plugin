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
})

it('a section without a page is left as it is by the cleaning', () => {
  const book = { sections: [{ linear: 'no' }] } as unknown as FoliateBook
  expect(() => cleanSections(book)).not.toThrow()
})
