import { afterEach, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import GeneralSettings from '@/components/settings/ai/GeneralSettings.vue'
import ProviderSettings from '@/components/settings/ai/ProviderSettings.vue'
import Icon from '@/components/obsidian/Icon.vue'
import ConfirmModal from '@/components/obsidian/ConfirmModal.vue'
import Card from '@/components/obsidian/Card.vue'
import Button from '@/components/obsidian/Button.vue'
import { AbeleConfig } from '@/services/AbeleConfig'
import { useVault } from '../helpers/testEnv'
import { initializeLocale } from '../helpers/i18n'

let screen: ReturnType<typeof mount> | null = null
afterEach(() => {
  screen?.unmount()
  screen = null
  initializeLocale('en')
  vi.restoreAllMocks()
})

/** A provider is deleted from its own window, opened from the settings glyph on its row. */
async function deleteProvider(view: ReturnType<typeof mount>) {
  await view
    .findAllComponents(Icon)
    .find((icon) => icon.props('tooltip') === 'Change this provider and its models')!
    .trigger('click')
  await view
    .findAllComponents(Button)
    .find((b) => b.props('text') === 'Delete')!
    .trigger('click')
}

it('does not carry a removed secret editor or its revealed value onto the next row', async () => {
  const app = useVault([])
  const config = AbeleConfig.getInstance()
  config.destroy()
  config.applySettings(undefined)
  config.ai.enabled = true
  config.ai.secrets = [
    { name: 'Sample first', keyId: 'sample-first-key' },
    { name: 'Sample second', keyId: 'sample-second-key' },
  ]
  app.secretStorage.setSecret('sample-first-key', 'first value')
  app.secretStorage.setSecret('sample-second-key', 'second value')
  vi.spyOn(config, 'saveSettings').mockResolvedValue(undefined)
  screen = mount(GeneralSettings, {
    // Named secrets are on the agent settings' General tab.
    props: { page: 'general' },
    global: { stubs: { Dropdown: true, Search: true } },
  })
  const card = (title: string) =>
    screen!.findAllComponents(Card).find((item) => item.props('title') === title)!
  await card('Sample first').trigger('click')
  await card('Sample first')
    .findAllComponents(Icon)
    .find((icon) => icon.props('tooltip') === 'Show the key')!
    .vm.$emit('click')
  await card('Sample first')
    .findAllComponents(Icon)
    .find((icon) => icon.props('tooltip') === 'Remove this secret')!
    .vm.$emit('click')
  await screen.findComponent(ConfirmModal).vm.$emit('confirm')
  expect(screen.find('.abele-ai-secret__editor').exists()).toBe(false)
  await card('Sample second').trigger('click')
  expect(card('Sample second').find('input[type="password"]').exists()).toBe(true)
})

it('keeps a key still used by voice input when its image provider is deleted', async () => {
  const app = useVault([])
  const config = AbeleConfig.getInstance()
  config.destroy()
  config.applySettings(undefined)
  config.ai.enabled = true
  config.ai.imageProviders = [
    {
      id: 'sample-image-provider',
      name: 'Sample image provider',
      apiType: 'openai',
      endpoint: '',
      apiKeyId: 'sample-shared-key',
      models: [],
    },
  ]
  config.ai.voice = {
    modelId: 'sample-model',
    endpoint: '',
    apiKeyId: 'sample-shared-key',
    language: '',
  }
  app.secretStorage.setSecret('sample-shared-key', 'sample-value')
  vi.spyOn(config, 'saveSettings').mockResolvedValue(undefined)
  screen = mount(GeneralSettings, {
    // Providers, models, keys and the request limits are on the agent settings' Models tab.
    props: { page: 'models' },
    global: { stubs: { Input: true, Dropdown: true, Search: true } },
  })
  await deleteProvider(screen)
  await screen.findComponent(ConfirmModal).vm.$emit('confirm')
  expect(config.ai.imageProviders).toEqual([])
  expect(app.secretStorage.getSecret('sample-shared-key')).toBe('sample-value')
})

it('removes the stored key when an image provider is deleted', async () => {
  const app = useVault([])
  const config = AbeleConfig.getInstance()
  config.destroy()
  config.applySettings(undefined)
  config.ai.enabled = true
  config.ai.imageProviders = [
    {
      id: 'sample-image-provider',
      name: 'Sample image provider',
      apiType: 'openai',
      endpoint: '',
      apiKeyId: 'sample-image-key',
      models: [],
    },
  ]
  app.secretStorage.setSecret('sample-image-key', 'sample-value')
  vi.spyOn(config, 'saveSettings').mockResolvedValue(undefined)
  screen = mount(GeneralSettings, {
    // Providers, models, keys and the request limits are on the agent settings' Models tab.
    props: { page: 'models' },
    global: { stubs: { Input: true, Dropdown: true, Search: true } },
  })
  await deleteProvider(screen)
  await screen.findComponent(ConfirmModal).vm.$emit('confirm')
  expect(config.ai.imageProviders).toEqual([])
  expect(app.secretStorage.getSecret('sample-image-key')).toBe('')
})

it.each([
  {
    locale: 'en',
    title: 'Remove provider',
    chat: 'Remove Sample chat and its 1 model(s)? Agents pointing at those models will have no model until one is chosen again.',
    image: 'Remove sample-image and its 0 model(s)? This cannot be undone.',
  },
  {
    locale: 'de',
    title: 'Anbieter entfernen',
    chat: 'Sample chat entfernen? Modelle des Anbieters: 1. Agenten, die sie verwenden, haben kein Modell, bis ein anderes ausgewählt wird.',
    image:
      'sample-image entfernen? Modelle des Anbieters: 0. Dies kann nicht rückgängig gemacht werden.',
  },
])('asks about removing a provider in the interface language ($locale)', async (expected) => {
  useVault([])
  initializeLocale(expected.locale)
  const config = AbeleConfig.getInstance()
  config.destroy()
  config.applySettings(undefined)
  config.ai.enabled = true
  config.ai.providers = [
    {
      id: 'sample-chat',
      name: 'Sample chat',
      baseUrl: 'https://sample.invalid/v1',
      apiKeyId: '',
      models: [{ id: 'sample-model' }] as never,
    },
  ]
  config.ai.imageProviders = [
    { id: 'sample-image', name: '', apiType: 'openai', endpoint: '', apiKeyId: '', models: [] },
  ]
  vi.spyOn(config, 'saveSettings').mockResolvedValue(undefined)
  screen = mount(GeneralSettings, {
    props: { page: 'models' },
    global: { stubs: { Input: true, Dropdown: true, Search: true } },
  })
  const [chat, image] = screen.findAllComponents(ProviderSettings)
  for (const [provider, message] of [
    [chat, expected.chat],
    [image, expected.image],
  ] as const) {
    provider.vm.$emit('remove')
    await nextTick()
    const question = screen.findComponent(ConfirmModal)
    expect(question.props('title')).toBe(expected.title)
    expect(question.props('message')).toBe(message)
    question.vm.$emit('close')
    await nextTick()
  }
})
