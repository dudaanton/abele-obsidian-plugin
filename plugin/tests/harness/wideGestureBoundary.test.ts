import { expect, it, vi } from 'vitest'
import { trackWideSweep, wideScript, wideTravel } from '../e2e/helpers/chatScrollWide'

vi.mock('../e2e/helpers/shots', () => ({
  shotDir: () => '/sample-shots',
  shotPath: () => '/sample-shots',
}))

it('acquires ownership inside the wheel step loop rather than around the matrix', () => {
  const source = wideScript()
  expect(() => new Function(`return ${source}`)).not.toThrow()
  const matrix = source.slice(source.indexOf('    report.wideSteps ='))
  const loop = matrix.indexOf('for (let n = 0; n < stepLimit; n++)')
  const lease = matrix.indexOf('await inputGesture(async () => {')
  expect(loop).toBeGreaterThanOrEqual(0)
  expect(matrix).toContain('const stepLimit = records.length * 12')
  expect(matrix.indexOf('trackProgress(el.scrollTop, firstRow)', loop)).toBeGreaterThan(loop)
  expect(matrix.indexOf('if (stalled >= 20)', loop)).toBeGreaterThan(loop)
  expect(lease).toBeGreaterThan(loop)
  expect(matrix.indexOf('await wheelStep', lease)).toBeGreaterThan(lease)
  expect(matrix.indexOf('report.wideSteps.push', lease)).toBeGreaterThan(lease)
})

it('counts progress through a prepend and rejects repeated movement within the same range', () => {
  const progress = trackWideSweep(-40)
  expect(progress(1000, 100)).toBe(0)
  expect(progress(960, 100)).toBe(0)
  expect(progress(980, 100)).toBe(1)
  expect(progress(960, 100)).toBe(2)
  expect(progress(1771, 80)).toBe(0)
  expect(progress(1731, 80)).toBe(0)
  expect(progress(1731, 80)).toBe(1)
})

it('charges boundary overshoot against the requested distance and allows independently measured short travel', () => {
  expect(Math.abs(80 - wideTravel(40, 80))).toBe(40)
  expect(wideTravel(40, 12)).toBe(12)
  expect(wideTravel(-40, 12)).toBe(-12)
  expect(wideScript()).toContain(')(delta, edgeRoom)')
})
