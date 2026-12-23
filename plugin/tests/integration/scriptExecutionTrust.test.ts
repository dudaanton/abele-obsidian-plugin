import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import { sha256 } from '@abele/sync-sdk/core'
import type { App } from 'obsidian'
import { ScriptService } from '@/scripting/ScriptService'
import { AbeleConfig } from '@/services/AbeleConfig'
import { DEFAULT_AI_SETTINGS } from '@/ai/types'
import { activateScriptProvenance } from '@/scripting/trust/scriptTrustStorage'
import { openHttpStream } from '@/helpers/streamingHttp'
import { useVault } from '../helpers/testEnv'
import { setScriptConnection } from '../helpers/scriptConnection'

vi.mock('@/helpers/streamingHttp', () => ({ openHttpStream: vi.fn() }))

let app: ReturnType<typeof useVault>
let service: ScriptService
beforeEach(async () => {
  app = useVault([
    { path: 'Scripts/sample.js', content: '// @name Sample\nreturn "cached"' },
    { path: 'Scripts/parent.js', content: '// @name Parent\nreturn await runScript("Sample")' },
  ])
  AbeleConfig.getInstance().ai = { ...DEFAULT_AI_SETTINGS, scriptsFolder: 'Scripts' }
  ;(AbeleConfig.getInstance() as unknown as { plugin: unknown }).plugin = {
    register: vi.fn(),
    addCommand: vi.fn(),
    removeCommand: vi.fn(),
    addStatusBarItem: () => document.createElement('div'),
  }
  ScriptService.destroy()
  service = ScriptService.getInstance()
  await service.discover()
})
afterEach(() => {
  ScriptService.destroy()
  vi.unstubAllGlobals()
})

describe('common exact-byte script execution gate', () => {
  it('refuses a background run when the script is replaced after admission', async () => {
    const revision = service.getAll().find((script) => script.path === 'Scripts/sample.js')!.hash
    await app.vault.modify(
      app.vault.getAbstractFileByPath('Scripts/sample.js') as never,
      '// @name Sample\nctx.log("replacement")'
    )
    const log = vi.fn()
    await expect(
      service.execute(
        'Scripts/sample.js',
        {},
        {
          background: { id: 'sample-task', revision, log, stop: vi.fn() },
        }
      )
    ).rejects.toThrow('changed before its background run')
    expect(log).not.toHaveBeenCalled()
  })

  it('reports background logs separately from the result', async () => {
    await app.vault.modify(
      app.vault.getAbstractFileByPath('Scripts/sample.js') as never,
      '// @name Sample\nctx.log("sample line"); return "sample result"'
    )
    await service.refreshForReview()
    const revision = service.getAll().find((script) => script.path === 'Scripts/sample.js')!.hash
    const log = vi.fn()
    await expect(
      service.execute(
        'Scripts/sample.js',
        {},
        {
          background: { id: 'sample-task', revision, log, stop: vi.fn() },
        }
      )
    ).resolves.toBe('sample result')
    expect(log).toHaveBeenCalledExactlyOnceWith('sample line')
  })

  it('refuses forms in background runs without parking a pending answer', async () => {
    await app.vault.modify(
      app.vault.getAbstractFileByPath('Scripts/sample.js') as never,
      '// @name Sample\nawait ctx.form([{ name: "value", label: "Sample" }])'
    )
    await service.refreshForReview()
    const revision = service.getAll().find((script) => script.path === 'Scripts/sample.js')!.hash
    await expect(
      service.execute(
        'Scripts/sample.js',
        {},
        {
          background: { id: 'sample-task', revision, log: vi.fn(), stop: vi.fn() },
        }
      )
    ).rejects.toThrow('cannot request interactive input')
    expect(service.pendingForm('sample-task')).toBeNull()
  })

  it('keeps background runs from opening a separate script run', async () => {
    const revision = service.getAll().find((script) => script.path === 'Scripts/parent.js')!.hash
    await expect(
      service.execute(
        'Scripts/parent.js',
        {},
        {
          background: { id: 'sample-task', revision, log: vi.fn(), stop: vi.fn() },
        }
      )
    ).rejects.toThrow('Background scripts cannot start another script')
  })

  it.each([
    ['ctx.view({ title: "Sample" })', 'cannot open views'],
    ['return "x".repeat(10_000_000)', 'exceeds the background output limit'],
  ])('rejects unsafe background output or views: %s', async (code, message) => {
    await app.vault.modify(
      app.vault.getAbstractFileByPath('Scripts/sample.js') as never,
      '// @name Sample\n' + code
    )
    await service.refreshForReview()
    const revision = service.getAll().find((script) => script.path === 'Scripts/sample.js')!.hash
    await expect(
      service.execute(
        'Scripts/sample.js',
        {},
        {
          background: { id: 'sample-task', revision, log: vi.fn(), stop: vi.fn() },
        }
      )
    ).rejects.toThrow(message)
  })

  it('cancels a detached fetch and timer before releasing a background result', async () => {
    const cancelled = vi.fn()
    vi.mocked(openHttpStream).mockImplementationOnce(async (_hop, signal) => ({
      status: 200,
      headers: new Headers(),
      body: new ReadableStream({
        start(writer) {
          const abort = () => {
            cancelled()
            writer.error(new Error('sample cancellation'))
          }
          if (signal.aborted) abort()
          else signal.addEventListener('abort', abort, { once: true })
          writer.enqueue(new TextEncoder().encode('sample ready\n'))
        },
      }),
    }))
    await app.vault.modify(
      app.vault.getAbstractFileByPath('Scripts/sample.js') as never,
      `// @name Sample
      await new Promise(resolve => {
        void ctx.fetch("https://sample.invalid/stream", { onChunk: resolve })
      })
      window.setTimeout(() => { globalThis.sampleBackgroundTimer = true }, 0)
        globalThis.setTimeout(() => { globalThis.sampleGlobalTimer = true }, 0)
      return "done"
    `
    )
    await service.refreshForReview()
    const revision = service.getAll().find((script) => script.path === 'Scripts/sample.js')!.hash
    await expect(
      service.execute(
        'Scripts/sample.js',
        {},
        {
          background: { id: 'sample-task', revision, log: vi.fn(), stop: vi.fn() },
        }
      )
    ).resolves.toBe('done')
    expect(cancelled).toHaveBeenCalledOnce()
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(globalThis).not.toHaveProperty('sampleBackgroundTimer')
    expect(globalThis).not.toHaveProperty('sampleGlobalTimer')
  })

  it('disposes books listeners when their background run returns', async () => {
    const off = vi.spyOn(app.vault, 'offref')
    await app.vault.modify(
      app.vault.getAbstractFileByPath('Scripts/sample.js') as never,
      '// @name Sample\nctx.books.onChange(() => {}, { signal: new AbortController().signal })'
    )
    await service.refreshForReview()
    const revision = service.getAll().find((script) => script.path === 'Scripts/sample.js')!.hash
    const before = off.mock.calls.length
    await service.execute(
      'Scripts/sample.js',
      {},
      {
        background: { id: 'sample-task', revision, log: vi.fn(), stop: vi.fn() },
      }
    )
    expect(off.mock.calls.length - before).toBe(4)
  })

  it('serializes a background result once', async () => {
    await app.vault.modify(
      app.vault.getAbstractFileByPath('Scripts/sample.js') as never,
      '// @name Sample\nlet n = 0; return { toJSON() { return ++n === 1 ? "ok" : "too late" } }'
    )
    await service.refreshForReview()
    const revision = service.getAll().find((script) => script.path === 'Scripts/sample.js')!.hash
    await expect(
      service.execute(
        'Scripts/sample.js',
        {},
        {
          background: { id: 'sample-task', revision, log: vi.fn(), stop: vi.fn() },
        }
      )
    ).resolves.toBe('"ok"')
  })

  it('runs current full bytes, not discovery-cached code', async () => {
    await app.vault.modify(
      app.vault.getAbstractFileByPath('Scripts/sample.js') as never,
      '// @name Sample\nreturn "fresh"'
    )
    await expect(service.execute('Scripts/sample.js', {}, { source: 'command' })).resolves.toBe(
      'fresh'
    )
  })
  it('does not execute cached bytes after the file disappears', async () => {
    await app.vault.delete(app.vault.getAbstractFileByPath('Scripts/sample.js') as never)
    await expect(service.execute('Scripts/sample.js', {})).rejects.toThrow()
  })
  it.each(['command', 'note', 'link', 'agent', 'script', 'view', 'automation'] as const)(
    'blocks managed bytes from %s until exact-byte approval exists',
    async (source) => {
      const factory = new IDBFactory()
      vi.stubGlobal('indexedDB', factory)
      setScriptConnection(app, {
        endpoint: 'https://sync.example',
        vaultId: 'sample-vault',
        principal: 'sample-device',
        facet: 'personal',
        grantId: null,
      })
      const trust = await activateScriptProvenance(
        app as unknown as App,
        {
          endpoint: 'https://sync.example',
          vaultId: 'sample-vault',
          principal: 'sample-device',
          facet: 'personal',
          grantId: null,
        },
        factory
      )
      await trust.provenance.record('Scripts/sample.js', 'sample-file')
      trust.store.close()
      await expect(service.execute('Scripts/sample.js', {}, { source })).rejects.toThrow(/approval/)
    }
  )
  it('blocks a nested child whose managed provenance is unknown', async () => {
    const factory = new IDBFactory()
    vi.stubGlobal('indexedDB', factory)
    setScriptConnection(app, {
      endpoint: 'https://sync.example',
      vaultId: 'sample-vault',
      principal: 'sample-device',
      facet: 'personal',
      grantId: null,
    })
    const trust = await activateScriptProvenance(
      app as unknown as App,
      {
        endpoint: 'https://sync.example',
        vaultId: 'sample-vault',
        principal: 'sample-device',
        facet: 'personal',
        grantId: null,
      },
      factory
    )
    await trust.provenance.record('Scripts/parent.js', 'sample-parent')
    const source = await trust.provenance.lookup('Scripts/parent.js')
    const sha = await sha256(
      new Uint8Array(await app.vault.adapter.readBinary('Scripts/parent.js'))
    )
    await trust.store.setMeta(
      `script-approval:${JSON.stringify([source!.binding, source!.fileId, sha])}`,
      'approved'
    )
    trust.store.close()
    await expect(service.execute('Scripts/parent.js', {})).rejects.toThrow(/provenance/)
  })
})
