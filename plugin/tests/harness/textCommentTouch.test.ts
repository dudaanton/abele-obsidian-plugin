import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { afterEach, expect, it, vi } from 'vitest'
import { modalMotion } from '../e2e/helpers/modalMotion'
import { visibleToolbarTarget, findToolbarScroller } from '../helpers/visibleToolbarTarget'
import { phoneVisibleSwipe } from '../e2e/helpers/phoneVisibleSwipe'

const source = readFileSync('tests/e2e/textComments.e2e.test.ts', 'utf8')
const tree = ts.createSourceFile('comments', source, ts.ScriptTarget.Latest, true)
const declaration = tree.statements
  .filter(ts.isVariableStatement)
  .flatMap((statement) => [...statement.declarationList.declarations])
  .find((item) => item.name.getText(tree) === 'NATIVE_TOUCH')!
const scope = {
  modalMotion,
  visibleToolbarTarget,
  findToolbarScroller,
  phoneVisibleSwipe,
  SHOTS: 'sample-shots',
}
const script = new Function(
  ...Object.keys(scope),
  `return ${declaration.initializer!.getText(tree)}`
)(...Object.values(scope))

afterEach(() => vi.useRealTimers())

it.each([false, true])('waits for the host sheet before tapping (settles: %s)', async (settles) => {
  vi.useFakeTimers()
  const tap = vi.fn()
  const modal = {
    style: { transform: 'translateY(20px)' },
    getAnimations: () => [],
    closest: () => null,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 390, height: 500 }),
    isConnected: true,
    outerHTML: '<div class="modal"></div>',
  }
  const target = {
    matches: () => false,
    closest: (selector: string) => (selector === '.modal' ? modal : null),
    scrollIntoView: vi.fn(),
    getBoundingClientRect: () => ({ left: 10, top: 100, width: 100, height: 30 }),
    contains: () => true,
  }
  if (settles)
    setTimeout(() => {
      modal.style.transform = 'none'
    }, 1000)
  const window = { __e2eHost: { tap }, innerHeight: 844, visualViewport: { height: 844 } }
  const document = {
    body: {},
    elementFromPoint: () => target,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }
  const execute = new Function(
    'window',
    'document',
    'getComputedStyle',
    'requestAnimationFrame',
    'target',
    `return (async () => { const wait = ms => new Promise(r => setTimeout(r, ms)); ${script}; return await tap(target) })()`
  )
  const result = execute(
    window,
    document,
    () => ({ getPropertyValue: () => '0' }),
    (callback: () => void) => setTimeout(callback, 16),
    target
  )
  const outcome = result.catch((error: Error) => error)
  await vi.runAllTimersAsync()
  if (settles) {
    // A native overlay can consume a touch even when the WebView hit test finds the editor.
    expect(await outcome).toEqual({ point: { x: 60, y: 115 }, under: undefined, events: [] })
    expect(tap).toHaveBeenCalledOnce()
    expect(document.addEventListener).toHaveBeenCalledTimes(3)
    expect(document.removeEventListener).toHaveBeenCalledTimes(3)
  } else {
    expect(await outcome).toMatchObject({
      message: expect.stringContaining('Modal geometry did not settle'),
    })
    expect(tap).not.toHaveBeenCalled()
  }
})
