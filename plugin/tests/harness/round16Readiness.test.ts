// @vitest-environment node
import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'
import { waitFor } from '../e2e/helpers/wait'

const source = (name: string) => readFileSync(`tests/e2e/${name}`, 'utf8')

it('keeps emulation admission and restoration outside node file assertion clocks', () => {
  const code = source('nodeFiles.e2e.test.ts')
  const first = code.slice(code.indexOf("it('keeps"), code.indexOf("it('shows"))
  expect(first).not.toContain('reloadApp(')
  expect(code).toContain('beforeEach(async () =>')
  expect(code).toContain('afterEach(async () =>')
})

it('requires a received pointer over the editor before pressing a stationary modifier', () => {
  const code = source('nodeLspAcceptance.e2e.test.ts')
  const variant = code.slice(code.indexOf('const focus=variant'), code.indexOf('variants.push'))
  expect(variant).toContain("'Variant pointer: '+variant")
  expect(variant.indexOf("'Variant pointer: '+variant")).toBeLessThan(
    variant.indexOf('press(true)')
  )
  expect(variant).toContain('inputTrace.some')
  expect(variant.slice(0, variant.indexOf('press(true)'))).toContain('document.hasFocus()')
})

it('waits for the consumer route before enabling a legacy fixture connection', () => {
  const code = source('githubEnterpriseLegacy.e2e.test.ts')
  expect(code.indexOf('await waitForPhoneRoute(')).toBeGreaterThan(0)
  expect(code.indexOf('await waitForPhoneRoute(')).toBeLessThan(
    code.indexOf('enableGithub(gh.origin)')
  )
  expect(code).toContain('requestUrl(')
})

it('waits for actual legacy code contents and reports a load error explicitly', async () => {
  const code = source('githubEnterpriseLegacy.e2e.test.ts')
  expect(code).toContain("content?.textContent.includes('const widgets = loadWidgets(count)')")
  expect(code).toContain("throw Error('GitHub file load failed: '")
  const snippet = code.slice(
    code.indexOf('const code = await'),
    code.indexOf('          report.code')
  )
  const content = { textContent: '' }
  let error: { textContent: string } | undefined
  const app1 = {
    view: {
      containerEl: {
        querySelector: (selector: string) => (selector.includes('alert') ? error : content),
      },
    },
  }
  const run = new Function('waitFor', 'app1', `return (async()=>{${snippet};return code})()`)
  vi.useFakeTimers()
  try {
    const done = vi.fn()
    const result = run(waitFor, app1).then(done)
    await vi.advanceTimersByTimeAsync(1500)
    expect(done).not.toHaveBeenCalled()
    content.textContent = 'const widgets = loadWidgets(count)'
    await vi.advanceTimersByTimeAsync(100)
    await result
    expect(done).toHaveBeenCalledWith(content)
    error = { textContent: 'Sample fixture unavailable' }
    const failed = expect(run(waitFor, app1)).rejects.toThrow(
      'GitHub file load failed: Sample fixture unavailable'
    )
    await vi.advanceTimersByTimeAsync(10000)
    await failed
  } finally {
    vi.useRealTimers()
  }
})

it('gates annotation payload reads through the consuming phone route', () => {
  const code = source('helpers/designLint.ts')
  const snippet = code.slice(
    code.indexOf('      let response'),
    code.indexOf('      const {snapshot')
  )
  expect(snippet).toContain('waitForPhoneRoute.toString()')
  expect(snippet).toContain('response = await requestUrl(')
})
