import { modalDismiss } from '../e2e/helpers/modalDismiss'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { expect, it } from 'vitest'
import { nodeFixtureRegistryCleanup } from '../e2e/helpers/nodePathRegistry'

it('parses every emitted folder recovery browser script', () => {
  const source = readFileSync('tests/e2e/nodeFolderRecovery.e2e.test.ts', 'utf8')
  const tree = ts.createSourceFile('recovery', source, ts.ScriptTarget.Latest, true)
  const scope: Record<string, unknown> = {
    modalDismiss,
    JSON,
    resolve: (...parts: string[]) => parts.join('/'),
    shots: '/sample/shots',
    name: 'sample',
    repo: '/sample/repository',
    port: 12345,
    token: 'sample-token',
    nodeFixtureRegistryCleanup,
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
      const descriptionRead = 'const description=await client.describe();'
      if (script.includes(descriptionRead)) {
        const guard = new Function(
          'description',
          script.slice(
            script.indexOf(descriptionRead) + descriptionRead.length,
            script.indexOf('const project=')
          )
        )
        for (const node_version of ['0.4.85', '0.4.86', '0.4.100', '0.5.0', '1.0.0'])
          expect(() => guard({ node_version })).not.toThrow()
        for (const node_version of [
          '0.4.84',
          '0.4.9',
          '0.3.999',
          '0.4.85-beta.1',
          'invalid',
          undefined,
        ])
          expect(() => guard({ node_version })).toThrow('0.4.85')
      }
      count++
    }
    ts.forEachChild(node, visit)
  }
  visit(tree)
  expect(count).toBe(7)
})
