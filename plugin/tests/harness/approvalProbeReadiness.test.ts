import { modalDismiss } from '../e2e/helpers/modalDismiss'
// @vitest-environment node
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { expect, it, vi } from 'vitest'

it('waits for the previous continuation before replacing the next fake response', async () => {
  const source = readFileSync('tests/e2e/helpers/approvalFlowScript.ts', 'utf8')
  const tree = ts.createSourceFile('approval.ts', source, ts.ScriptTarget.Latest, true)
  let template = ''
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(tree) === 'approvalScript')
      template = (node.initializer as ts.ArrowFunction).body.getText(tree)
    ts.forEachChild(node, visit)
  }
  visit(tree)
  const script = new Function(
    'modalDismiss',
    'shots',
    'screen',
    'localRedirect',
    'phoneOrigin',
    `return ${template}`
  )(modalDismiss, '', 'sample', true, '')
  expect(() => new Function(script)).not.toThrow()
  const emitted = ts.createSourceFile('emitted.js', script, ts.ScriptTarget.Latest, true)
  let start = ''
  const findStart = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(emitted) === 'start')
      start = node.initializer!.getText(emitted)
    ts.forEachChild(node, findStart)
  }
  findStart(emitted)
  const session = {
    isBusy: true,
    pendingToolCalls: { value: [] },
    error: { value: '' },
    sendMessage: vi.fn(),
  }
  const readiness: boolean[] = []
  const scope = {
    session,
    card: () => null,
    until: async (fn: () => boolean) => {
      readiness.push(fn())
      session.isBusy = false
      expect(fn()).toBe(true)
    },
    wait: async () => {},
  }
  session.sendMessage.mockImplementation(() => {
    expect(session.isBusy).toBe(false)
  })
  await new Function(
    ...Object.keys(scope),
    `let stage, plan, requested; return (${start})('batch', [])`
  )(...Object.values(scope))
  expect(readiness[0]).toBe(false)
  expect(session.sendMessage).toHaveBeenCalledOnce()
})
