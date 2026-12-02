import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { expect, it } from 'vitest'

it('parses every emitted folder recovery browser script', () => {
  const source = readFileSync('tests/e2e/nodeFolderRecovery.e2e.test.ts', 'utf8')
  const tree = ts.createSourceFile('recovery', source, ts.ScriptTarget.Latest, true)
  const scope: Record<string, unknown> = {
    JSON,
    resolve: (...parts: string[]) => parts.join('/'),
    shots: '/sample/shots',
    name: 'sample',
    repo: '/sample/repository',
    port: 12345,
    token: 'sample-token',
  }
  let count = 0
  const emit = (code: string) =>
    new Function(...Object.keys(scope), `return ${code}`)(...Object.values(scope))
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(tree) === 'prelude')
      scope.prelude = emit(node.initializer!.getText(tree))
    if (ts.isCallExpression(node) && node.expression.getText(tree) === 'evalLong') {
      const script = emit(node.arguments[0].getText(tree))
      expect(() => new Function(`return ${script}`)).not.toThrow()
      count++
    }
    ts.forEachChild(node, visit)
  }
  visit(tree)
  expect(count).toBe(6)
})
