// @vitest-environment node
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { expect, it } from 'vitest'

it('reveals the link before choosing the swipe origin', async () => {
  const source = readFileSync('tests/e2e/agentViews.e2e.test.ts', 'utf8')
  const tree = ts.createSourceFile('views.ts', source, ts.ScriptTarget.Latest, true)
  let template = ''
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && node.expression.getText(tree) === 'evalLong')
      template = node.arguments[0].getText(tree)
    ts.forEachChild(node, visit)
  }
  visit(tree)
  const script = new Function('cards', 'SHOTS', 'layout', `return ${template}`)('', '', 'desktop')
  expect(() => new Function(script)).not.toThrow()
  const emitted = ts.createSourceFile('emitted.js', script, ts.ScriptTarget.Latest, true)
  let preparation = ''
  const findGesture = (node: ts.Node) => {
    if (ts.isBlock(node)) {
      const start = node.statements.findIndex((s) =>
        s.getText(emitted).startsWith('const scroller = frame.closest')
      )
      if (start >= 0) {
        const statements = node.statements.slice(start)
        const end = statements.findIndex((s) => s.getText(emitted).startsWith('const before ='))
        preparation = statements
          .slice(0, end + 1)
          .map((s) => s.getText(emitted))
          .join('\n')
      }
    }
    ts.forEachChild(node, findGesture)
  }
  findGesture(emitted)
  expect(preparation).not.toBe('')
  // The broken-source capture left the link out of view. Resetting scrollTop to zero
  // also cannot reveal it when the cards are taller than the viewport.
  const scroller = { scrollTop: 600, scrollHeight: 1600, clientHeight: 400 }
  const compare = {
    focus: () => {},
    scrollIntoView: () => {
      scroller.scrollTop = 500
    },
    getBoundingClientRect: () => ({
      left: 10,
      top: 700 - scroller.scrollTop,
      width: 100,
      height: 30,
    }),
  }
  const scope = {
    frame: { closest: () => scroller },
    compare,
    innerWidth: 800,
    innerHeight: 400,
    document: { elementFromPoint: (x: number, y: number) => (y >= 0 && y < 400 ? compare : null) },
    point: (target: typeof compare) => {
      const r = target.getBoundingClientRect()
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
    },
    wait: async () => {},
    until: async (fn: () => boolean) => {
      expect(fn()).toBe(true)
    },
  }
  const start = await new Function(
    ...Object.keys(scope),
    `return (async () => { ${preparation}; return start })()`
  )(...Object.values(scope))
  expect(start.y).toBeGreaterThan(0)
  expect(start.y).toBeLessThan(400)
})
