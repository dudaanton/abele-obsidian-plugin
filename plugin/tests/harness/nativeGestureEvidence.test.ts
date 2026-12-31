import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

const read = (file: string) => readFileSync('tests/e2e/' + file, 'utf8')

it('records dispatch and broker admission and release with a shared lease identity', () => {
  const input = read('helpers/nativeInput.ts')
  const broker = read('helpers/gestureLeaseBroker.mjs')
  expect(input).toContain("record('dispatch-start',")
  expect(input).toContain("record('dispatch-complete',")
  expect(input).toContain('release?.leaseId')
  expect(broker).toContain("record('admitted', id)")
  expect(broker).toContain("record('released', id)")
})
