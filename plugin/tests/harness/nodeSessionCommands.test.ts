// @vitest-environment node
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { expect, it } from 'vitest'
import { waitForBrowser } from '../e2e/helpers/browserReadiness'

it('waits for the settings command before reopening and clearing the fixture', async () => {
  const tree = ts.createSourceFile(
    'nodeSessions.ts',
    readFileSync('tests/e2e/nodeSessions.e2e.test.ts', 'utf8'),
    ts.ScriptTarget.Latest,
    true
  )
  let body = ''
  const visit = (node: ts.Node) => {
    if (ts.isNoSubstitutionTemplateLiteral(node) && node.text.includes("await pick('Plan')"))
      body = node.text
    ts.forEachChild(node, visit)
  }
  visit(tree)
  expect(body).not.toBe('')
  const calls: { method: string; params: unknown[] }[] = []
  let elapsed = 0
  let delivery: { at: number; send: () => void } | undefined
  const wait = async (ms: number) => {
    elapsed += ms
    if (delivery && elapsed >= delivery.at) {
      delivery.send()
      delivery = undefined
    }
  }
  const until = async (fn: () => unknown) => {
    for (let i = 0; i < 100; i++) {
      if (fn()) return
      await wait(10)
    }
    throw Error('Command did not arrive')
  }
  let bypass = true
  const result = await new Function(
    'open',
    'until',
    'wait',
    'menuTitles',
    'waitForUi',
    'shot',
    'pick',
    'window',
    'document',
    'escape',
    `return (async () => { ${body} })()`
  )(
    async (_state: string, allowBypass = true) => {
      bypass = allowBypass
      calls.length = 0
      return { querySelector: () => ({ click() {} }) }
    },
    until,
    wait,
    () => [{ title: bypass ? 'Bypass' : 'Bypass · turned off on this node', disabled: !bypass }],
    waitForBrowser,
    async () => 'saved',
    async () => {
      // Owner intent persistence can finish after the old menu's fixed 200ms delay.
      delivery = {
        at: elapsed + 350,
        send: () =>
          calls.push({
            method: 'session.configure',
            params: ['sample-live-session', { permission_mode: 'plan' }],
          }),
      }
      await wait(200)
    },
    { __abeleTest: { nodeSessionCalls: calls } },
    { querySelector: () => ({}) },
    async () => {}
  )
  expect(JSON.parse(result).sent).toContainEqual({
    method: 'session.configure',
    params: ['sample-live-session', { permission_mode: 'plan' }],
  })
})
