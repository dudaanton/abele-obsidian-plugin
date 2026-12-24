// @vitest-environment node
import { expect, it } from 'vitest'
import { build, loadConfigFromFile, type Plugin } from 'vite'
import { SourceMapConsumer, type RawSourceMap } from 'source-map-js'
import { asciiSource, asciiSourcePlugin } from '../../scripts/ascii-source.mjs'

const emit = async (source: string, plugins: Plugin[]) => {
  const output = await build({
    configFile: false,
    logLevel: 'silent',
    plugins: [...plugins, { name: 'sample', resolveId: () => '/sample.js', load: () => source }],
    build: {
      write: false,
      minify: 'esbuild',
      lib: { entry: 'sample.js', formats: ['cjs'], fileName: () => 'main.js' },
    },
  })
  const bundle = Array.isArray(output) ? output[0] : output
  if (!('output' in bundle)) throw new Error('Missing output')
  return bundle.output[0].code
}

const sample = `
  /*! A sample notice — kept */
  const naïve = 'é'
  export const read = (text) => [
    text.replace(/📅\\s+([^✅]+)/u, '日 $1'), /📅/.test(text), /[—…]/.test(text), /\\—/.test(text),
    \`¡\${text.length}…\`, naïve, String.raw\`\\n\`, 'a\\\\— \\u2028 😀'
  ]
`

it('emits ASCII that means what the source meant', async () => {
  const loaded = await loadConfigFromFile(
    { command: 'build', mode: 'production' },
    'vite.config.mts'
  )
  const plugins = (loaded!.config.plugins as Plugin[]).filter(
    (one) => one.name === 'abele-ascii-source'
  )
  expect(plugins).toHaveLength(1)
  const evaluate = (code: string) => {
    const module = { exports: {} as { read(text: string): unknown } }
    new Function('module', 'exports', code)(module, module.exports)
    return module.exports.read('📅 12✅…—')
  }
  const plain = await emit(sample, [])
  const ascii = await emit(sample, plugins)
  expect(plain).toMatch(/[^\0-\x7f]/)
  expect(ascii).not.toMatch(/[^\0-\x7f]/)
  expect(evaluate(ascii)).toEqual(evaluate(plain))
  expect(evaluate(ascii)).toEqual([
    '日 12✅…—',
    true,
    true,
    true,
    '¡8…',
    'é',
    '\\n',
    'a\\— \u2028 😀',
  ])
})

it('drops the backslash of an escaped character and keeps an escaped backslash', () => {
  expect(asciiSource('/\\—/')).toBe('/\\u2014/')
  expect(asciiSource('"\\\\—"')).toBe('"\\\\\\u2014"')
})

it('leaves stylesheets to their own pipeline', async () => {
  const output = await build({
    configFile: false,
    logLevel: 'silent',
    plugins: [
      asciiSourcePlugin(true) as Plugin,
      {
        name: 'sample',
        resolveId: (id) => (id.startsWith('/') ? id : `/${id}`),
        load: (id) =>
          id.endsWith('.css')
            ? '/* a — note on (`content`) */ .sample::after { content: "·" }'
            : 'import "/sample.css"; export const text = "—"',
      },
    ],
    build: {
      write: false,
      lib: { entry: 'sample.js', formats: ['cjs'], fileName: () => 'main.js' },
    },
  })
  const bundle = Array.isArray(output) ? output[0] : output
  if (!('output' in bundle)) throw new Error('Missing output')
  const css = bundle.output.find((one) => one.fileName.endsWith('.css'))
  expect(css?.type === 'asset' && String(css.source)).toContain('·')
  expect(bundle.output[0].code).toContain('\\u2014')
})

it('stops on a tagged template whose raw text it would change', async () => {
  await expect(
    emit('export const text = String.raw`a — b`', [asciiSourcePlugin(true) as Plugin])
  ).rejects.toThrow('tagged template')
})

it('keeps the source map on the bytes it emits', async () => {
  const source = [
    'export const first = (value) => value.replace(/\\—+/, "日本 — 😀") + value.alpha()',
    'export const second = (value) => `¡${value.beta()}…',
    '— ${value.gamma()}` + "é" + value.delta()',
    'export const third = (value) => value.epsilon()',
  ].join('\n')
  const emitMapped = async (enabled: boolean) => {
    const output = await build({
      configFile: false,
      logLevel: 'silent',
      plugins: [
        asciiSourcePlugin(enabled) as Plugin,
        { name: 'sample', resolveId: () => '/sample.js', load: () => source },
      ],
      build: {
        write: false,
        minify: 'esbuild',
        sourcemap: 'hidden',
        lib: { entry: 'sample.js', formats: ['cjs'], fileName: () => 'main.js' },
      },
    })
    const bundle = Array.isArray(output) ? output[0] : output
    if (!('output' in bundle)) throw new Error('Missing output')
    const file = bundle.output.find((one) => one.fileName === 'main.js.map')
    if (file?.type !== 'asset') throw new Error('Missing source map')
    const map = JSON.parse(String(file.source)) as RawSourceMap
    expect(bundle.output[0].map?.mappings).toBe(map.mappings)
    return { lines: bundle.output[0].code.split('\n'), map: new SourceMapConsumer(map) }
  }
  const segments = ({ lines, map }: Awaited<ReturnType<typeof emitMapped>>) => {
    const found: unknown[] = []
    map.eachMapping((one) => {
      const rest = lines[one.generatedLine - 1].slice(one.generatedColumn)
      found.push([asciiSource(rest), one.originalLine, one.originalColumn, one.name])
    })
    return found
  }
  const ascii = await emitMapped(true)
  expect(ascii.lines.join('')).not.toMatch(/[^\0-\x7f]/)
  // The same places in the text, however far each of them moved.
  expect(segments(ascii)).toEqual(segments(await emitMapped(false)))
  for (const name of ['alpha', 'beta', 'gamma', 'delta', 'epsilon']) {
    const line = ascii.lines.findIndex((one) => one.includes(name))
    const at = ascii.map.originalPositionFor({
      line: line + 1,
      column: ascii.lines[line].indexOf(name),
    })
    const wanted = source.split('\n').findIndex((one) => one.includes(name))
    expect(at, name).toMatchObject({
      line: wanted + 1,
      column: source.split('\n')[wanted].indexOf(name),
    })
  }
})
