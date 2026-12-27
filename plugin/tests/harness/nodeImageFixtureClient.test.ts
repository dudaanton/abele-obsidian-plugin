import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

it('installs image read fixtures on the client used by the node file port', () => {
  const script = readFileSync('tests/e2e/nodeChatImagePaging.e2e.test.ts', 'utf8')
  expect(script).toContain('const client=imagePort().client')
})
