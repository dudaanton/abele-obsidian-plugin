import { expect, it } from 'vitest'
import { readerTapPoint } from '../e2e/helpers/readerTapPoint'

it('rejects buffered marks on the next page and marks covered by host chrome', () => {
  let covered = false
  const frame = {
    getBoundingClientRect: () => ({ left: 10, top: 50, width: 300, height: 600 }),
    ownerDocument: { elementFromPoint: () => (covered ? {} : frame) },
    getRootNode: () => ({}),
  }
  const doc = {
    defaultView: { frameElement: frame, innerWidth: 300, innerHeight: 600 },
    elementFromPoint: () => ({}),
  } as unknown as Document
  expect(readerTapPoint(doc, { left: 320, top: 40, width: 40, height: 20 })).toBeNull()
  const word = { left: 20, top: 40, width: 40, height: 20 }
  expect(readerTapPoint(doc, word)).toEqual({ x: 50, y: 100 })
  covered = true
  expect(readerTapPoint(doc, word)).toBeNull()
})

it('accepts a reader frame inside a closed shadow root, with host hit-test retargeting', () => {
  const host = { getRootNode: () => ({}) }
  const frame = {
    getRootNode: () => ({ host }),
    getBoundingClientRect: () => ({ left: 10, top: 50 }),
    ownerDocument: { elementFromPoint: () => host },
  }
  const doc = {
    defaultView: { frameElement: frame, innerWidth: 300, innerHeight: 600 },
    elementFromPoint: () => ({}),
  } as unknown as Document
  expect(readerTapPoint(doc, { left: 20, top: 40, width: 40, height: 20 })).toEqual({
    x: 50,
    y: 100,
  })
})
