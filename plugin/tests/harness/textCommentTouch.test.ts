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
    get ownerDocument() {
      return document
    },
    style: { transform: 'translateY(20px)' },
    getAnimations: () => [],
    closest: () => null,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 390, height: 500 }),
    isConnected: true,
    outerHTML: '<div class="modal"></div>',
  }
  const target = {
    isConnected: true,
    get ownerDocument() {
      return document
    },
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
  const window = {
    __e2eHost: { tap },
    requestAnimationFrame: (callback: () => void) => setTimeout(callback, 16),
    cancelAnimationFrame: clearTimeout,
    innerHeight: 844,
    innerWidth: 390,
    visualViewport: { height: 844, width: 390, offsetTop: 0, offsetLeft: 0 },
    getComputedStyle: () => ({ getPropertyValue: () => '0' }),
  }
  const document = {
    defaultView: window,
    body: {},
    documentElement: {},
    elementFromPoint: () => target,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }
  const execute = new Function(
    'window',
    'document',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'target',
    `return (async () => { const wait = ms => new Promise(r => setTimeout(r, ms)); ${script}; return await tap(target) })()`
  )
  const result = execute(
    window,
    document,
    () => ({ getPropertyValue: () => '0' }),
    (callback: () => void) => setTimeout(callback, 16),
    clearTimeout,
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

it.each([0, 48])(
  'opens the formatting keyboard with hidden web button width %i and waits for the command',
  async (width) => {
    const format = document.createElement('button')
    const toolbar = document.createElement('div')
    toolbar.className = 'mobile-toolbar'
    format.style.visibility = 'hidden'
    format.getBoundingClientRect = () => ({ width }) as DOMRect
    toolbar.append(format)
    document.body.append(toolbar)
    const keyboard = { mode: 'none' }
    const app = {
      mobileToolbar: { keyboard, bar: { format: { el: format, title: 'Format' } } },
      commands: { findCommand: () => ({ name: 'Bold' }) },
    }
    const tapLabel = vi.fn(async (label) => {
      if (label === 'Format') keyboard.mode = 'format'
      if (label === 'Bold')
        window.dispatchEvent(
          Object.assign(new Event('customKeyboardCommand'), { commandId: 'editor:toggle-bold' })
        )
    })
    try {
      const execute = new Function(
        'window',
        'app',
        'host',
        'wait',
        'until',
        'return (async()=>{' +
          script.slice(script.indexOf('const tapToolbar')) +
          ';await tapToolbar(".lucide-bold")})()'
      )
      await execute(
        window,
        app,
        { tapLabel },
        async () => {},
        async (read: () => boolean) => read()
      )
      expect(tapLabel.mock.calls).toEqual([['Format'], ['Bold']])
    } finally {
      toolbar.remove()
    }
  }
)
