import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { createRequire } from 'node:module'
import { runInThisContext } from 'node:vm'
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb'
import { load as loadYaml } from 'js-yaml'
import { request as httpRequest } from 'node:http'
import * as obsidian from '../mocks/obsidian'
import { buildFakeVault } from './fakeVault'
import { productionWindowLocks } from './productionWindowLocks'

const locks = productionWindowLocks()
const syncWindowShutdown = Symbol.for('abele.sync.window-shutdown')
const syncTeardown = Symbol.for('abele.sync.teardown')

/** Electron's native session has no WebView CORS policy and never follows a redirect here. */
export const nativeFetch: typeof fetch = async (input, init) => {
  if (init?.redirect !== 'manual')
    throw new Error('Production native transport lost its redirect policy')
  const url = new URL(
    typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  )
  return new Promise<Response>((resolve, reject) => {
    const req = httpRequest(
      url,
      { method: init?.method, headers: Object.fromEntries(new Headers(init?.headers)) },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk) => chunks.push(Buffer.from(chunk)))
        res.on('end', () => {
          init?.signal?.removeEventListener('abort', abort)
          resolve(
            new Response(Buffer.concat(chunks), {
              status: res.statusCode,
              headers: res.headers as Record<string, string>,
            })
          )
        })
        res.on('error', reject)
      }
    )
    const abort = () => req.destroy(new Error('Native request aborted'))
    init?.signal?.addEventListener('abort', abort, { once: true })
    req.on('error', reject)
    if (init?.body) req.write(init.body)
    req.end()
  })
}

/** Evaluate the unmodified single production plugin bundle against a native host stand-in. */
export async function productionPluginCode(): Promise<string> {
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `
    import { build } from 'vite';
    const result = await build({ configFile: 'vite.config.mts', mode: 'production', logLevel: 'silent', build: { write: false } });
    const outputs = (Array.isArray(result) ? result : [result]).flatMap(r => r.output);
    process.stdout.write(outputs.find(o => o.type === 'chunk').code);
  `,
    ],
    { maxBuffer: 32 * 1024 * 1024, env: { ...process.env, NODE_ENV: 'production' } }
  )
  return stdout
}

export async function bootProductionPlugin(
  code: string,
  prepared?: (plugin: any, unload: () => Promise<void>) => void
) {
  const app = buildFakeVault([]) as any
  if (!navigator.locks)
    Object.defineProperty(navigator, 'locks', { configurable: true, value: locks })
  app.appId = 'sample-' + crypto.randomUUID()
  app.vault.getConfig = (key: string) =>
    key === 'tabSize' ? 4 : key === 'showIndentGuide' ? true : undefined
  const ready: Array<() => void> = []
  let layoutReady = false
  Object.assign(app.workspace, {
    onLayoutReady: (fn: () => void) => (layoutReady ? fn() : ready.push(fn)),
    getActiveViewOfType: () => null,
    getMostRecentLeaf: () => null,
    getLayout: () => ({ type: 'split', children: [] }),
    getLeavesOfType: () => [],
    iterateAllLeaves: () => {},
  })
  app.plugins = { plugins: {} }
  app.setting = { addSettingTab: () => {} }
  const caches = new Map<string, any>()
  app.metadataCache.getCache = (path: string) =>
    caches.get(path) ?? app.metadataCache.getFileCache(app.vault.getAbstractFileByPath(path))
  const metadata = async (file: any) => {
    if (!file.path.endsWith('.md')) return
    const source = await app.vault.read(file)
    const links: any[] = [],
      embeds: any[] = []
    const start = source.startsWith('---\n') ? source.indexOf('\n---', 4) + 4 : 0
    const parsed = start > 4 ? loadYaml(source.slice(4, start - 4)) : null
    app.setFrontmatter(
      file.path,
      parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
    )
    for (const match of source.slice(start).matchAll(/!?\[\[([^\]]+)\]\]/g)) {
      const offset = start + match.index!
      const item = {
        link: match[1],
        original: match[0],
        position: { start: { offset }, end: { offset: offset + match[0].length } },
      }
      ;(match[0].startsWith('!') ? embeds : links).push(item)
    }
    const cache = { ...app.metadataCache.getFileCache(file), links, embeds }
    caches.set(file.path, cache)
    app.emit('metadataCache', 'changed', file, source, cache)
  }
  for (const verb of ['create', 'modify', 'createBinary', 'modifyBinary', 'process'] as const) {
    const original = app.vault[verb].bind(app.vault)
    app.vault[verb] = async (...args: any[]) => {
      const result = await original(...args)
      const file = verb.startsWith('create') ? result : args[0]
      file.stat.size = (await app.vault.readBinary(file)).byteLength
      file.stat.mtime = Date.now()
      app.emit('vault', verb.startsWith('create') ? 'create' : 'modify', file)
      await metadata(file)
      return result
    }
  }
  app.vault.rename = async (file: { path: string }, to: string) => {
    const from = file.path
    await app.vault.adapter.rename(from, to)
    const renamed = app.vault.getFileByPath(to)!
    app.emit('vault', 'rename', renamed, from)
    await metadata(renamed)
  }
  if (!(window.indexedDB instanceof IDBFactory))
    Object.defineProperty(window, 'indexedDB', { configurable: true, value: new IDBFactory() })
  if (!globalThis.IDBKeyRange)
    Object.defineProperty(globalThis, 'IDBKeyRange', { configurable: true, value: IDBKeyRange })
  const native = createRequire(import.meta.url)
  const network = {
    loseAssetCommit: false,
    requests: [] as { path: string; key: string | null; body: string | null }[],
  }
  const sessionFetch: typeof fetch = async (input, init) => {
    const response = await nativeFetch(input, init)
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    network.requests.push({
      path: new URL(url).pathname,
      key: new Headers(init?.headers).get('idempotency-key'),
      body: typeof init?.body === 'string' ? init.body : null,
    })
    if (
      network.loseAssetCommit &&
      init?.method === 'POST' &&
      new URL(url).pathname === '/v2/group-assets' &&
      response.ok
    ) {
      network.loseAssetCommit = false
      throw new Error('Sample successful publication response lost')
    }
    return response
  }
  const handlers = new Map<string, (...args: any[]) => Promise<unknown>>()
  const destroyed = new Set<() => void>()
  const contents = {
    id: 1,
    session: { fetch: sessionFetch },
    once: (_event: string, listener: () => void) => destroyed.add(listener),
    removeListener: (_event: string, listener: () => void) => destroyed.delete(listener),
  }
  const mainElectron = {
    webContents: { fromId: (id: number) => (id === contents.id ? contents : null) },
    ipcMain: {
      handle: (channel: string, handler: (...args: any[]) => Promise<unknown>) => {
        if (handlers.has(channel)) throw new Error('Duplicate sample IPC handler')
        handlers.set(channel, handler)
      },
      removeHandler: (channel: string) => handlers.delete(channel),
    },
  }
  const rendererElectron = {
    ipcRenderer: {
      invoke: async (channel: string, ...args: unknown[]) => {
        await Promise.resolve()
        const handler = handlers.get(channel)
        if (!handler) throw new Error('Missing sample IPC handler')
        return structuredClone(
          await handler({ sender: { id: contents.id } }, ...structuredClone(args))
        )
      },
    },
  }
  const remote = {
    getCurrentWebContents: () => contents,
    require: (id: string) => (id === 'electron' ? mainElectron : native(id)),
    getGlobal: (name: string) => (globalThis as any)[name],
  }
  const safeStorage = {
    isEncryptionAvailable: () => true,
    encryptString: (value: string) => Buffer.from(value.split('').reverse().join('')),
    decryptString: (value: Uint8Array) =>
      Buffer.from(value).toString().split('').reverse().join(''),
  }
  Object.defineProperty(window, 'electron', {
    configurable: true,
    value: { remote: { safeStorage } },
  })
  const module = { exports: {} as any }
  const evaluate = runInThisContext(`(function(module, exports, require) { ${code}\n})`)
  evaluate(module, module.exports, (id: string) => {
    if (id === 'obsidian') return obsidian
    if (id === '@electron/remote') return remote
    if (id === 'electron') return rendererElectron
    return native(id)
  })
  const Plugin = module.exports.default ?? module.exports
  const plugin = new Plugin()
  const disposals: Array<() => void> = []
  const settingTabs: obsidian.PluginSettingTab[] = []
  Object.assign(plugin, {
    app,
    manifest: { id: 'abele', version: '1.72.0', dir: '.obsidian/plugins/abele' },
    loadData: async () => null,
    saveData: async () => {},
    addStatusBarItem: () => document.createElement('div'),
    addSettingTab: (tab: obsidian.PluginSettingTab) => settingTabs.push(tab),
    addCommand: () => {},
    removeCommand: () => {},
    register: (fn: () => void) => disposals.push(fn),
    registerInterval: (id: number) => disposals.push(() => window.clearInterval(id)),
    registerDomEvent: (target: EventTarget, event: string, fn: EventListener, options?: any) => {
      target.addEventListener(event, fn, options)
      disposals.push(() => target.removeEventListener(event, fn, options))
    },
    registerEvent: () => {},
    registerView: () => {},
    registerBasesView: () => {},
    registerExtensions: () => {},
    registerEditorExtension: () => {},
    registerMarkdownPostProcessor: () => {},
    registerMarkdownCodeBlockProcessor: () => {},
    registerObsidianProtocolHandler: () => {},
    addRibbonIcon: () => {},
  })
  let closing: Promise<void> | undefined
  const destroy = async () => {
    try {
      plugin.onunload()
    } finally {
      for (const dispose of disposals.splice(0).reverse()) dispose()
    }
    // The plugin's registered disposal owns the engine and the final storage and lock barriers.
    await Promise.all([app[syncWindowShutdown], app[syncTeardown]])
    for (const listener of [...destroyed]) listener()
    if (handlers.size) throw new Error('Sample window retained IPC handlers after destruction')
  }
  const close = () => (closing ??= destroy())
  prepared?.(plugin, close)
  await plugin.onload()
  layoutReady = true
  // Deliberately deliver callbacks even after unloading, as a host callback already queued
  // before unload can still run. The plugin must fence its own work.
  ready.splice(0).forEach((fn) => fn())
  return {
    app,
    plugin,
    metadata,
    network,
    settings: () => {
      const tab = settingTabs[0] as any
      if (!tab) throw new Error('Production plugin did not register its settings tab')
      tab.containerEl = document.createElement('div')
      document.body.appendChild(tab.containerEl)
      const container = tab.containerEl as HTMLElement
      disposals.push(() => container.remove())
      tab.display()
      return tab.containerEl as HTMLElement
    },
    close,
  }
}
