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
        // Formatting may split this call; the matrix must still be wrapped directly.
        expect(suite).toMatch(/nativeInputProbe\(\s*script\(/)
      } else expect(source.includes('nativeInputProbe'), path).toBe(true)
      expect(match[1], path).toBe('debuggerApi')
    }
  }
})

it('injects native input for vault-pinned evaluation as well as the default evaluator', () => {
  const adapter = readFileSync(join(__dirname, '../e2e/helpers/obsidianCli.ts'), 'utf8')
  // Both entry points now share error framing; input transformation must precede that frame.
  expect(adapter).toContain('const wrapped = rendererReply(nativeInputSource(code), id, true)')
  expect(adapter).toContain(
    'const wrapped = rendererReply(nativeInputSource(expression), id, false)'
  )
  expect(adapter).toContain('const value = await window.eval(${JSON.stringify(code)})')
})

it('keeps canvas drag inspection and release inside one input scope', () => {
  const canvas = readFileSync(join(__dirname, '../e2e/canvasChrome.e2e.test.ts'), 'utf8')
  expect(canvas).toContain('const heldDrag =')
  expect(canvas).toContain("'connection-drawing'")
  expect(canvas.match(/await heldDrag\(\s*`/g)).toHaveLength(2)
})

it('waits for the completed consent status before reading persisted removal', () => {
  const consent = readFileSync(join(__dirname, '../e2e/basicKeyConsent.e2e.test.ts'), 'utf8')
  const status = consent.indexOf(
    "querySelector('[role=\"status\"]')?.textContent.includes('Removed')"
  )
  const read = consent.indexOf('const removed = await plugin.loadData()')
  expect(status).toBeGreaterThan(0)
  expect(read).toBeGreaterThan(status)
  expect(consent).toContain('!!savedKey && !savedKey.allowedOrigins?.includes(origin)')
})

it('admits the phone layout catalogue per gesture instead of holding the whole file', () => {
  const scoped = JSON.parse(
    readFileSync(join(__dirname, '../e2e/native-input-scoped.json'), 'utf8')
  )
  expect(scoped.files).toContain('tests/e2e/phoneLayout.e2e.test.ts')
  const layout = readFileSync(join(__dirname, '../e2e/phoneLayout.e2e.test.ts'), 'utf8')
  expect(layout).not.toContain('.sendInputEvent(')
  expect(layout).toContain('await nativeInputCommand(')
})
