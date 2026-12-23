import { describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  canvasCondition,
  canvasDesktopPress,
  canvasAttachmentNames,
  canvasWaitParts,
  CANVAS_RENAME_KEYBOARD,
  canvasTypingState,
  shortCanvasQuery,
} from '../e2e/helpers/canvasCondition'

const evaluate = (body: string, probe: () => unknown) =>
  new Function('probe', `return (async()=>{${body}})()`)(probe)

describe('canvas condition evaluated inside the page', () => {
  it('presses the current reachable point after the header moves', async () => {
    const events: Array<{ x: number; y: number }> = []
    let point = [10, 20]
    let calls = 0
    const debuggerApi = { isAttached: () => true }
    const press = new Function(
      'require',
      'nativeInputCommand',
      'coordinates',
      `return (async()=>{${canvasDesktopPress('return coordinates()')}})()`
    )
    point = [30, 40]
    await press(
      () => ({ getCurrentWebContents: () => ({ debugger: debuggerApi }) }),
      async (_cdp: unknown, _method: string, event: { x: number; y: number }) => {
        events.push(event)
      },
      () => (++calls === 1 ? null : point)
    )
    expect(events.map(({ x, y }) => [x, y])).toEqual([
      [30, 40],
      [30, 40],
    ])
  })
  it('captures separate rename conditions, actual asset names and node paths on failure', async () => {
    const source = readFileSync(resolve(__dirname, '../e2e/canvasEditor.e2e.test.ts'), 'utf8')
    const body = source
      .slice(source.indexOf('function reportWait('), source.indexOf('const run ='))
      .replace('expression: string', 'expression')
      .replace('): void', ')')
    let script = ''
    const report = new Function(
      'timing',
      'evalAsync',
      'PRELUDE',
      'DIR',
      'RENAMED_ATTACHMENT',
      'canvasWaitParts',
      'console',
      `${body}; return reportWait`
    )(
      true,
      (code: string) => {
        script = code
      },
      'const view=()=>app.sampleView',
      'Sample',
      'sample-renamed',
      canvasWaitParts,
      { info: vi.fn() }
    )
    const closed = "!document.querySelector('.mod-file-rename')"
    const exists = "!!app.vault.getAbstractFileByPath('Sample/sample-assets/sample-renamed.svg')"
    report(`${closed} && ${exists}`)
    const actualPath = 'Sample/sample-assets/Sample-renamed.svg'
    const result = JSON.parse(
      await new Function('app', 'document', `return ${script}`)(
        {
          vault: { getAbstractFileByPath: () => null, getFiles: () => [{ path: actualPath }] },
          workspace: { getLeavesOfType: () => [] },
          sampleView: { viewer: { graph: { nodes: [{ file: actualPath }] } } },
        },
        { querySelector: () => null, querySelectorAll: () => [], activeElement: null }
      )
    )
    expect(result).toEqual({
      parts: { [closed]: true, [exists]: false },
      rename: { open: false, textareaValue: null, fileExists: false, canvasPointsAtFile: false },
      assetFiles: [actualPath],
      nodeFilePaths: [actualPath],
      activeValue: null,
      handoff: {
        waiting: null,
        headerClicks: null,
        editing: null,
        dirty: null,
        busy: null,
        writing: null,
        nativeLeaves: 0,
        notices: [],
      },
    })
  })

  it('reports each top-level wait condition independently without splitting quoted or nested code', () => {
    expect(
      canvasWaitParts(`!dialog && files.some(f=>f.path==='sample&&file.svg') && (ready || pending)`)
    ).toEqual(['!dialog', "files.some(f=>f.path==='sample&&file.svg')", '(ready || pending)'])
  })
  it('waits locally and returns the first reachable geometry', async () => {
    let calls = 0
    const point = [20, 40]
    expect(
      await evaluate(canvasCondition('return probe()', 1000), () => (++calls === 1 ? null : point))
    ).toEqual(point)
    expect(calls).toBe(2)
  })

  it('fails when the condition never arrives', async () => {
    await expect(evaluate(canvasCondition('return probe()', 5), () => null)).rejects.toThrow(
      'Canvas condition did not become ready'
    )
  })

  it('keeps waiting through a temporarily missing view', async () => {
    let calls = 0
    expect(
      await evaluate(canvasCondition('return probe()', 1000), () => {
        if (++calls === 1) throw new Error('View is mounting')
        return true
      })
    ).toBe(true)
    expect(calls).toBe(2)
  })
})

describe('canvas picker input', () => {
  it('uses a dictionary-free native rename and verifies input before submitting it', () => {
    const source = readFileSync(resolve(__dirname, '../e2e/canvasEditor.e2e.test.ts'), 'utf8')
    const initializer = source.match(/const RENAMED_ATTACHMENT = ([^\n]+)/)![1]
    const name = new Function('ATTACHMENTS', 'randomUUID', `return ${initializer}`)(
      { image: 'qx1234.svg' },
      () => 'abcd-1234'
    )
    expect(name).toMatch(/^\d+$/)
    expect(source).toMatch(/await type\(\s*RENAMED_ATTACHMENT,\s*true,/)
  })
  it('disables host keyboard corrections before typing the native rename', () => {
    const field = document.createElement('textarea')
    new Function('document', CANVAS_RENAME_KEYBOARD)({
      querySelector: () => field,
      activeElement: field,
    })
    for (const key of ['autocorrect', 'autocapitalize', 'autocomplete'])
      expect(field.getAttribute(key)).toBe('off')
    expect(field.spellcheck).toBe(false)
  })
  it('does not prepare a native rename field that lost focus', () => {
    const field = document.createElement('textarea')
    const other = document.createElement('input')
    expect(
      new Function('document', CANVAS_RENAME_KEYBOARD)({
        querySelector: () => field,
        activeElement: other,
      })
    ).toBeNull()
    expect(field.getAttribute('autocorrect')).toBeNull()
  })
  it('types a native rename once and leaves verification to the persisted end state', async () => {
    const source = readFileSync(resolve(__dirname, '../e2e/canvasEditor.e2e.test.ts'), 'utf8')
    const body = source
      .slice(source.indexOf('const type = '), source.indexOf('const shot = '))
      .replace('text: string', 'text')
      .replace('run<{ expected: string }>', 'run')
    const run = vi.fn(() => ({ expected: 'sample-renamed' }))
    const typeText = vi.fn()
    const until = vi.fn()
    const type = new Function(
      'onPhone',
      'run',
      'canvasTypingState',
      'typeText',
      'measured',
      'until',
      `${body}; return type`
    )(
      () => true,
      run,
      canvasTypingState,
      typeText,
      (_kind: string, action: () => unknown) => action(),
      until
    )
    await type('sample-renamed', false)
    expect(typeText).toHaveBeenCalledExactlyOnceWith('sample-renamed', 'keys')
    expect(run).toHaveBeenCalledTimes(1)
    expect(until).not.toHaveBeenCalled()
    run.mockReturnValue({ expected: 'qx' })
    await type('qx')
    expect(until).toHaveBeenCalledExactlyOnceWith('document.activeElement?.value==="qx"', 'type')
  })

  it('reports the observed field value when a condition times out', async () => {
    const page = new Function(
      'document',
      `return (async()=>{${canvasCondition('return false', 5)}})()`
    )
    await expect(page({ activeElement: { value: 'Sample-renamed' } })).rejects.toThrow(
      'observed field value: "Sample-renamed"'
    )
  })

  it('gives both attachment fixtures short, distinct searchable names', () => {
    const names = Object.values(canvasAttachmentNames('abcd-1234'))
    expect(new Set(names).size).toBe(2)
    const paths = names.map((name) => `Sample canvas abcd-1234/sample-assets/${name}`)
    for (const [index, name] of names.entries()) {
      expect(name.length).toBeLessThanOrEqual(10)
      const query = shortCanvasQuery(paths[index], [...paths, 'Other/sample-image.svg'])
      expect(query.length).toBeLessThanOrEqual(name.length)
      let matches = 0
      for (const path of paths) {
        let at = 0
        for (const char of path.toLowerCase()) if (char === query[at]) at++
        if (at === query.length) matches++
      }
      expect(matches).toBe(1)
    }
  })

  it('uses a short query which only the complete target path can match', () => {
    const target = 'Sample/sample-assets/sample-image.svg'
    const paths = [target, 'Sample/sample-assets/sample-drawing.svg', 'Other/image.md']
    const query = shortCanvasQuery(target, paths)
    expect(query.length).toBeLessThan('sample-image.svg'.length)
    const matches = paths.filter((path) => {
      let at = 0
      for (const char of path.toLowerCase()) if (char === query[at]) at++
      return at === query.length
    })
    expect(matches).toEqual([target])
  })

  it('keeps the filename fallback when equal basenames cannot be distinguished', () => {
    expect(shortCanvasQuery('One/a.svg', ['One/a.svg', 'Two/a.svg'])).toBe('a.svg')
  })

  it('never sends a directory or more than ten characters to the keyboard', () => {
    for (const name of ['sample-image.svg', 'sample-drawing.svg', 'qx1234.svg', 'wz5678.svg']) {
      const target = `Sample long directory/another directory/${name}`
      const query = shortCanvasQuery(target, [target, `Other/${name}`])
      expect(query.length).toBeLessThanOrEqual(10)
      expect(query.length).toBeLessThanOrEqual(name.length)
      expect(query).not.toContain('/')
      expect(name).toContain(query)
    }
  })

  it('can run inside the page without module bindings', () => {
    const query = new Function(
      `return (${shortCanvasQuery.toString()})`
    )() as typeof shortCanvasQuery
    expect(query('Sample/image.svg', ['Sample/image.svg', 'Sample/drawing.svg'])).toBe(
      shortCanvasQuery('Sample/image.svg', ['Sample/image.svg', 'Sample/drawing.svg'])
    )
  })

  it('reads the expected typed value in the same eval that waits for keyboard readiness', async () => {
    const field = { value: 'sample', selectionStart: 1, selectionEnd: 4, matches: () => true }
    const page = new Function(
      'document',
      'window',
      'getComputedStyle',
      'innerHeight',
      `return (async()=>{${canvasTypingState('x')}})()`
    )
    expect(
      await page(
        { activeElement: field, body: {} },
        {},
        () => ({ getPropertyValue: () => '300' }),
        800
      )
    ).toEqual({ expected: 'sxle' })
  })

  it('does not type into a different focused field after the canvas editor loses focus', async () => {
    const textarea = { value: 'sample', selectionStart: 6, selectionEnd: 6, matches: () => true }
    const other = { value: 'other', selectionStart: 5, selectionEnd: 5, matches: () => true }
    const page = new Function(
      'document',
      'window',
      'getComputedStyle',
      'innerHeight',
      'view',
      `return (async()=>{${canvasTypingState('x', 'view().contentEl.querySelector("textarea")')}})()`
    )
    const document = { activeElement: other, body: {} }
    const pending = page(
      document,
      {},
      () => ({ getPropertyValue: () => '300' }),
      800,
      () => ({ contentEl: { querySelector: () => textarea } })
    )
    setTimeout(() => {
      document.activeElement = textarea
    }, 25)
    await expect(pending).resolves.toEqual({ expected: 'samplex' })
  })
})

it('finds canvas actions in a separate phone menu document', async () => {
  const { menuItem } = await import('../e2e/helpers/canvasChrome')
  const { phoneSurfaces } = await import('../e2e/helpers/phoneGestureDelivery')
  const sheet = document.implementation.createHTMLDocument()
  const menu = sheet.createElement('div')
  menu.className = 'menu'
  const row = sheet.createElement('div')
  row.className = 'menu-item'
  const title = sheet.createElement('span')
  title.className = 'menu-item-title'
  title.textContent = 'Delete'
  row.append(title)
  menu.append(row)
  sheet.body.append(menu)
  const surfaces = phoneSurfaces(() => [document, sheet], {})
  const find = new Function('window', 'document', 'return ' + menuItem('Delete'))
  expect(find({ __e2eHost: { surfaces } }, document)).toBe(sheet.querySelector('.menu-item'))
  expect(find({}, sheet)).toBe(sheet.querySelector('.menu-item'))
})
