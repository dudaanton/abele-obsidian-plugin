// @vitest-environment node
import { readFileSync } from 'node:fs'
import { Linter } from 'eslint'
import ts from 'typescript'
import { createFixtureTab } from '../e2e/helpers/phoneFixtureWorkspace'
import { expect, it } from 'vitest'

function emittedScripts() {
  const source = readFileSync('tests/e2e/scriptToolbar.e2e.test.ts', 'utf8')
  const tree = ts.createSourceFile('toolbar.ts', source, ts.ScriptTarget.Latest, true)
  const scope: Record<string, unknown> = { createFixtureTab, JSON, shotDir: () => '/sample/shots' }
  const constants = new Set([
    'DIR',
    'SCRIPTS',
    'NOTE',
    'SHOTS',
    'OFFERED',
    'HAND',
    'HEADED',
    'PLAIN',
    'PRELUDE',
  ])
  const evaluate = (expression: ts.Expression) =>
    new Function('createFixtureTab', ...Object.keys(scope), `return ${expression.getText(tree)}`)(
      createFixtureTab,
      ...Object.values(scope)
    )
  for (const statement of tree.statements) {
    if (!ts.isVariableStatement(statement)) continue
    for (const declaration of statement.declarationList.declarations) {
      const name = declaration.name.getText(tree)
      if (constants.has(name) && declaration.initializer)
        scope[name] = evaluate(declaration.initializer)
    }
  }
  const scripts: string[] = []
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && node.expression.getText(tree) === 'run')
      scripts.push(`(async () => { ${scope.PRELUDE}\n${evaluate(node.arguments[0])} })()`)
    ts.forEachChild(node, visit)
  }
  visit(tree)
  return scripts
}

const linter = new Linter()
function unresolved(script: string) {
  return linter
    .verify(script, {
      languageOptions: {
        ecmaVersion: 2022,
        globals: {
          app: 'readonly',
          window: 'readonly',
          document: 'readonly',
          require: 'readonly',
          setTimeout: 'readonly',
        },
      },
      rules: { 'no-undef': 'error' },
    })
    .map((message) => message.message)
}

it('keeps every toolbar scenario self-contained in the renderer', () => {
  const scripts = emittedScripts()
  expect(scripts).toHaveLength(5)
  expect(scripts.flatMap(unresolved)).toEqual([])
})

it('rejects a host-only constant even when it exists in the emitting process', () => {
  expect(unresolved('(async () => { return HAND })()')).toEqual(["'HAND' is not defined."])
})
