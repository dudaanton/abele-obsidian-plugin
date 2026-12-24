// @vitest-environment node
import { expect, it } from 'vitest'
import { build, type Plugin } from 'vite'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { deferredInputs, reportBundle } from '../../scripts/build-report.mjs'
import { deferredPackagePlugin } from '../../scripts/deferred-package.mjs'

/** The report of a bundle whose deferred runtimes and main graph import these packages. */
async function report(main: string[], runtimes: Record<string, string[]>) {
  mkdirSync('.scratch', { recursive: true })
  const scratch = mkdtempSync(resolve('.scratch/build-report-'))
  try {
    const names = new Set([...main, ...Object.values(runtimes).flat()])
    for (const name of names) {
      const folder = join(scratch, 'node_modules', name)
      mkdirSync(folder, { recursive: true })
      writeFileSync(join(folder, 'package.json'), JSON.stringify({ name, main: 'index.js' }))
      writeFileSync(
        join(folder, 'index.js'),
        `export const read = () => globalThis.sampleValue + ${JSON.stringify(name.repeat(50))}`
      )
    }
    const gather = (all: string[]) =>
      all.map((name, i) => `import { read as r${i} } from '${name}'`).join('\n') +
      `\nexport const run = () => [${all.map((_, i) => `r${i}()`).join()}]\n`
    const runtimeNames = Object.keys(runtimes)
    for (const name of runtimeNames)
      writeFileSync(join(scratch, `${name}.js`), gather(runtimes[name]))
    const entry = join(scratch, 'entry.js')
    writeFileSync(
      entry,
      gather(main) + runtimeNames.map((name) => `export * as ${name} from './${name}'`).join('\n')
    )
    let result: ReturnType<typeof reportBundle> | undefined
    await build({
      configFile: false,
      logLevel: 'silent',
      plugins: [
        ...runtimeNames.map(
          (name) =>
            deferredPackagePlugin({
              entry: join(scratch, `${name}.js`),
              exports: ['run'],
              target: 'es2022',
              minify: true,
            }) as Plugin
        ),
        {
          name: 'sample-report',
          generateBundle(_options, bundle) {
            const css = { type: 'asset', fileName: 'main.css', source: '' }
            result = reportBundle({ ...bundle, 'main.css': css }, deferredInputs(this))
          },
        },
      ],
      build: { write: false, lib: { entry, formats: ['cjs'], fileName: () => 'main.js' } },
    })
    return result!
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

it('counts a package bundled in the main graph and in a deferred runtime as two copies', async () => {
  const { packageCopies } = await report(['sample-a', 'sample-b'], { charts: ['sample-b'] })
  expect(packageCopies).toEqual({ 'sample-b': 2 })
})

it('counts a package bundled in two deferred runtimes as two copies', async () => {
  const { packageCopies } = await report([], { charts: ['sample-a'], reader: ['sample-a'] })
  expect(packageCopies).toEqual({ 'sample-a': 2 })
})

it('names what a deferred runtime is made of and accepts each package once', async () => {
  const { byPackage, packageCopies, mainJsBytes } = await report(['sample-a'], {
    charts: ['sample-b', 'sample-c'],
  })
  expect(packageCopies).toEqual({})
  const names = byPackage.map((one) => one.name)
  expect(names).toEqual(expect.arrayContaining(['sample-a', 'sample-b', 'sample-c']))
  expect(names.filter((name) => name.includes('abele-deferred'))).toEqual([])
  const total = byPackage.reduce((sum, one) => sum + one.bytes, 0)
  expect(Math.abs(total - mainJsBytes)).toBeLessThanOrEqual(byPackage.length)
})
