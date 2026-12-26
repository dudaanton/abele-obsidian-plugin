import { expect, it } from 'vitest'
import { distinctEmbeddedPages, pdfImageBounds } from '../e2e/helpers/pdfImageBounds'

it('uses nested PDF transforms and restores the previous graphics state', () => {
  const ops = {
    save: 1,
    restore: 2,
    transform: 3,
    paintImageXObject: 4,
    paintInlineImageXObject: 5,
  }
  const fnArray = [1, 3, 1, 3, 4, 2, 5, 2]
  const argsArray = [[], [100, 0, 0, 200, 8, 9], [], [0.5, 0, 0, 0.5, 2, 3], [], [], [], []]
  expect(pdfImageBounds({ fnArray, argsArray }, ops)).toEqual([
    [208, 609, 258, 709],
    [8, 9, 108, 209],
  ])
})

it('rejects duplicated and blank exported PDF pictures', () => {
  const page = (offset: number) => {
    const pixels = new Uint8ClampedArray(128 * 128 * 4).fill(255)
    for (let index = offset; index < offset + 160; index += 4) pixels[index] = 0
    return pixels
  }
  expect(distinctEmbeddedPages([page(0), page(0), page(0)])).toBe(false)
  expect(
    distinctEmbeddedPages([new Uint8ClampedArray(128 * 128 * 4).fill(255), page(0), page(0)])
  ).toBe(false)
  expect(distinctEmbeddedPages([page(0), page(200), page(200)])).toBe(true)
})
