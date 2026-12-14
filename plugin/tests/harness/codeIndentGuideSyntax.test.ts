import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import ts from 'typescript'
import { createFixtureTab } from '../e2e/helpers/phoneFixtureWorkspace'
import {
  codeGuideClickTarget,
  codeGuideContentBounds,
  withCodeGuideSettings,
} from '../e2e/helpers/codeGuideProbe'

it.each(['preview', 'source'] as const)('parses the emitted %s guide probe', (mode) => {
  const tree = ts.createSourceFile(
    'codeIndentGuides',
    readFileSync('tests/e2e/codeIndentGuides.e2e.test.ts', 'utf8'),
    ts.ScriptTarget.Latest,
    true
  )
  let prelude = ''
  let template = ''
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(tree) === 'PRELUDE')
      prelude = node.initializer!.getText(tree)
    if (
      ts.isCallExpression(node) &&
      node.expression.getText(tree) === 'evalAsync' &&
      node.arguments[0]?.getText(tree).includes('const waitGuideState')
    )
      template = node.arguments[0].getText(tree)
    ts.forEachChild(node, visit)
  }
  visit(tree)
  expect(prelude).not.toBe('')
  expect(template).not.toBe('')
  const scope = {
    createFixtureTab,
    JSON,
    NOTE: 'sample-guide.md',
    CODE: 'sample code\n',
    CONTENT: 'Sample note\n',
    SHOTS: 'sample-shots',
    mode,
    source: mode === 'source',
    label: 'sample-guide',
    readingFacts: null,
    onPhone: () => false,
    codeGuideClickTarget,
    codeGuideContentBounds,
    withCodeGuideSettings,
  }
  const evaluate = (text: string, extra = {}) =>
    new Function(...Object.keys({ ...scope, ...extra }), `return ${text}`)(
      ...Object.values({ ...scope, ...extra })
    )
  const script = evaluate(template, { PRELUDE: evaluate(prelude) })
  expect(() => new Function(`return ${script}`)).not.toThrow()
})
