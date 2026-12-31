import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

const read = (file: string) => readFileSync('tests/e2e/' + file, 'utf8')

it('guards the native Mac Copy dispatch inside an acquired gesture', () => {
  const script = read('chatShortcuts.e2e.test.ts')
  expect(script).toContain("await press(['Mod'], 'c', true)")
  expect(script).toMatch(
    /await inputGesture\(async \(\) => \{[\s\S]*current\.isFocused\(\)[\s\S]*composer\?\.hasFocus\(\)[\s\S]*await dispatch\(\)/
  )
})

it.each(['delayed', 'never', 'lost before dispatch'] as const)(
  'checks native Copy focus after the window activation settles (%s)',
  async (scenario) => {
    const script = read('chatShortcuts.e2e.test.ts')
    const body = script.split('await inputGesture(async () => {')[1].split('})\n        } else')[0]
    let elapsed = 0
    let reads = 0
    let dispatched = false
    const contents = { id: 2 }
    const current = { id: 1, webContents: contents, focus() {}, isFocused: () => true }
    const run = new Function(
      'remote',
      'contents',
      'window',
      'document',
      'debuggerApi',
      'performance',
      'setTimeout',
      'dispatch',
      'return (async () => {' + body + '})()'
    )
    const result = run(
      { getCurrentWindow: () => current },
      contents,
      { __abeleTest: { composer: () => ({ focus() {}, hasFocus: () => true }) } },
      {
        hasFocus: () => {
          reads++
          return scenario === 'delayed'
            ? elapsed >= 50
            : scenario === 'lost before dispatch' && reads === 1
        },
      },
      { isAttached: () => true },
      { now: () => elapsed },
      (callback: () => void, ms: number) => {
        expect(ms).toBe(25)
        elapsed += ms
        callback()
      },
      () => {
        dispatched = true
      }
    )
    if (scenario === 'delayed') {
      await result
      expect(elapsed).toBe(50)
      expect(dispatched).toBe(true)
    } else {
      await expect(result).rejects.toThrow(
        /Native Copy does not own focus:.*"documentFocused":false/
      )
      expect(elapsed).toBe(scenario === 'never' ? 2000 : 0)
      expect(dispatched).toBe(false)
    }
  }
)
