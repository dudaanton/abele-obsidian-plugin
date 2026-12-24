import { readFile } from 'node:fs/promises'
import { dirname, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateRawSync } from 'node:zlib'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const suffix = '?packed'
const virtual = '\0abele-packed:'

/**
 * Large files the plugin carries but rarely opens: its reference pages, a decoder's WebAssembly.
 *
 * A string constant at the top of a module is copied into memory while `main.js` starts, on top
 * of the source it came from. `import read from './page.md?packed'` gives a function instead: the
 * literal inside it is compressed, and is neither built nor expanded until the first call.
 * Markdown reads as a string, anything else as bytes. Callers keep what they read.
 */
export function packedAssetsPlugin() {
  return {
    name: 'abele-packed-assets',
    enforce: 'pre',
    async resolveId(source, importer) {
      if (!source.endsWith(suffix)) return null
      const resolved = await this.resolve(source.slice(0, -suffix.length), importer, {
        skipSelf: true,
      })
      if (!resolved) return null
      // Encoded, so nothing takes the id for a file: no extension, and no `node_modules` folder,
      // which the test runner would hand to Node unbundled. Relative, because the build report
      // names modules by id and must not depend on where the checkout is.
      const file = relative(root, resolved.id.split('?')[0])
      return `${virtual}${encodeURIComponent(file)}?asset`
    },
    async load(id) {
      if (!id.startsWith(virtual)) return null
      const file = resolve(root, decodeURIComponent(id.slice(virtual.length, -'?asset'.length)))
      this.addWatchFile(file)
      return packedModule(await readFile(file), file.endsWith('.md'))
    },
  }
}

/** The module text for one asset; also used for data the build makes itself. */
export function packedModule(content, text) {
  return `${unpackImport(text)}\nexport default () => ${packedCall(content, text)}\n`
}

export function unpackImport(text) {
  return `import { ${text ? 'unpackText' : 'unpackBytes'} } from '@/helpers/unpack'`
}

export function packedCall(content, text) {
  const packed = deflateRawSync(content, { level: 9 }).toString('base64')
  return `${text ? 'unpackText' : 'unpackBytes'}(${JSON.stringify(packed)})`
}
