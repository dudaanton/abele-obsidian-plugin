import { expect, it } from 'vitest'
import { measureMathLabel, parseMathLabel } from '../../src/math/labels'

it('parses Unicode indices and measures their full extent', () => {
  const runs = parseMathLabel('ΔR_{вх}^2')
  expect(runs).toEqual([
    { text: 'ΔR', script: 'normal' },
    { text: 'вх', script: 'sub' },
    { text: '2', script: 'super' },
  ])
  expect(measureMathLabel(runs, (text) => text.length)).toEqual({
    width: expect.closeTo(4.16),
    top: -1.02,
    bottom: expect.closeTo(0.444),
  })
  expect(parseMathLabel('R_{x')).toEqual([{ text: 'R_{x', script: 'normal' }])
})
