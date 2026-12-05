import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { scrollMatrixPartitions } from '../e2e/helpers/chatScrollMatrixPartitions'

it('runs every device, size, and streaming state in exactly one release matrix file', () => {
  const states = ['idle', 'text', 'running-tool', 'finished-tool', 'finished-reply']
  const cases = ['wheel', 'touch'].flatMap((input) =>
    ['short', 'medium', 'long'].flatMap((size) =>
      states.map((state) => `${input}/${size}/${state}`)
    )
  )
  const indices = scrollMatrixPartitions.map((_, index) => index)
  for (const index of indices) {
    const name = index === 0 ? 'chatStreamScrollUp' : `chatStreamScrollUp${index}`
    const source = readFileSync(join(__dirname, '../e2e', `${name}.e2e.test.ts`), 'utf8')
    expect(source).toContain(`scrollMatrixPartitions[${index}]`)
  }
  for (const scenario of cases)
    expect(
      scrollMatrixPartitions.filter((pattern) => new RegExp(pattern).test(scenario)),
      scenario
    ).toHaveLength(1)
})
