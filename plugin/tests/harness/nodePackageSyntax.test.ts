import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { expect, it } from 'vitest'
import { NODE_UI_PROBE } from '../helpers/nodeUiProbe'

const files = [
  'nodeRepository',
  'nodeSidebarViews',
  'nodePath',
  'nodeEditing',
  'nodeFiles',
  'nodeFileScroll',
  'nodePathPerformance',
  'nodeVaultAgentActions',
]

it.each(files)('parses the emitted browser programs in %s with their UI helpers', (file) => {
  const tree = ts.createSourceFile(
    file,
    readFileSync(`tests/e2e/${file}.e2e.test.ts`, 'utf8'),
    ts.ScriptTarget.Latest,
    true
  )
  const declarations = new Map<string, ts.Expression>()
  const argumentsToParse: ts.Expression[] = []
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer)
      declarations.set(node.name.text, node.initializer)
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      ['evalLong', 'evalAsync', 'evalRaw'].includes(node.expression.text) &&
      node.arguments[0]
    )
      argumentsToParse.push(node.arguments[0])
    ts.forEachChild(node, visit)
  }
  visit(tree)
  const render = (node: ts.Expression, seen = new Set<string>()): string => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text
    if (ts.isTemplateExpression(node))
      return (
        node.head.text +
        node.templateSpans.map((span) => render(span.expression, seen) + span.literal.text).join('')
      )
    if (ts.isIdentifier(node)) {
      if (node.text === 'NODE_UI_PROBE') return NODE_UI_PROBE
      if (
        [
          'prelude',
          'setup',
          'holdTree',
          'releaseTree',
          'tabAction',
          'fileLeaf',
          'homeFills',
          'committedBlame',
          'closeFiles',
        ].includes(node.text) &&
        !seen.has(node.text)
      ) {
        const declaration = declarations.get(node.text)
        if (declaration) return render(declaration, new Set([...seen, node.text]))
      }
    }
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'toString'
    )
      return 'function(){}'
    // Fixture values are inert placeholders; the actual helper declarations above are parsed.
    return 'null'
  }
  const scripts = new Set<string>()
  for (const argument of argumentsToParse) {
    if (
      !ts.isTemplateExpression(argument) &&
      !ts.isStringLiteral(argument) &&
      !ts.isNoSubstitutionTemplateLiteral(argument) &&
      !(ts.isIdentifier(argument) && declarations.has(argument.text))
    )
      continue
    scripts.add(render(argument))
  }
  expect(scripts.size).toBeGreaterThan(0)
  for (const script of scripts) {
    try {
      new Function(script)
    } catch (error) {
      throw new Error(`Invalid browser script in ${file}: ${script}`, { cause: error })
    }
  }
})
