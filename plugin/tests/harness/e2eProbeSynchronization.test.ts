import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { phoneTapTarget } from '../e2e/helpers/phoneTapTarget'

const source = (name: string) => readFileSync(`tests/e2e/${name}.e2e.test.ts`, 'utf8')

describe('live probe synchronization and failure evidence', () => {
  it('profiles five completed node refreshes without racing background polling', async () => {
    const text = source('nodeStoreRefresh')
    const start = text.indexOf('      // Measure completed refreshes')
    const end = text.indexOf('      const { profile }', start)
    expect(start).toBeGreaterThan(0)
    const pending: (() => void)[] = []
    const fixture = {
      times: [] as number[],
      refresh: vi.fn(
        () =>
          new Promise<void>((resolve) =>
            pending.push(() => {
              fixture.times.push(2000)
              resolve()
            })
          )
      ),
    }
    const run = new Function('fixture', `return (async () => {${text.slice(start, end)}})()`)
    let completed = false
    const result = run(fixture).then(() => {
      completed = true
    })
    for (let i = 0; i < 5; i++) {
      expect(fixture.refresh).toHaveBeenCalledTimes(i + 1)
      expect(completed).toBe(false)
      pending.shift()!()
      await Promise.resolve()
    }
    await result
    expect(fixture.times).toHaveLength(5)
    expect(completed).toBe(true)
  })
  it('samples footer geometry after the rendering step, including before-paint resize corrections', async () => {
    const text = source('footerPlace')
    const frame = text.slice(text.indexOf('  const frame ='), text.indexOf('  const until ='))
    const callbacks: (() => void)[] = [],
      tasks: (() => void)[] = []
    const run = new Function('requestAnimationFrame', 'setTimeout', `${frame};return frame()`)
    let sampled = false
    const result = run(
      (fn: () => void) => callbacks.push(fn),
      (fn: () => void) => tasks.push(fn)
    ).then(() => {
      sampled = true
    })
    callbacks.shift()!()
    await Promise.resolve()
    // ResizeObserver runs after animation-frame callbacks, before the browser paints.
    expect(sampled).toBe(false)
    expect(tasks).toHaveLength(1)
    tasks.shift()!()
    await result
    expect(sampled).toBe(true)
  })
  it('waits for scheduled Markdown saves before asserting source editability', async () => {
    const text = source('slidesLinks')
    const poll = text.slice(text.indexOf('      const until='), text.indexOf('      const dir='))
    const edit = text.slice(
      text.indexOf('        // A link opens the file before its text arrives'),
      text.indexOf('        r.noteShot=')
    )
    let reads = 0
    const app = {
      vault: {
        read: vi.fn(async () => (++reads < 3 ? 'Original note' : 'Original note\nA sample edit.')),
      },
    }
    const leaf = {
      view: {
        editor: { getValue: () => 'Original note', setValue: vi.fn() },
        getViewData: () => 'Original note',
        save: vi.fn(async () => {}),
      },
    }
    const run = new Function(
      'app',
      'leaf',
      `return (async()=>{const note={},r={},noteText='Original note',wait=async()=>{};${poll}${edit};return r})()`
    )
    expect((await run(app, leaf)).editable).toBe(true)
    expect(reads).toBe(3)
  })

  it('fails explicitly when every native tap acknowledgement is lost, retaining target and errors', async () => {
    const text = source('chatOpenPhone')
    const template = text.slice(
      text.indexOf('  const tap = async'),
      text.indexOf('  const report =')
    )
    // Expand the same helper interpolation as the live browser script before parsing it.
    const gesture = new Function('phoneTapTarget', `return \`${template}\``)(phoneTapTarget)
    const host = {
      tap: vi.fn(async () => {
        throw new Error('The network connection was lost.')
      }),
    }
    const doc = {
      body: {},
      documentElement: {},
      defaultView: {
        innerWidth: 390,
        innerHeight: 844,
        getComputedStyle: () => ({ getPropertyValue: () => '320px' }),
      },
      elementFromPoint: (): unknown => el,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }
    const el = {
      isConnected: true,
      ownerDocument: doc,
      scrollIntoView: vi.fn(),
      getBoundingClientRect: () => ({ left: 20, top: 30, width: 40, height: 20, bottom: 50 }),
      contains: () => true,
    }
    const run = new Function(
      'window',
      'document',
      'el',
      `return (async()=>{const wait=async()=>{},hits={},tapEvents={},opened=()=>false;let stopTapTrace=()=>{};${gesture};try {await tap('sample attachment',()=>el)} finally {stopTapTrace()}})()`
    )
    await expect(run({ __e2eHost: host }, doc, el)).rejects.toThrow(
      /sample attachment.*on it.*connection was lost/
    )
    expect(host.tap).toHaveBeenCalledTimes(3)
    expect(host.tap.mock.calls).toEqual([
      [40, 40],
      [40, 40],
      [40, 40],
    ])
    expect(doc.removeEventListener).toHaveBeenCalledTimes(doc.addEventListener.mock.calls.length)
  })

  it('keeps the primary selection failure message even when WebKit provides only an at-sign stack', () => {
    const text = readFileSync('tests/e2e/helpers/selectionReturn.ts', 'utf8')
    const capture = text.slice(
      text.indexOf('} catch(error){') + '} catch(error){'.length,
      text.indexOf('} finally {leaf?.detach()')
    )
    const run = new Function('error', `const report={};${capture};return report.error`)
    expect(run({ message: 'Synthetic native hold transport failure', stack: '@' })).toContain(
      'Synthetic native hold transport failure'
    )
    expect(run({ message: 'Synthetic native hold transport failure', stack: '@' })).toContain('@')
  })
})

it('observes selection copies on the plugin clipboard across drawer windows', async () => {
  const text = readFileSync('tests/e2e/helpers/selectionReturn.ts', 'utf8')
  const capture = text.slice(
    text.indexOf('const clipboard='),
    text.indexOf('\n    }\n    await close(moved)')
  )
  const run = new Function(
    'navigator',
    'root',
    'window',
    'button',
    'until',
    `
    return (async () => {
      const report = {native:{}}
      ${capture}
      return report.native
    })()
  `
  )
  const writeText = vi.fn()
  const main = { clipboard: { writeText } }
  const drawer = { navigator: { clipboard: { writeText: vi.fn() } } }
  const copied = await run(
    main,
    { ownerDocument: { defaultView: drawer, getSelection: () => null } },
    { __e2eHost: { tap: () => main.clipboard.writeText('sample-link') } },
    document.createElement('button'),
    (ready: () => boolean) => expect(ready()).toBe(true)
  )
  expect(copied.link).toBe('sample-link')
  expect(main.clipboard.writeText).toBe(writeText)
})
