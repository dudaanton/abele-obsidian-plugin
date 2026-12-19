// @vitest-environment node
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { expect, it } from 'vitest'
import { createFixtureTab } from '../e2e/helpers/phoneFixtureWorkspace'
import { nodeImageJournal } from '../helpers/nodeImageJournal'

it.each(
  ['chatImagePaging', 'nodeChatImagePaging'].flatMap((name) =>
    [false, true].map((phone) => ({ name, phone }))
  )
)('parses $name browser probe; phone: $phone', ({ name, phone }) => {
  const source = readFileSync(new URL(`../e2e/${name}.e2e.test.ts`, import.meta.url), 'utf8')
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
    'nodeImageJournal',
    `return ${probes[0]}`
  )(createFixtureTab, '/sample/shots', phone ? 'phone' : 'desktop', () => phone, nodeImageJournal)
  expect(() => new Function(`return ${script}`)).not.toThrow()
})
