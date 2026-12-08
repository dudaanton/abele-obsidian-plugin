import { expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { transformSync } from 'esbuild'
import {
  actionCoordinates,
  checkSelectionDestination,
  selectionWindowInfo,
  selectionResize,
  selectionEmulation,
  openSelectionSource,
  prepareSelectionAction,
  readSelectionBar,
  selectionCleanup,
  selectionMenu,
  selectionMenuStart,
  selectionSetup,
  selectionShot,
  wordCoordinates,
  selectionWordRange,
} from '../e2e/helpers/codeSelectionProbe'

it('reuses the two owned tabs when they are the last tabs in the workspace', async () => {
  const leaves = new Set<unknown>()
  const makeLeaf = () => {
    const containerEl = document.createElement('div')
    const contentEl = document.createElement('div')
    const code = document.createElement('div')
    code.className = 'cm-content'
    containerEl.append(code)
    const leaf = {
      view: { containerEl, contentEl, save: vi.fn() },
      setViewState: vi.fn(),
      detach: () => leaves.delete(leaf),
    }
    Object.assign(contentEl, { empty: vi.fn(), createDiv: () => code })
    leaves.add(leaf)
    return leaf
  }
  const state = { directory: 'sample-selection', note: makeLeaf(), source: makeLeaf() }
  const getLeaf = vi.fn(() => {
    if (!leaves.size) throw Error('No tab group found.')
    return makeLeaf()
  })
  const fixtureWindow = {
    __codeSelectionRun: state,
    getSelection: () => null,
    __abeleTest: {
      ChatService: { getInstance: () => ({}) },
      mountDebugSource: () => ({ destroy: vi.fn() }),
    },
  }
  for (let i = 0; i < 3; i++) {
    const result = JSON.parse(
      await new Function('window', 'app', `return ${openSelectionSource('debugger')}`)(
        fixtureWindow,
        { workspace: { getLeaf } }
      )
    )
    expect(result.error).toBeUndefined()
    expect(leaves.size).toBe(2)
  }
  expect(getLeaf).not.toHaveBeenCalled()
})

it.each([
  { surface: 'debugger', trusted: true, success: true },
  { surface: 'node-or-local', trusted: true, success: true },
  { surface: 'github', trusted: true, success: false },
  { surface: 'debugger', trusted: false, success: false },
])(
  'checks context delivery for $surface (trusted: $trusted)',
  async ({ surface, trusted, success }) => {
    vi.useFakeTimers()
    try {
      const resultPromise = new Function('window', `return ${selectionMenu}`)({
        __abeleTest: { ChatService: { getInstance: () => ({}) } },
        __codeSelectionRun: { surface, contextMenuEvent: { trusted, inCode: true } },
      })
      await vi.runAllTimersAsync()
      const result = JSON.parse(await resultPromise)
      if (success) expect(result).toMatchObject({ items: [], delivered: true })
      else expect(result.error).toBeTruthy()
    } finally {
      vi.useRealTimers()
    }
  }
)

it('retains the menu receipt if another window takes native input before the read', async () => {
  const root = document.createElement('div')
  const code = document.createElement('div')
  code.className = 'cm-content'
  root.append(code)
  const state = {
    surface: 'github',
    source: { view: { containerEl: root } },
    menuHandler: undefined as
      | undefined
      | ((event: { isTrusted: boolean; target: Element }) => void),
  }
  const fixtureWindow = {
    __abeleTest: { ChatService: { getInstance: () => ({}) } },
    __codeSelectionRun: state,
  }
  await new Function('window', `return ${selectionMenuStart}`)(fixtureWindow)
  const item = document.createElement('div')
  item.className = 'menu-item'
  item.textContent = 'Copy'
  document.body.append(item)
  try {
    state.menuHandler!({ isTrusted: true, target: code })
    await new Promise<void>((resolve) => queueMicrotask(resolve))
    item.remove()
    const result = JSON.parse(
      await new Function('window', `return ${selectionMenu}`)(fixtureWindow)
    )
    expect(result).toEqual({ items: ['Copy'], delivered: true })
  } finally {
    item.remove()
  }
})

it('locates the complete identifier across syntax and occurrence spans', () => {
  const content = document.createElement('div')
  const first = document.createElement('span')
  const last = document.createElement('span')
  first.textContent = 'sample'
  last.textContent = 'Value'
  content.append('const ', first, last, ' = sampleValue')
  const range = selectionWordRange(content, 'sampleValue')!
  expect(range.toString()).toBe('sampleValue')
  expect(range.startContainer).toBe(content.children[0].firstChild)
  expect(range.startOffset).toBe(0)
  expect(range.endContainer).toBe(content.children[1].firstChild)
  expect(range.endOffset).toBe(5)
  expect(selectionWordRange(content, 'missingValue')).toBeNull()
})

const scripts = [
  selectionSetup('Sample selection "quoted" directory'),
  selectionCleanup,
  wordCoordinates,
  readSelectionBar,
  selectionMenu,
  selectionMenuStart,
  selectionShot('/tmp/abele-code-selection/sample.png'),
  selectionWindowInfo,
  selectionResize(1280, 800),
  selectionResize(390, 844),
  selectionEmulation(true),
  selectionEmulation(false),
  ...(['debugger', 'node-or-local', 'github'] as const).map((surface) =>
    openSelectionSource(surface, 'http://127.0.0.1:1234/acme/widgets/blob/main/src/app.ts')
  ),
  ...(['ask', 'add', 'note', 'code'] as const).flatMap((action) => [
    actionCoordinates(action),
    prepareSelectionAction(action),
    checkSelectionDestination(action),
  ]),
]
it.each(scripts.map((script, index) => ({ script, index })))(
  'browser selection program $index parses',
  ({ script }) => {
    expect(() => new Function(`return ${script}`)).not.toThrow()
  }
)

it('transpiles the live driver without evaluating its app probes', () => {
  expect(() =>
    transformSync(readFileSync('tests/e2e/codeSelectionBar.e2e.test.ts', 'utf8'), { loader: 'ts' })
  ).not.toThrow()
})
