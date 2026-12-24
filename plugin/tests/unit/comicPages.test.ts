/** Which files of a comic archive are its pages (`vendor/foliate-js/comic-book.js`). */
import { expect, it } from 'vitest'
import { zipSync } from 'fflate'
import { makeComicBook } from '@/vendor/foliate-js/comic-book.js'
import { openZip } from '@/reader/zipLoader'

const pages = (...names: string[]) =>
  makeComicBook(
    openZip(zipSync(Object.fromEntries(names.map((name) => [name, new Uint8Array([1])])))),
    { name: 'sample.cbz' }
  ).sections.map((section) => section.id)

it('counts pictures whatever the case of their extension', () => {
  expect(pages('1.JPG', '2.jpg', '10.Png')).toEqual(['1.JPG', '2.jpg', '10.Png'])
})

it('leaves out what a Mac puts beside each picture', () => {
  expect(
    pages('book/1.jpg', 'book/2.jpg', 'book/._2.jpg', '__MACOSX/book/._1.jpg', '__MACOSX/3.jpg')
  ).toEqual(['book/1.jpg', 'book/2.jpg'])
})

it('keeps a picture whose own name starts with a dot or an underscore', () => {
  expect(pages('_cover.jpg', '.1.jpg')).toHaveLength(2)
})
