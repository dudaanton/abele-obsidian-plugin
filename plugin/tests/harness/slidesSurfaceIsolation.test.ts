import { phoneSurfaces } from '../e2e/helpers/phoneGestureDelivery'
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

const source = (file: string) => readFileSync('tests/e2e/' + file + '.ts', 'utf8')

it('checks the slides surface for a foreign modal before native input', () => {
  expect(source('slides.e2e.test')).toContain('surfaces.assertUnobstructed(viewer.viewport)')
})

it('rejects a foreground modal in another document before a viewport gesture', () => {
  const drawer = document.implementation.createHTMLDocument()
  Object.defineProperty(drawer, 'visibilityState', { value: 'visible' })
  const modal = drawer.body.appendChild(drawer.createElement('div'))
  modal.className = 'modal'
  Object.defineProperty(modal, 'getClientRects', { value: () => [{}] })
  const viewport = document.createElement('section')
  const surfaces = phoneSurfaces(() => [document, drawer], {})
  expect(() => surfaces.assertUnobstructed(viewport)).toThrow('modal in another document')
  modal.remove()
  expect(() => surfaces.assertUnobstructed(viewport)).not.toThrow()
})
