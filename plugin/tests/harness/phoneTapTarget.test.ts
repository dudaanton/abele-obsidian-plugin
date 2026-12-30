import { expect, it } from 'vitest'
import { phoneTapTarget } from '../e2e/helpers/phoneTapTarget'

it('scrolls the replacement drawer row only once its own document has laid it out', async () => {
  const frame = document.body.appendChild(document.createElement('iframe'))
  const doc = frame.contentDocument!
  const old = doc.body.appendChild(doc.createElement('div'))
  const replacement = doc.createElement('div')
  let ticks = 0
  let scrolled = false
  old.scrollIntoView = () => {}
  old.getBoundingClientRect = () => new DOMRect()
  replacement.scrollIntoView = () => {
    scrolled = true
  }
  replacement.getBoundingClientRect = () =>
    ticks < 3 ? new DOMRect() : new DOMRect(10, scrolled ? 100 : 700, 40, 20)
  doc.body.style.setProperty('--keyboard-height', '150px')
  doc.elementFromPoint = (_x, y) => (y === 110 ? replacement : null)
  try {
    const point = await phoneTapTarget(
      () => (ticks ? replacement : old),
      async () => {
        if (++ticks === 1) old.replaceWith(replacement)
        if (ticks > 20) throw new Error('Drawer row never scrolled')
      }
    )
    expect(point).toEqual({ x: 30, y: 110 })
  } finally {
    frame.remove()
  }
})

it('finds an exposed part of a drawing when a control covers its center', async () => {
  const drawing = document.createElement('div')
  const button = document.createElement('button')
  drawing.append(button)
  document.body.append(drawing)
  drawing.scrollIntoView = () => {}
  drawing.getBoundingClientRect = () => new DOMRect(80, 120, 200, 200)
  const original = document.elementFromPoint
  document.elementFromPoint = (_x, y) => (y >= 200 && y <= 240 ? button : drawing)
  try {
    const point = await phoneTapTarget(
      () => drawing,
      async () => {},
      1000,
      48
    )
    expect(point).toEqual({ x: 180, y: 170 })
  } finally {
    document.elementFromPoint = original
    drawing.remove()
  }
})

it('remeasures through keyboard reflow and waits for an uncovered live control', async () => {
  const el = document.createElement('input')
  document.body.append(el)
  let ticks = 0
  el.scrollIntoView = () => {}
  el.getBoundingClientRect = () =>
    ({
      left: 10,
      top: ticks < 4 ? 700 : 100,
      width: 20,
      height: 20,
      bottom: ticks < 4 ? 720 : 120,
    }) as DOMRect
  const original = document.elementFromPoint
  document.elementFromPoint = () => (ticks < 7 ? document.body : el)
  try {
    const result = await phoneTapTarget(
      () => el,
      async () => {
        ticks++
      }
    )
    expect(result).toEqual({ x: 20, y: 110 })
    expect(ticks).toBeGreaterThanOrEqual(13)
  } finally {
    document.elementFromPoint = original
    el.remove()
  }
})
