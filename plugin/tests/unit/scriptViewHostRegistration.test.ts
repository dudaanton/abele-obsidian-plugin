import { afterEach, describe, expect, it, vi } from 'vitest'
import AbelePlugin from '@/main'
import { AbeleConfig } from '@/services/AbeleConfig'
import { DEFAULT_AI_SETTINGS } from '@/ai/types'
import { ScriptViewService } from '@/scripting/view/ScriptViewService'
import { ScriptService } from '@/scripting/ScriptService'
import { defaultViewHost } from '@/scripting/view/host'
import { useVault } from '../helpers/testEnv'

// The view type exists even when the script index is off. Direct reader/slide runs and
// restored leaves must get the same host, without relying on a later AI startup callback.
afterEach(() => {
  vi.restoreAllMocks()
  ScriptService.destroy()
  ScriptViewService.destroy()
})

it.each([undefined, 'css'])('registers code extensions with existing claim %s', async (taken) => {
  const registrations = new Map<string, string>()
  if (taken) registrations.set(taken, 'sample-view')
  const viewRegistry = {
    getTypeByExtension: (extension: string) => registrations.get(extension),
  }
  const unload: Array<() => void> = []
  const plugin = Object.create(AbelePlugin.prototype)
  Object.assign(plugin, {
    app: Object.assign(useVault([]), { viewRegistry }),
    registerView: vi.fn(),
    registerExtensions(extensions: string[], type: string) {
      for (const extension of extensions) {
        if (registrations.has(extension)) throw new Error('Extension already registered')
        registrations.set(extension, type)
      }
      unload.push(() => {
        for (const extension of extensions) registrations.delete(extension)
      })
    },
    registerObsidianProtocolHandler: vi.fn(),
    registerDomEvent: vi.fn(),
    registerEvent: vi.fn(),
    register: (cleanup: () => void) => unload.push(cleanup),
    addCommand: vi.fn(),
    addRibbonIcon: vi.fn(),
  })

  try {
    await plugin.registerViews()
    const extensions = 'json css js ts html xml yaml yml csv txt abchat abcomment'.split(' ')
    expect(registrations).toEqual(
      new Map(
        extensions.map((extension) => [
          extension,
          extension === taken ? 'sample-view' : 'abele-code',
        ])
      )
    )
    expect(viewRegistry.getTypeByExtension('ps1')).toBe('abele-code')
    if (taken) expect(viewRegistry.getTypeByExtension(taken)).toBe('sample-view')
  } finally {
    for (const cleanup of unload.reverse()) cleanup()
  }
  expect(viewRegistry.getTypeByExtension('ps1')).toBeUndefined()
  expect(registrations).toEqual(new Map(taken ? [[taken, 'sample-view']] : []))
})

describe('script view host registration', () => {
  it('also installs the host before an early settings save starts the index', () => {
    ScriptViewService.destroy()
    const app = useVault([])
    Object.assign(app.workspace, { onLayoutReady: (fn: () => void) => fn() })
    AbeleConfig.getInstance().ai = { ...DEFAULT_AI_SETTINGS, enabled: true, scriptsEnabled: true }
    const plugin = Object.create(AbelePlugin.prototype)
    Object.assign(plugin, { app, registerAiFeatures: vi.fn() })
    const init = vi.spyOn(ScriptService.getInstance(), 'init').mockImplementation(() => {
      expect(defaultViewHost()).toBe(ScriptViewService.getInstance())
    })
    plugin.syncAiFeatures()
    expect(init).toHaveBeenCalledOnce()
  })
  it.each([false, true])('registers the host with script indexing enabled=%s', async (enabled) => {
    ScriptViewService.destroy()
    AbeleConfig.getInstance().ai = { ...DEFAULT_AI_SETTINGS, enabled, scriptsEnabled: enabled }
    const plugin = Object.create(AbelePlugin.prototype)
    Object.assign(plugin, {
      app: useVault([]),
      registerView: vi.fn(),
      registerExtensions: vi.fn(),
      registerObsidianProtocolHandler: vi.fn(),
      registerDomEvent: vi.fn(),
      registerEvent: vi.fn(),
      register: vi.fn(),
      addCommand: vi.fn(),
      addRibbonIcon: vi.fn(),
    })
    await plugin.registerViews()
    expect(defaultViewHost()).toBe(ScriptViewService.getInstance())
    expect(plugin.registerView).toHaveBeenCalledWith('abele-debug-view', expect.any(Function))
    expect(plugin.registerDomEvent).toHaveBeenCalledWith(document, 'keydown', expect.any(Function))
  })
})
