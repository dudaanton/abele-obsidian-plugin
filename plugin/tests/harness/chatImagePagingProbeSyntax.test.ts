// @vitest-environment node
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { expect, it } from 'vitest'
import { createFixtureTab } from '../e2e/helpers/phoneFixtureWorkspace'

it.each([false, true])('parses the image paging browser probe; phone: %s', (phone) => {
  const source = readFileSync(
    new URL('../e2e/chatImagePaging.e2e.test.ts', import.meta.url),
    'utf8'
  )
  const tree = ts.createSourceFile('paging.ts', source, ts.ScriptTarget.Latest, true)
  const probes: string[] = []
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && node.expression.getText(tree) === 'evalLong')
      probes.push(node.arguments[0].getText(tree))
    ts.forEachChild(node, visit)
  }
  visit(tree)
  expect(probes).toHaveLength(1)
  const script = new Function(
    'createFixtureTab',
    'shots',
    'layout',
    'onPhone',
    `return ${probes[0]}`
  )(createFixtureTab, '/sample/shots', phone ? 'phone' : 'desktop', () => phone)
  expect(() => new Function(`return ${script}`)).not.toThrow()
})
