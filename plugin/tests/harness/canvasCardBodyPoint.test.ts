import { expect, it } from 'vitest'
import { canvasCardBodyPoint } from '../e2e/helpers/canvasCardBodyPoint'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { transformSync } from 'esbuild'

it('picks the visible card body when the old corner lies under canvas controls', () => {
  const stage = { left: 0, top: 0, width: 390, height: 600 }
  const node = { x: 20, y: 20, width: 200, height: 140 }
  const camera = { x: 0, y: 0, zoom: 1 }
  expect(canvasCardBodyPoint(stage, camera, node, (_x, y) => y > 60)).toEqual([120, 90])
})

it('targets the painted web card on a read-only canvas while the camera paint is queued', () => {
  const source = readFileSync('tests/e2e/canvasWeb.e2e.test.ts', 'utf8')
  const tree = ts.createSourceFile('probe.ts', source, ts.ScriptTarget.Latest, true)
  let expression = ''
  const visit = (node: ts.Node) => {
    if (ts.isBinaryExpression(node) && node.left.getText(tree) === 'point')
      expression = node.right.getText(tree)
    ts.forEachChild(node, visit)
  }
  visit(tree)
  expect(expression).not.toBe('')
  const stage = {
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 390, height: 600 }),
    contains: () => true,
  }
  const card = { getBoundingClientRect: () => ({ left: 20, top: 20, width: 200, height: 140 }) }
  const view = () => ({
    viewer: { stage, graph: { nodes: [] }, camera: { x: 900, y: 900, zoom: 1 } },
    editor: { canGesture: () => false },
  })
  const compiled = transformSync('const result = ' + expression, { loader: 'ts' }).code
  const run = (body: string) =>
    new Function('view', 'web', 'document', body)(view, () => ({ closest: () => card }), {
      elementFromPoint: () => ({ closest: () => null }),
    })
  expect(
    new Function('run', 'canvasCardBodyPoint', compiled + '; return result')(
      run,
      canvasCardBodyPoint
    )
  ).toEqual([120, 90])
})

it('never returns a body point outside the stage even when the hit target accepts it', () => {
  expect(
    canvasCardBodyPoint(
      { left: 0, top: 0, width: 390, height: 600 },
      { x: 0, y: 0, zoom: 1 },
      { x: -300, y: -300, width: 200, height: 140 },
      () => true
    )
  ).toBeNull()
})
