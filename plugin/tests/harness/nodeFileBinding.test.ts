// @vitest-environment node
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

it('waits through asynchronous file binding before testing whether its read finished', () => {
  const source = readFileSync('tests/e2e/nodeFileScroll.e2e.test.ts', 'utf8')
  const match = source.match(/await until\(\(\)=>([^;]+),'File load'\)/)
  expect(match).not.toBeNull()
  const leaf: { view: { file?: { busy: { value: boolean } } } } = { view: {} }
  const ready = new Function('leaf', `return ${match![1]}`)
  expect(ready(leaf)).toBeFalsy()
  leaf.view.file = { busy: { value: true } }
  expect(ready(leaf)).toBeFalsy()
  leaf.view.file.busy.value = false
  expect(ready(leaf)).toBe(true)
})
