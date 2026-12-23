import { modalDismiss } from '../e2e/helpers/modalDismiss'
import { createFixtureTab } from '../e2e/helpers/phoneFixtureWorkspace'
import { readFileSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'
import { until, waitFor } from '../e2e/helpers/wait'
import { settledGeometry } from '../helpers/settledGeometry'
import ts from 'typescript'

// Execute the actual emitted probe's settlement function without a running app.
const source = readFileSync('tests/e2e/settingsLayout.e2e.test.ts', 'utf8')
const start = source.indexOf('  const settle = ')
const end = source.indexOf('  const active = ', start)
const settlement = (document: unknown) =>
  new Function(
    'createFixtureTab',
    'until',
    'waitFor',
    'frame',
    'd',
    source.slice(start, end) + '; return settle'
  )(
    createFixtureTab,
    until,
    waitFor,
    () => new Promise((resolve) => setTimeout(resolve, 50)),
    document
  ) as (ready?: () => boolean) => Promise<unknown>

afterEach(() => vi.useRealTimers())

it('reports a failed setup through the existing assertions without replaying the probe', async () => {
  const start = source.indexOf('  const reports = new Map')
  const end = source.indexOf('  afterAll(', start)
  const code = ts.transpileModule(source.slice(start, end), {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText
  let setup: () => Promise<void> = async () => {}
  const probe = vi.fn(async () => {
    throw Error('Sample missing modal close control')
  })
  const reportFor = new Function(
    'beforeAll',
    'PASSES',
    'evalJson',
    'resize',
    'runProbe',
    'activeVaultName',
    'console',
    code + '; return reportFor'
  )(
    (fn: () => Promise<void>) => {
      setup = fn
    },
    [{ label: 'sample viewport', phone: false, width: 900 }],
    () => 900,
    () => '',
    probe,
    () => 'sample',
    { info: vi.fn(), error: vi.fn() }
  )
  await setup()
  expect(() => reportFor('sample viewport')).toThrow(
    'Settings layout setup at sample viewport: Error: Sample missing modal close control'
  )
  expect(probe).toHaveBeenCalledOnce()
})

it.each(['modal-close-button', 'modal-header-button'])(
  'closes the MCP dialog through %s without closing its enclosing settings shell',
  (closeClass) => {
    const source = readFileSync('tests/e2e/settingsLayout.e2e.test.ts', 'utf8')
    const start = source.indexOf(
      '      ;(${modalDismiss})(d.querySelector(',
      source.indexOf("await shoot('mcp-server')")
    )
    const end = source.indexOf('\n', start)
    const outerClose = vi.fn()
    const innerClose = vi.fn()
    const doc = document.implementation.createHTMLDocument('Sample settings')
    const append = (tag: string, className: string, parent: HTMLElement) => {
      const element = doc.createElement(tag)
      element.className = className
      parent.append(element)
      return element
    }
    const shell = append('div', 'modal-container', doc.body)
    append('button', 'modal-close-button', shell)
    const modal = append('div', 'modal', append('div', 'modal-container', shell))
    append('button', closeClass, modal)
    append('div', 'abele-mcp-server', modal)
    const buttons = doc.querySelectorAll('button')
    buttons[0].addEventListener('click', outerClose)
    buttons[1].addEventListener('click', innerClose)
    new Function(
      'createFixtureTab',
      'd',
      source.slice(start, end).replaceAll('${modalDismiss}', modalDismiss.toString())
    )(createFixtureTab, doc)
    expect(innerClose).toHaveBeenCalledOnce()
    expect(outerClose).not.toHaveBeenCalled()
  }
)

it('fails instead of measuring the previous page when a settings tab never becomes active', async () => {
  vi.useFakeTimers()
  const settle = settlement({ querySelector: () => null })
  const result = expect(settle(() => false)).rejects.toThrow()
  await vi.advanceTimersByTimeAsync(6000)
  await result
})

it('waits for the selected settings page and its layout before allowing measurement', async () => {
  vi.useFakeTimers()
  let active = false
  const root = {
    scrollWidth: 400,
    scrollHeight: 600,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 600 }),
  }
  const settle = settlement({
    body: { getElementsByTagName: () => [] },
    querySelector: () => root,
  })
  let completed = false
  const result = settle(() => active).then(() => {
    completed = true
  })
  await vi.advanceTimersByTimeAsync(500)
  expect(completed).toBe(false)
  active = true
  await vi.advanceTimersByTimeAsync(500)
  await result
  expect(completed).toBe(true)
})

it.each([false, true])(
  'measures settled Canvas controls and retains permanent clipping failures (%s)',
  async (permanent) => {
    vi.useFakeTimers()
    const source = readFileSync('tests/e2e/dialogRings.e2e.test.ts', 'utf8')
    const start = source.indexOf(
      '      const measure=',
      source.indexOf("'human Canvas focus rings'")
    )
    const end = source.indexOf('      const close=', start)
    const body = source
      .slice(start, end)
      .replace('${settledGeometry.toString()}', settledGeometry.toString())
      .replace('${outwardBoxShadowReach.toString()}', '() => 0')
    let left = 95
    const cuts: string[] = []
    const field = {
      focus: vi.fn(),
      blur: vi.fn(),
      getAttribute: () => 'Sample tool',
      getBoundingClientRect: () => ({
        x: left,
        y: 0,
        left,
        right: left + 20,
        width: 20,
        height: 24,
      }),
      parentElement: {
        clientLeft: 0,
        clientWidth: 100,
        getBoundingClientRect: () => ({ left: 0 }),
      },
    }
    const measure = new Function(
      'wait',
      'performance',
      'getComputedStyle',
      'document',
      'cuts',
      body + '; return measure'
    )(
      (ms: number) => new Promise((resolve) => setTimeout(resolve, ms)),
      { now: () => Date.now() },
      () => ({ boxShadow: 'none', overflowX: 'hidden', overflowY: 'hidden' }),
      { documentElement: {} },
      cuts
    )
    const result = measure('editor', { querySelectorAll: () => [field] })
    await vi.advanceTimersByTimeAsync(200)
    expect(field.focus).not.toHaveBeenCalled()
    if (!permanent) left = 10
    await vi.advanceTimersByTimeAsync(1000)
    await result
    expect(cuts).toEqual(permanent ? ['editor: Sample tool'] : [])
  }
)
