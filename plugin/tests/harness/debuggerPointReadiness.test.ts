// @vitest-environment node
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { NODE_UI_PROBE } from '../helpers/nodeUiProbe'

afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
})

it.each(['traceProgram', 'requestsRecording', 'debugJourney'])(
  '%s emits a valid debugger prelude',
  (file) => {
    const source = readFileSync(resolve(__dirname, `../e2e/${file}.e2e.test.ts`), 'utf8')
    const template = source.match(/const prelude = (`[\s\S]*?`)\n/)![1]
    const script = new Function('SHOTS', 'NODE_UI_PROBE', `return ${template}`)(
      'sample-shots',
      NODE_UI_PROBE
    )
    expect(() => new Function(script)).not.toThrow()
  }
)

it.each(['traceProgram', 'requestsRecording', 'debugJourney'])(
  '%s excludes a previous menu when opening a record point',
  (file) => {
    const source = readFileSync(resolve(__dirname, `../e2e/${file}.e2e.test.ts`), 'utf8')
    const declaration = source.match(/const item=([^\n]+);\n/)![1]
    const oldMenu = {},
      newMenu = {}
    const choice = (menu: object) => ({
      closest: () => menu,
      querySelector: () => ({ textContent: 'Add record point' }),
    })
    const stale = choice(oldMenu),
      fresh = choice(newMenu)
    const item = new Function('document', `return ${declaration}`)({
      querySelectorAll: () => [stale, fresh],
    })
    expect(item('Add record point', [oldMenu])).toBe(fresh)
  }
)

it.each(
  ['traceProgram', 'requestsRecording', 'debugJourney'].flatMap((file) =>
    [true, false].map((editorOpen) => ({ file, editorOpen }))
  )
)(
  '$file waits for delayed recording-folder consent (editor open: $editorOpen)',
  async ({ file, editorOpen }) => {
    vi.useFakeTimers()
    vi.setSystemTime(0)
    const source = readFileSync(resolve(__dirname, `../e2e/${file}.e2e.test.ts`), 'utf8')
    const script = source.match(
      /\/\/ The first record point of a project asks once[^\n]*\n([\s\S]*?)\n};/
    )![1]

    let saved = false
    const keep = { textContent: 'Keep them here', click: () => (saved = true) }
    const document = {
      querySelectorAll: (selector: string) =>
        selector === 'button.abele-debug-source__point'
          ? saved
            ? [{ getAttribute: () => 'Record point · sample' }]
            : []
          : Date.now() >= 3000 && !saved
            ? [keep]
            : [],
      querySelector: (selector: string) =>
        selector === '.abele-trace-point' && editorOpen && !saved ? {} : null,
    }
    const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
    const until = async (probe: () => unknown, what: string) => {
      for (let i = 0; i < 300; i++) {
        if (probe()) return
        await wait(50)
      }
      throw Error(what)
    }
    const run = new Function(
      'document',
      'wait',
      'until',
      'press',
      'options',
      'recordPointReady',
      'line',
      'debugState',
      `return (async()=>{${script}})()`
    )
    const result = run(
      document,
      wait,
      until,
      (button: typeof keep) => button.click(),
      {},
      () => saved,
      9,
      () => 'sample debugger'
    ).catch((error: unknown) => error)
    await vi.advanceTimersByTimeAsync(18000)
    expect(await result).toBeUndefined()
    expect(saved).toBe(true)
  }
)
