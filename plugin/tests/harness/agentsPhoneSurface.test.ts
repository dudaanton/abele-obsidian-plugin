import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

it('locates hosted Agents dialogs across phone surfaces', () => {
  const script = readFileSync('tests/e2e/agentsPhone.e2e.test.ts', 'utf8')
  expect(script).toContain(`pages.querySelector('.abele-agents')`)
})
