/**
 * Settings from another device arriving while the plugin is being switched off or updated: the
 * reload goes on in the background, and what it would show belongs to a copy that is gone.
 */
import { beforeEach, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import AbelePlugin from '@/main'
import { AgentRegistry } from '@/ai/agents/AgentRegistry'
import { AbeleConfig } from '@/services/AbeleConfig'
import { GlobalStore } from '@/stores/GlobalStore'
import { deferred } from '../helpers/deferred'

const shown = vi.hoisted(() => ({ button: vi.fn(), look: vi.fn(), secrets: vi.fn() }))
vi.mock('@/quickButton/mount', () => ({ applyQuickButton: shown.button, setQuickButton: vi.fn() }))
vi.mock('@/helpers/settingsLook', () => ({ applySettingsLook: shown.look }))
vi.mock('@/secrets/SecretStore', async (original) => ({
  ...(await original<object>()),
  secrets: () => ({ load: shown.secrets }),
}))

const steps = ['reload', 'secrets', 'legacy', 'scripts folder'] as const
let held: ReturnType<typeof deferred<void>>
let plugin: AbelePlugin & { unloaded: boolean; syncAiFeatures: ReturnType<typeof vi.fn> }

function hold(step: (typeof steps)[number] | null) {
  held = deferred<void>()
  const at = (name: (typeof steps)[number]) => (name === step ? held.promise : Promise.resolve())
  shown.secrets.mockImplementation(() => at('secrets'))
  const config = {
    ai: { scriptsFolder: 'Scripts' },
    reloadSettings: () => at('reload').then(() => true),
    moveLegacySecrets: () => at('legacy'),
  }
  vi.spyOn(AbeleConfig, 'getInstance').mockReturnValue(config as never)
  plugin = Object.assign(Object.create(AbelePlugin.prototype), {
    unloaded: false,
    syncStarted: true,
    syncAiFeatures: vi.fn(),
    tokenEngines: { updateScriptsFolder: () => at('scripts folder') },
  })
}

beforeEach(() => {
  vi.restoreAllMocks()
  shown.button.mockReset()
  shown.look.mockReset()
  vi.spyOn(AgentRegistry, 'getInstance').mockReturnValue({ notifyConfigReloaded: vi.fn() } as never)
  vi.spyOn(GlobalStore, 'getInstance').mockReturnValue({ applySettings: vi.fn() } as never)
})

it('shows settings that arrived while the plugin runs', async () => {
  hold(null)
  await plugin.onExternalSettingsChange()
  expect(plugin.syncAiFeatures).toHaveBeenCalledOnce()
  expect(shown.button).toHaveBeenCalledOnce()
  expect(shown.look).toHaveBeenCalledOnce()
})

it.each(steps)('shows nothing when the plugin was unloaded during the step: %s', async (step) => {
  hold(step)
  const reloading = plugin.onExternalSettingsChange()
  await flushPromises()
  plugin.unloaded = true
  held.resolve()
  await reloading
  expect(shown.button).not.toHaveBeenCalled()
  expect(shown.look).not.toHaveBeenCalled()
  if (step !== 'scripts folder') expect(plugin.syncAiFeatures).not.toHaveBeenCalled()
})
