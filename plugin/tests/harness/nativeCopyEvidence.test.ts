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
