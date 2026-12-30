import { expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { hostAccessProbe } from '../e2e/helpers/hostAccessProbe'
import { startNodeAgentTurn } from '../e2e/helpers/nodeAgentTurn'

it('emits valid browser programs for the host fixture and scripted tool turns', () => {
  expect(
    () =>
      new Function(
        `return ${hostAccessProbe('Sample.abchat', "await until(()=>button('Allow'));return true;")}`
      )
  ).not.toThrow()
  expect(
    () =>
      new Function(
        `return ${startNodeAgentTurn('Sample.abchat', "[()=>({name:'node_command_run',params:{command:'echo sample'}})]")}`
      )
  ).not.toThrow()
})

it('parses the actual browser steps emitted by the desktop and phone scenario', () => {
  const file = 'tests/e2e/nodeWholeComputer.e2e.test.ts'
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
  let count = 0
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && node.expression.getText(source) === 'browser') {
      const step = node.arguments[0]
      if (step && ts.isStringLiteralLike(step)) {
        expect(
          () => new Function(`return ${hostAccessProbe('Sample.abchat', step.text)}`)
        ).not.toThrow()
        count++
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  expect(count).toBeGreaterThan(5)
})
