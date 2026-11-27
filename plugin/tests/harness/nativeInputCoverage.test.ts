import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    return entry.isDirectory() ? sources(path) : path.endsWith('.ts') ? [path] : []
  })
}

it('routes renderer input through the native input port', () => {
  const bare = sources(join(__dirname, '..')).flatMap((path) => {
    // This fixture deliberately feeds a raw call to the transformer with a fake debugger.
    if (path === join(__dirname, 'nativeInput.test.ts')) return []
    const source = readFileSync(path, 'utf8')
    return [...source.matchAll(/\.\s*sendCommand\s*\(\s*['"`]Input\./g)].map(
      (match) => `${path}:${source.slice(0, match.index).split('\n').length}`
    )
  })
  expect(bare).toEqual([])
})

it('keeps dev:cdp input behind the same port rather than spawning a bare CLI command', () => {
  const adapter = readFileSync(join(__dirname, '../e2e/helpers/obsidianCli.ts'), 'utf8')
  expect(adapter).toContain("args[0] === 'dev:cdp' && method?.startsWith('Input.')")
  expect(adapter).toContain('return await nativeInputCommand(api,')
  expect(adapter).toContain('code = nativeInputSource(code)')
  for (const path of sources(join(__dirname, '../e2e'))) {
    if (path.endsWith('/nativeInput.ts') || path.endsWith('/scriptButtonInput.ts')) continue
    const source = readFileSync(path, 'utf8')
    const dynamic = [...source.matchAll(/([\w.]+)\.sendCommand\(method, params\)/g)]
    for (const match of dynamic) {
      // These probes explicitly transform their sole CDP port before evaluation.
      if (path.endsWith('/chatScrollMatrix.ts')) {
        const suite = readFileSync(
          join(__dirname, '../e2e/helpers/chatScrollMatrixSuite.ts'),
          'utf8'
        )
        expect(suite).toContain('nativeInputProbe(script(')
      } else expect(source.includes('nativeInputProbe'), path).toBe(true)
      expect(match[1], path).toBe('debuggerApi')
    }
  }
})
