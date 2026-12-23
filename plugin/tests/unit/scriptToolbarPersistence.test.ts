import { ref } from 'vue'
import { beforeEach, expect, it, vi } from 'vitest'
import type { ScriptService } from '@/scripting/ScriptService'
import { ScriptToolbar } from '@/scripting/toolbarButtons'

const state = vi.hoisted(() => ({ app: {} as any, config: {} as any }))
vi.mock('@/stores/GlobalStore', () => ({
  GlobalStore: { getInstance: () => ({ app: state.app }) },
}))
vi.mock('@/services/AbeleConfig', () => ({ AbeleConfig: { getInstance: () => state.config } }))
vi.mock('@/i18n', () => ({ t: (key: string) => key }))

const HAND = 'editor:toggle-bold'
const OLD = 'sample:script-old'
const NEW = 'sample:script-new'
const OFFERED = 'abele-script-toolbar-offered'
const settle = async () => {
  for (let i = 0; i < 40; i++) await Promise.resolve()
}

function fixture(name = 'old', offered: Record<string, string> = {}) {
  let commands = offered[OLD] ? [OLD, HAND] : [HAND]
  const local: Record<string, unknown> = { [OFFERED]: offered }
  const saveConfig = vi.fn(async () => {})
  state.app = {
    workspace: {},
    vault: {
      getConfig: (key: string) => (key === 'mobileToolbarCommands' ? [...commands] : undefined),
      setConfig: (_key: string, value: string[]) => {
        commands = [...value]
      },
      saveConfig,
    },
    loadLocalStorage: (key: string) => local[key],
    saveLocalStorage: (key: string, value: unknown) => {
      local[key] = value
    },
  }
  state.config = {
    ai: { toolbarScripts: [] },
    plugin: { manifest: { id: 'sample' } },
    version: ref(0),
  }
  const service = {
    scriptList: ref([
      { path: 'Scripts/sample.js', commandId: `script-${name}`, meta: { name, toolbar: true } },
    ]),
  }
  const toolbar = new ScriptToolbar(service as unknown as ScriptService)
  return {
    toolbar,
    unpin: () => {
      service.scriptList.value[0].meta.toolbar = false
    },
    local,
    saveConfig,
    commands: () => commands,
    replace: (value: string[]) => {
      commands = value
    },
  }
}

beforeEach(() => vi.clearAllMocks())

it('does not mistake a toolbar config replacement during save for a manual removal', async () => {
  const f = fixture()
  let saved!: () => void
  f.saveConfig.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        saved = resolve
      })
  )
  f.toolbar.sync()
  expect(f.commands()).toEqual([OLD, HAND])
  expect(f.local[OFFERED]).toEqual({})
  // The host config and the offered record have separate persistence lifetimes.
  f.replace([HAND])
  f.toolbar.sync()
  expect(f.saveConfig).toHaveBeenCalledOnce()
  saved?.()
  await settle()
  expect(f.commands()).toEqual([OLD, HAND])
  expect(f.local[OFFERED]).toEqual({ [OLD]: 'Scripts/sample.js' })
  f.toolbar.stop()
})

it('retains the last offered record after a failed save and retries on the next sync', async () => {
  const f = fixture()
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    f.saveConfig.mockRejectedValueOnce(new Error('sample config save failure'))
    f.toolbar.sync()
    await settle()
    expect(f.local[OFFERED]).toEqual({})
    expect(log).toHaveBeenCalledOnce()
    f.toolbar.sync()
    await settle()
    expect(f.local[OFFERED]).toEqual({ [OLD]: 'Scripts/sample.js' })
  } finally {
    f.toolbar.stop()
    log.mockRestore()
  }
})

it('does not publish an offered record after the toolbar stops during a save', async () => {
  const f = fixture()
  let saved!: () => void
  f.saveConfig.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        saved = resolve
      })
  )
  f.toolbar.sync()
  f.toolbar.stop()
  saved()
  await settle()
  expect(f.local[OFFERED]).toEqual({})
  expect(f.saveConfig).toHaveBeenCalledOnce()
})

it('serializes a sync requested synchronously by the host config change event', async () => {
  const f = fixture()
  const setConfig = state.app.vault.setConfig
  state.app.vault.setConfig = (key: string, value: string[]) => {
    setConfig(key, value)
    f.toolbar.sync()
  }
  f.toolbar.sync()
  await settle()
  expect(f.commands()).toEqual([OLD, HAND])
  expect(f.saveConfig).toHaveBeenCalledOnce()
  f.toolbar.stop()
})

it('keeps the renamed id when an earlier toolbar config arrives during its save', async () => {
  const f = fixture('new', { [OLD]: 'Scripts/sample.js' })
  let saved!: () => void
  f.saveConfig.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        saved = resolve
      })
  )
  f.toolbar.sync()
  f.replace([OLD, HAND])
  f.toolbar.sync()
  saved?.()
  await settle()
  expect(f.commands()).toEqual([NEW, HAND])
  expect(f.local[OFFERED]).toEqual({ [NEW]: 'Scripts/sample.js' })
  // A later manual removal of a durably offered command still stays off.
  f.replace([HAND])
  f.toolbar.sync()
  await settle()
  expect(f.commands()).toEqual([HAND])
  f.toolbar.stop()
})

it('offers a script independently on the button strip and respects removal from only that strip', async () => {
  const f = fixture()
  const lists: Record<string, string[]> = {
    mobileToolbarCommands: [HAND],
    mobileToolbarButtons: ['editor:undo'],
  }
  state.app.vault.getConfig = (key: string) => lists[key]
  state.app.vault.setConfig = (key: string, value: string[]) => {
    lists[key] = value
  }
  f.toolbar.sync()
  await settle()
  expect(lists.mobileToolbarButtons).toEqual([OLD, 'editor:undo'])
  lists.mobileToolbarButtons = ['editor:undo']
  f.toolbar.sync()
  await settle()
  expect(lists.mobileToolbarButtons).toEqual(['editor:undo'])
  expect(lists.mobileToolbarCommands).toEqual([OLD, HAND])
  f.toolbar.forgetOffered('Scripts/sample.js')
  f.toolbar.sync()
  await settle()
  expect(lists.mobileToolbarButtons).toEqual([OLD, 'editor:undo'])
  f.toolbar.stop()
})

it('preserves a pre-existing script on both phone lists after pin and unpin', async () => {
  const f = fixture()
  const lists: Record<string, string[]> = {
    mobileToolbarCommands: [HAND, OLD],
    mobileToolbarButtons: [OLD, 'editor:undo'],
  }
  state.app.vault.getConfig = (key: string) => lists[key]
  state.app.vault.setConfig = (key: string, value: string[]) => {
    lists[key] = value
  }
  f.toolbar.sync()
  await settle()
  expect(f.local[OFFERED]).toEqual({})
  expect(f.local['abele-script-toolbar-buttons-offered']).toBeUndefined()
  f.unpin()
  f.toolbar.sync()
  await settle()
  expect(lists.mobileToolbarCommands).toEqual([HAND, OLD])
  expect(lists.mobileToolbarButtons).toEqual([OLD, 'editor:undo'])
  f.toolbar.stop()
})
