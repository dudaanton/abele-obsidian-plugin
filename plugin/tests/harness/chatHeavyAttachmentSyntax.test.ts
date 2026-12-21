// @vitest-environment node
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { expect, it } from 'vitest'
import {
  acquirePerformanceMetrics,
  releasePerformanceMetrics,
} from '../e2e/helpers/performanceMetricsLease'
import { ownScrollTaskCpu } from '../e2e/helpers/scrollBlocking'
import { createFixtureTab } from '../e2e/helpers/phoneFixtureWorkspace'

it.each(['desktop', 'emulated phone'])(
  'parses the heavy attachment browser probe on %s',
  (layout) => {
    const source = readFileSync(
      new URL('../e2e/chatHeavyAttachment.e2e.test.ts', import.meta.url),
      'utf8'
    )
    const tree = ts.createSourceFile('probe.ts', source, ts.ScriptTarget.Latest, true)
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
      'acquirePerformanceMetrics',
      'releasePerformanceMetrics',
      'ownScrollTaskCpu',
      `return ${probes[0]}`
    )(
      createFixtureTab,
      '/sample/shots',
      layout,
      acquirePerformanceMetrics,
      releasePerformanceMetrics,
      ownScrollTaskCpu
    )
    expect(() => new Function(`return ${script}`)).not.toThrow()
  }
)
