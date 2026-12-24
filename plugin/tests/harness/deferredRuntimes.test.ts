// @vitest-environment node
import { expect, it } from 'vitest'
import { build, loadConfigFromFile, type Plugin } from 'vite'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'

/** Bundles one of the plugin's own runtimes exactly as the production configuration defers it. */
async function emit(imports: string, scratch: string) {
  const loaded = await loadConfigFromFile(
    { command: 'build', mode: 'production' },
    'vite.config.mts'
  )
  const entry = join(scratch, 'entry.js')
  writeFileSync(entry, imports)
  const output = await build({
    configFile: false,
    logLevel: 'silent',
    plugins: (loaded!.config.plugins as Plugin[]).filter(
      (one) => one.name === 'abele-deferred-package'
    ),
    resolve: { alias: { '@': resolve('src') } },
    build: {
      write: false,
      minify: 'esbuild',
      lib: { entry, formats: ['cjs'], fileName: () => 'main.js' },
      rollupOptions: { external: loaded!.config.build!.rollupOptions!.external },
    },
  })
  const bundle = Array.isArray(output) ? output[0] : output
  if (!('output' in bundle)) throw new Error('Missing output')
  return bundle.output[0].code
}

const nodeRequire = createRequire(resolve('package.json'))
function run<T>(code: string) {
  const asked: string[] = []
  const module = { exports: {} as T }
  new Function('module', 'exports', 'require', code)(module, module.exports, (id: string) => {
    asked.push(id)
    return nodeRequire(id)
  })
  return { exports: module.exports, asked }
}

const withScratch = async (test: (scratch: string) => Promise<void>) => {
  mkdirSync('.scratch', { recursive: true })
  const scratch = mkdtempSync(resolve('.scratch/deferred-runtimes-'))
  try {
    await test(scratch)
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

it('unpacks the grammars on first use, on the editor modules the host provides', () =>
  withScratch(async (scratch) => {
    const code = await emit(
      `export { css, html, javascript, javascriptLanguage, json, jsonLanguage, xml, yaml } from '@/editor/languageRuntime'`,
      scratch
    )
    const { exports, asked } = run<typeof import('@/editor/languageRuntime')>(code)
    expect(asked).toEqual([])
    const language = nodeRequire('@codemirror/language')
    for (const one of [exports.css, exports.html, exports.json, exports.xml, exports.yaml])
      expect(one()).toBeInstanceOf(language.LanguageSupport)
    expect(exports.javascript({ typescript: true })).toBeInstanceOf(language.LanguageSupport)
    expect(asked).toContain('@codemirror/language')
    expect(exports.jsonLanguage().parser.parse('{"a": 1}').toString()).toContain('Property')
    const tree = exports.javascriptLanguage().parser.configure({ dialect: 'ts jsx' })
    expect(tree.parse('const a: number = 1').toString()).toContain('VariableDeclaration')
  }))

it('evaluates formulas without shipping the function catalogue', () =>
  withScratch(async (scratch) => {
    const code = await emit(`export { formulaEngine } from '@/spreadsheet/formulaRuntime'`, scratch)
    const { exports } = run<typeof import('@/spreadsheet/formulaRuntime')>(code)
    const { AlwaysSparse, DetailedCellError, HyperFormula } = exports.formulaEngine()
    expect(exports.formulaEngine().HyperFormula).toBe(HyperFormula)
    const hf = HyperFormula.buildFromArray([[1, 2, '=SUM(A1:B1)', '=1/0']], {
      licenseKey: 'gpl-v3',
      chooseAddressMappingPolicy: new AlwaysSparse(),
    })
    expect(hf.getCellValue({ sheet: 0, row: 0, col: 2 })).toBe(3)
    expect(hf.getCellValue({ sheet: 0, row: 0, col: 3 })).toBeInstanceOf(DetailedCellError)
    expect(hf.getFunctionDetails('AVEDEV')?.shortDescription).toBeUndefined()
    hf.destroy()
  }))

it('registers the charts once and reads a picture with no code in it', () =>
  withScratch(async (scratch) => {
    const code = await emit(
      `export { chartLibrary } from '@/bases/echartsRuntime'; export { decodeQr } from '@/transfer/qrRuntime'`,
      scratch
    )
    const { exports } = run<
      typeof import('@/bases/echartsRuntime') & typeof import('@/transfer/qrRuntime')
    >(code)
    const chart = exports.chartLibrary().init(null, null, {
      renderer: 'svg',
      ssr: true,
      width: 200,
      height: 100,
    })
    chart.setOption({
      animation: false,
      xAxis: { data: ['a'] },
      yAxis: {},
      series: [{ type: 'bar', data: [1] }],
    })
    expect(chart.renderToSVGString()).toContain('<svg')
    chart.dispose()
    expect(exports.decodeQr(new Uint8ClampedArray(64).fill(255), 4, 4)).toBeNull()
  }))
