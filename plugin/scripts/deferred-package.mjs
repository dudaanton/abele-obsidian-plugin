import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { BUNDLED_FROM } from './build-report.mjs'

/**
 * Wrap a bundled package's module body so a single-file build can initialize it on demand.
 *
 * `source` is what modules import, or left out for a module of our own, `entry`: that one is
 * imported by its ordinary path, so tests and the type checker see the file itself and only the
 * build puts the factory in its place. `external` names what the host provides; it is asked for
 * inside the factory. `plugins` are esbuild's: Vite's transforms do not reach this bundle.
 */
export function deferredPackagePlugin({
  source,
  entry,
  exports: names,
  target,
  minify,
  external = [],
  plugins = [],
}) {
  if (!source && !entry) throw new Error('A deferred package needs a source or an entry')
  const entryPath = entry ?? createRequire(import.meta.url).resolve(source)
  const withoutExtension = (file) => file.replace(/\.[jt]s$/, '')
  const name = source ?? entryPath.split('/').pop()
  const virtualId = '\0abele-deferred:' + name
  for (const name of names)
    if (!/^[A-Za-z_$][\w$]*$/.test(name)) throw new Error('Invalid deferred export: ' + name)
  return {
    name: 'abele-deferred-package',
    api: { source: name },
    enforce: 'pre',
    resolveId(id, importer) {
      if (id === source || id === entryPath) return virtualId
      if (!id.startsWith('/') && !(id.startsWith('.') && importer)) return null
      const file = resolve(id.startsWith('.') ? dirname(importer) : '/', id)
      return withoutExtension(file) === withoutExtension(entryPath) ? virtualId : null
    },
    async load(id) {
      if (id !== virtualId) return null
      // CommonJS output is ordinary code nested in this function, never a string evaluated
      // at runtime. Rollup can inline the import while leaving initialization in the factory.
      const bundled = await build({
        entryPoints: [entryPath],
        bundle: true,
        write: false,
        format: 'cjs',
        platform: 'browser',
        target,
        minify,
        legalComments: 'eof',
        external,
        plugins,
        metafile: true,
      })
      const [{ inputs }] = Object.values(bundled.metafile.outputs)
      const code = `
        let instance;
        function packageModule() {
          if (instance === undefined) {
            const module = { exports: {} };
            ${bundled.outputFiles[0].text}
            instance = module.exports;
          }
          return instance;
        }
        ${names.map((name) => `export function ${name}(...args) { return packageModule()[${JSON.stringify(name)}](...args); }`).join('\n')}
      `
      // Rollup sees one module here; the build report asks what is inside it.
      const contents = Object.entries(inputs).map(([file, one]) => ({
        id: resolve(file),
        bytes: one.bytesInOutput,
      }))
      return { code, meta: { [BUNDLED_FROM]: contents } }
    },
  }
}
