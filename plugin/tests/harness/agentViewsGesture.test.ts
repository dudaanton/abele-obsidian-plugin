// @vitest-environment node
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { expect, it, vi } from 'vitest'
import { hasFixtureLeaf } from '../e2e/helpers/phoneFixtureWorkspace'
import { settleScrollPosition } from '../e2e/helpers/scrollCompletion'

function emittedProbe() {
  const source = readFileSync('tests/e2e/agentViews.e2e.test.ts', 'utf8')
  const tree = ts.createSourceFile('views.ts', source, ts.ScriptTarget.Latest, true)
  let template = ''
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && node.expression.getText(tree) === 'evalLong')
      template = node.arguments[0].getText(tree)
    ts.forEachChild(node, visit)
  }
  visit(tree)
  const script = new Function(
    'cards',
    'SHOTS',
    'layout',
    'settleScrollPosition',
    'hasFixtureLeaf',
    `return ${template}`
  )('', '', 'desktop', settleScrollPosition, hasFixtureLeaf)
  expect(() => new Function(script)).not.toThrow()
  const emitted = ts.createSourceFile('emitted.js', script, ts.ScriptTarget.Latest, true)
  return emitted
}

it('waits for the swipe to end before allowing the next link tap', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
  try {
    const emitted = emittedProbe()
    const text = emitted.text
    const body = text.slice(
      text.indexOf('          const before = scroller.scrollTop'),
      text.indexOf('          swiped =')
    )
    expect(body).not.toBe('')
    const scroller = Object.assign(new EventTarget(), {
      scrollTop: 0,
      scrollHeight: 2000,
      clientHeight: 500,
      ownerDocument: { defaultView: { setTimeout, clearTimeout } },
    })
    const send = async (_port: unknown, _method: string, params: { type: string }) => {
      if (params.type === 'touchMove') {
        scroller.scrollTop += 10
        scroller.dispatchEvent(new Event('scroll'))
      }
      if (params.type === 'touchEnd') {
        scroller.dispatchEvent(new Event('touchend'))
        scroller.dispatchEvent(new Event('scrollend'))
        setTimeout(() => {
          scroller.scrollTop += 10
          scroller.dispatchEvent(new Event('scroll'))
        }, 150)
      }
    }
    const done = vi.fn()
    const pending = new Function(
      'scroller',
      'point',
      'compare',
      'cdp',
      'nativeInputCommand',
      'wait',
      'until',
      'asks',
      'opened',
      `return (async () => { ${body} })()`
    )(
      scroller,
      () => ({ x: 100, y: 200 }),
      {},
      {},
      send,
      async () => {},
      async (fn: () => boolean) => {
        expect(fn()).toBe(true)
      },
      0,
      []
    ).then(done)
    await vi.advanceTimersByTimeAsync(100)
    expect(done).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(400)
    await pending
    expect(done).toHaveBeenCalledOnce()
  } finally {
    vi.useRealTimers()
  }
})

it('reports the pending condition and render state when readiness times out', async () => {
  const emitted = emittedProbe()
  let until = ''
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(emitted) === 'until')
      until = node.initializer!.getText(emitted)
    ts.forEachChild(node, visit)
  }
  visit(emitted)
  const state = { frames: [{ cards: 3, rect: { top: -2000 } }], messages: 2 }
  const run = new Function('wait', 'renderState', `return ${until}`)(
    async () => {},
    () => state
  )
  await expect(run(() => false, 'cards viewport')).rejects.toThrow(
    'cards viewport timed out: ' + JSON.stringify({ condition: '() => false', state })
  )
})

it('reveals a rendered frame above the initial bottom scroll position before requiring visibility', async () => {
  const emitted = emittedProbe()
  let preparation = ''
  const visit = (node: ts.Node) => {
    if (ts.isBlock(node)) {
      const start = node.statements.findIndex((s) =>
        s.getText(emitted).startsWith('const frame = await until')
      )
      if (start >= 0) {
        const statements = node.statements.slice(start)
        const end = statements.findIndex((s) =>
          s.getText(emitted).startsWith("await capture('chairs')")
        )
        preparation = statements
          .slice(0, end)
          .map((s) => s.getText(emitted))
          .join('\n')
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(emitted)
  expect(preparation).not.toBe('')
  let revealed = false
  const frame = {
    contentDocument: { querySelectorAll: () => Array(3) },
    getBoundingClientRect: () => ({
      width: 300,
      height: 200,
      left: 0,
      right: 300,
      top: revealed ? 100 : -2000,
      bottom: revealed ? 300 : -1800,
    }),
    scrollIntoView: () => {
      revealed = true
    },
  }
  const scope = {
    document: { querySelectorAll: () => [frame] },
    innerWidth: 800,
    innerHeight: 600,
    getComputedStyle: () => ({ visibility: 'visible' }),
    until: async (fn: () => unknown) => {
      const result = fn()
      expect(result, 'readiness must allow revealing an offscreen rendered frame').toBeTruthy()
      return result
    },
  }
  await new Function(...Object.keys(scope), `return (async () => { ${preparation} })()`)(
    ...Object.values(scope)
  )
  expect(revealed).toBe(true)
})

it('reveals the link before choosing the swipe origin', async () => {
  const emitted = emittedProbe()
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
