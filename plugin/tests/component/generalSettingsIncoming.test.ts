import { expect, it } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { nextTick } from 'vue'
import GeneralSettings from '@/components/settings/ai/GeneralSettings.vue'
import Checkbox from '@/components/obsidian/Checkbox.vue'
import { AbeleConfig } from '@/services/AbeleConfig'
import { useVault } from '../helpers/testEnv'
import { FakeSettings } from '../helpers/fakeSettings'
import Card from '@/components/obsidian/Card.vue'
import Icon from '@/components/obsidian/Icon.vue'

it('retains a newer invalid timeout draft when an earlier save completes', async () => {
  useVault([])
  const disk = new FakeSettings()
  const config = AbeleConfig.getInstance()
  config.init(disk as never)
  await config.loadSettings()
  config.ai.enabled = true
  const screen = mount(GeneralSettings, {
    props: { page: 'models' },
    global: { stubs: { Dropdown: true, Search: true } },
  })
  const held = disk.delays.holdNext('save')
  try {
    const input = screen.get('input[data-testid="settings-request-timeout"]')
    await input.setValue('500')
    await held.entered
    await input.setValue('5000')
    held.release()
    await flushPromises()
    expect(input.element).toHaveProperty('value', '5000')
    expect(screen.find('[role="alert"]').exists()).toBe(true)
    expect(config.ai.requestTimeoutSeconds).toBe(500)
  } finally {
    held.release()
    screen.unmount()
    config.destroy()
  }
})

it.each(['remove', 'reorder'] as const)(
  'keeps secret drafts with their identity during an incoming %s',
  async (operation) => {
    const app = useVault([])
    const disk = new FakeSettings()
    const config = AbeleConfig.getInstance()
    config.init(disk as never)
    await config.loadSettings()
    config.ai.enabled = true
    const first = { name: 'Sample first', keyId: 'sample-first-key' }
    const second = { name: 'Sample second', keyId: 'sample-second-key' }
    config.ai.secrets = [first, second]
    app.secretStorage.setSecret(first.keyId, 'first value')
    app.secretStorage.setSecret(second.keyId, 'second value')
    await config.saveSettings()
    const screen = mount(GeneralSettings, { global: { stubs: { Dropdown: true, Search: true } } })
    const card = (title: string) =>
      screen.findAllComponents(Card).find((item) => item.props('title') === title)!
    try {
      await card(first.name).trigger('click')
      await card(first.name).find('input[type="password"]').setValue('first draft')
      await card(first.name)
        .findAllComponents(Icon)
        .find((icon) => icon.props('tooltip') === 'Show the key')!
        .trigger('click')
      const incoming = config.exportSettings()
      incoming.ai = {
        ...incoming.ai!,
        secrets: operation === 'remove' ? [second] : [second, first],
      }
      disk.stored = incoming
      await config.reloadSettings()
      await nextTick()
      if (operation === 'remove') {
        expect(screen.find('.abele-ai-secret__editor').exists()).toBe(false)
        await card(second.name).trigger('click')
        expect(card(second.name).find('input[type="password"]').element).toHaveProperty(
          'value',
          'second value'
        )
      } else {
        expect(card(first.name).find('input[placeholder="Value..."]').element).toHaveProperty(
          'value',
          'first draft'
        )
        await card(first.name)
          .findAllComponents(Icon)
          .find((icon) => icon.props('tooltip') === 'Save key')!
          .trigger('click')
        await flushPromises()
        expect(app.secretStorage.getSecret(first.keyId)).toBe('first draft')
      }
      expect(app.secretStorage.getSecret(second.keyId)).toBe('second value')
    } finally {
      screen.unmount()
      config.destroy()
    }
  }
)

it('does not overwrite incoming providers and keys on the next edit of an open AI screen', async () => {
  useVault([])
  const disk = new FakeSettings()
  const config = AbeleConfig.getInstance()
  config.init(disk as never)
  await config.loadSettings()
  config.ai.enabled = true
  const screen = mount(GeneralSettings, {
    global: { stubs: { Input: true, Dropdown: true, Checkbox: true, Search: true } },
  })
  try {
    const incoming = config.exportSettings()
    incoming.ai = {
      ...incoming.ai!,
      providers: [
        {
          id: 'sample-provider',
          name: 'Incoming provider',
          baseUrl: 'https://sample.invalid/v1',
          apiKeyId: 'sample-key',
          models: [],
        },
      ],
      secrets: [{ name: 'Sample secret', keyId: 'sample-secret' }],
    }
    disk.stored = incoming
    await config.reloadSettings()
    await nextTick()
    await screen.findComponent(Checkbox).vm.$emit('toggle')
    await nextTick()
    expect(config.ai.providers[0]?.id).toBe('sample-provider')
    expect(config.ai.secrets[0]?.keyId).toBe('sample-secret')
  } finally {
    screen.unmount()
    config.destroy()
  }
})

it('updates retry limit and wait mode when their switches are clicked', async () => {
  useVault([])
  const disk = new FakeSettings()
  const config = AbeleConfig.getInstance()
  config.init(disk as never)
  await config.loadSettings()
  config.ai.enabled = true
  config.ai.autoRetry = { attempts: 3, firstDelayMs: 2000, increaseWait: true, patterns: '' }
  const screen = mount(GeneralSettings, {
    props: { page: 'general' },
    global: { stubs: { Dropdown: true, Search: true } },
  })
  const retry = screen.get('[data-testid="settings-auto-retry"]')
  const row = (name: string) =>
    retry.findAll('.setting-item').find((item) => item.find('.setting-item-name').text() === name)!
  try {
    await row('No limit').get('[role="checkbox"]').trigger('click')
    expect(config.ai.autoRetry.attempts).toBe(-1)
    expect(row('No limit').get('[role="checkbox"]').attributes('aria-checked')).toBe('true')
    await row('Increase the wait each time').get('[role="checkbox"]').trigger('click')
    expect(config.ai.autoRetry.increaseWait).toBe(false)
    expect(
      row('Increase the wait each time').get('[role="checkbox"]').attributes('aria-checked')
    ).toBe('false')
  } finally {
    screen.unmount()
    config.destroy()
  }
})

it('keeps an invalid retry pattern visible after saving the valid lines', async () => {
  useVault([])
  const disk = new FakeSettings()
  const config = AbeleConfig.getInstance()
  config.init(disk as never)
  await config.loadSettings()
  config.ai.enabled = true
  config.ai.autoRetry = { attempts: 3, firstDelayMs: 2000, increaseWait: true, patterns: '' }
  const screen = mount(GeneralSettings, {
    props: { page: 'general' },
    global: { stubs: { Dropdown: true, Search: true } },
  })
  try {
    const field = screen.get('[data-testid="settings-auto-retry"] textarea')
    await field.setValue('(unclosed\nquota|busy')
    expect(config.ai.autoRetry.patterns).toBe('quota|busy')
    await flushPromises()
    expect(field.element).toHaveProperty('value', '(unclosed\nquota|busy')
    expect(field.attributes('aria-invalid')).toBe('true')
  } finally {
    screen.unmount()
    config.destroy()
  }
})

it('keeps a half-typed retry pattern while the agent is switched off and on again', async () => {
  useVault([])
  const disk = new FakeSettings()
  const config = AbeleConfig.getInstance()
  config.init(disk as never)
  await config.loadSettings()
  config.ai.enabled = true
  config.ai.autoRetry = { attempts: 3, firstDelayMs: 2000, increaseWait: true, patterns: '' }
  const screen = mount(GeneralSettings, {
    props: { page: 'general' },
    global: { stubs: { Dropdown: true, Search: true } },
  })
  const field = () => screen.find('[data-testid="settings-auto-retry"] textarea')
  const agentSwitch = () => screen.findAllComponents(Checkbox)[0]
  try {
    await field().setValue('(unclosed\nquota')
    await agentSwitch().trigger('click')
    expect(field().exists()).toBe(false)
    await agentSwitch().trigger('click')
    expect(field().element).toHaveProperty('value', '(unclosed\nquota')
    expect(config.ai.autoRetry.patterns).toBe('quota')
  } finally {
    screen.unmount()
    config.destroy()
  }
})

it('takes in a skills folder changed elsewhere instead of overwriting it on the next edit', async () => {
  useVault([])
  const disk = new FakeSettings()
  const config = AbeleConfig.getInstance()
  config.init(disk as never)
  await config.loadSettings()
  config.ai.enabled = true
  config.ai.skillsFolder = 'Sample/Before'
  await config.saveSettings()
  const screen = mount(GeneralSettings, { global: { stubs: { Dropdown: true, Search: true } } })
  const folder = () => screen.get('input[placeholder="AI/Skills"]')
  try {
    const incoming = config.exportSettings()
    incoming.ai = { ...incoming.ai!, skillsFolder: 'Sample/After' }
    disk.stored = incoming
    await config.reloadSettings()
    await nextTick()
    expect(folder().element).toHaveProperty('value', 'Sample/After')
    await screen.findAllComponents(Checkbox)[0].trigger('click')
    expect(config.ai.skillsFolder).toBe('Sample/After')
  } finally {
    screen.unmount()
    config.destroy()
  }
})

it('leaves a skills folder being typed alone when an earlier save completes', async () => {
  useVault([])
  const disk = new FakeSettings()
  const config = AbeleConfig.getInstance()
  config.init(disk as never)
  await config.loadSettings()
  config.ai.enabled = true
  const screen = mount(GeneralSettings, { global: { stubs: { Dropdown: true, Search: true } } })
  const held = disk.delays.holdNext('save')
  try {
    const folder = screen.get('input[placeholder="AI/Skills"]')
    await folder.setValue('Sample/')
    await held.entered
    held.release()
    await flushPromises()
    expect(folder.element).toHaveProperty('value', 'Sample/')
    expect(config.ai.skillsFolder).toBe('Sample')
  } finally {
    held.release()
    screen.unmount()
    config.destroy()
  }
})
