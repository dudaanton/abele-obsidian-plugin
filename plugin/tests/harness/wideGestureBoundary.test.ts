import { expect, it, vi } from 'vitest'
import { wideScript } from '../e2e/helpers/chatScrollWide'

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
  expect(matrix).toContain('Math.ceil(el.scrollHeight / Math.abs(delta))')
  expect(matrix.indexOf('stepLimit = Math.max(stepLimit, sweepSteps())', loop)).toBeGreaterThan(
    loop
  )
  expect(lease).toBeGreaterThan(loop)
  expect(matrix.indexOf('await wheelStep', lease)).toBeGreaterThan(lease)
  expect(matrix.indexOf('report.wideSteps.push', lease)).toBeGreaterThan(lease)
})
