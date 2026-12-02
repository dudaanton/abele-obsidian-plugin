import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'

const root = join(__dirname, '../..')
const manifest = JSON.parse(
  readFileSync(join(root, 'tests/e2e/native-input-scoped.json'), 'utf8')
) as { schema: number; files: string[] }

it('lists unique desktop suites that use the leased native input ports', () => {
  expect(manifest.schema).toBe(1)
  expect(new Set(manifest.files).size).toBe(manifest.files.length)
  for (const file of manifest.files) {
    expect(file).toMatch(/^tests\/e2e\/[^/]+\.e2e\.test\.ts$/)
    const source = readFileSync(join(root, file), 'utf8')
    const targets = source.match(/^targets\(([^)]*)\)/m)
    if (targets) expect(targets[1], file).toContain('desktop')
    // Electron's synchronous port bypasses the async lease adapter. Keep these suites on
    // the whole-file lease until each action is explicitly enclosed by a native helper.
    expect(/\.\s*sendInputEvent\s*\(/.test(source), file).toBe(false)
    // Saving, asserting and restoring the system clipboard spans several input gestures.
    expect(/\bclipboard\.(?:read|write|clear)\w*\s*\(/.test(source), file).toBe(false)
  }
})
