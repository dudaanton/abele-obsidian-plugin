// @vitest-environment node
import { expect, it } from 'vitest'
import { build, loadConfigFromFile, type Plugin } from 'vite'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { packedAssetsPlugin } from '../../scripts/packed-assets.mjs'

async function bundle(entry: string, plugins: Plugin[]) {
  const output = await build({
    configFile: false,
    logLevel: 'silent',
    plugins,
    resolve: { alias: { '@': resolve('src') } },
    build: {
      write: false,
      minify: 'esbuild',
      lib: { entry, formats: ['cjs'], fileName: () => 'main.js' },
    },
  })
  const one = Array.isArray(output) ? output[0] : output
  if (!('output' in one)) throw new Error('Missing output')
  return one.output[0].code
}

it('expands packed text and bytes only when they are read', async () => {
  mkdirSync('.scratch', { recursive: true })
  const scratch = mkdtempSync(resolve('.scratch/packed-assets-'))
  try {
    const page = '# Sample\n\nCafé — 日本 📅 `${kept}`\n'.repeat(400)
    const bytes = Uint8Array.from({ length: 70_000 }, (_, i) => (i * 7) % 256)
    writeFileSync(join(scratch, 'page.md'), page)
    writeFileSync(join(scratch, 'sample.wasm'), bytes)
    writeFileSync(
      join(scratch, 'entry.js'),
      `import page from './page.md?packed'; import bytes from './sample.wasm?packed'; export { page, bytes }`
    )
    const code = await bundle(join(scratch, 'entry.js'), [packedAssetsPlugin() as Plugin])
    expect(code).not.toContain('Sample')
    expect(code.length).toBeLessThan(page.length)

    let expanded = 0
    const module = { exports: {} as { page(): string; bytes(): Uint8Array } }
    runInNewContext(code, {
      module,
      exports: module.exports,
      TextDecoder,
      atob: (text: string) => {
        expanded++
        return atob(text)
      },
    })
    expect(expanded).toBe(0)
    expect(module.exports.page()).toBe(page)
    expect(Buffer.from(module.exports.bytes()).equals(Buffer.from(bytes))).toBe(true)
    expect(expanded).toBe(2)
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
})

it('names an asset by its place in the repository, not on the machine', async () => {
  const plugin = packedAssetsPlugin()
  const id = await plugin.resolveId.call(
    { resolve: async () => ({ id: resolve('src/docs/tools.md') }) } as never,
    './tools.md?packed',
    resolve('src/docs/index.ts')
  )
  expect(id).toBe(`\0abele-packed:${encodeURIComponent('src/docs/tools.md')}?asset`)
})

it('keeps the release history out of the start in the production configuration', async () => {
  const loaded = await loadConfigFromFile(
    { command: 'build', mode: 'production' },
    'vite.config.mts'
  )
  const plugins = loaded!.config.plugins as { name: string; load?: (id: string) => string }[]
  expect(plugins.map((one) => one.name)).toContain('abele-packed-assets')
  const source = plugins.find((one) => one.name === 'abele-changelog')!.load!(
    '\0virtual:abele-changelog'
  )
  const { version } = JSON.parse(readFileSync('../manifest.json', 'utf8'))
  expect(source).toContain(`runningVersion = ${JSON.stringify(version)}`)
  expect(source).toMatch(/export default \(\) => JSON\.parse\(unpackText\("/)
  expect(source).not.toContain('"features"')
})
