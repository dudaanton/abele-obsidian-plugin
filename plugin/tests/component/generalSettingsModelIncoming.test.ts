/** A model editor stays with the model it was opened on when settings arrive from elsewhere. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import GeneralSettings from '@/components/settings/ai/GeneralSettings.vue'
import ProviderSettings from '@/components/settings/ai/ProviderSettings.vue'
import ModelEditModal from '@/components/settings/ModelEditModal.vue'
import ImageModelEditModal from '@/components/settings/ImageModelEditModal.vue'
import ConfirmModal from '@/components/obsidian/ConfirmModal.vue'
import Button from '@/components/obsidian/Button.vue'
import Card from '@/components/obsidian/Card.vue'
import Input from '@/components/obsidian/Input.vue'
import Icon from '@/components/obsidian/Icon.vue'
import { AbeleConfig } from '@/services/AbeleConfig'
import { useVault } from '../helpers/testEnv'
import { FakeSettings } from '../helpers/fakeSettings'

interface SampleModel {
  id: string
  entryId?: string
  name: string
  [field: string]: unknown
}
interface SampleProvider {
  id: string
  name: string
  models: SampleModel[]
  [field: string]: unknown
}

const chatModel = (id: string): SampleModel => ({
  id,
  entryId: `entry-${id}`,
  name: id,
  contextWindow: 1000,
  maxTokens: 100,
  supportsReasoning: false,
})
const imageModel = (id: string): SampleModel => ({
  id,
  name: id,
  size: '1024x1024',
  outputFormat: 'png',
  quality: 'medium',
})

const KINDS = [
  {
    kind: 'chat',
    list: 'providers' as const,
    editor: ModelEditModal,
    model: chatModel,
    provider: (id: string, models: SampleModel[]): SampleProvider => ({
      id,
      name: id,
      baseUrl: 'https://sample.invalid/v1',
      apiKeyId: '',
      models,
    }),
    add: 'Add model manually',
  },
  {
    kind: 'image',
    list: 'imageProviders' as const,
    editor: ImageModelEditModal,
    model: imageModel,
    provider: (id: string, models: SampleModel[]): SampleProvider => ({
      id,
      name: id,
      apiType: 'openai',
      endpoint: '',
      apiKeyId: '',
      models,
    }),
    add: 'Add model',
  },
]

describe.each(KINDS)('an open $kind model editor', ({ list, editor, model, provider, add }) => {
  const config = AbeleConfig.getInstance()
  let disk: FakeSettings
  let screen: VueWrapper

  const stored = () => config.ai[list] as unknown as SampleProvider[]
  const names = () => stored().map((p) => [p.id, p.models.map((m) => m.name)])
  const dialog = () => screen.findComponent(editor as typeof ModelEditModal)
  const field = (index: number) => dialog().findAllComponents(Input)[index].find('input')
  const nameField = () => field(1)
  const press = async (text: string) => {
    await dialog()
      .findAllComponents(Button)
      .find((button) => button.props('text') === text)!
      .trigger('click')
    await nextTick()
  }
  const row = (id: string) =>
    screen.findAllComponents(ProviderSettings).find((item) => item.props('name') === id)!
  const openProvider = async (id: string) => {
    await row(id)
      .findAllComponents(Icon)
      .find((icon) => icon.props('icon') === 'settings')!
      .trigger('click')
    await nextTick()
  }
  const openModel = async (providerId: string, index: number) => {
    await openProvider(providerId)
    await row(providerId).findAllComponents(Card)[index].trigger('click')
    await nextTick()
  }
  const arrive = async (next: SampleProvider[]) => {
    const incoming = config.exportSettings()
    incoming.ai = { ...incoming.ai!, [list]: next }
    disk.stored = incoming
    await config.reloadSettings()
    await nextTick()
  }
  const show = async (start: SampleProvider[]) => {
    config.ai = { ...config.ai, enabled: true, [list]: start }
    await config.saveSettings()
    screen = mount(GeneralSettings, {
      props: { page: 'models' },
      global: { stubs: { Dropdown: true, Search: true } },
    })
  }

  const a = () => provider('sample-a', [model('a-one'), model('a-two')])
  const b = () => provider('sample-b', [model('b-one'), model('b-two')])

  beforeEach(async () => {
    useVault([])
    disk = new FakeSettings()
    config.init(disk as never)
    await config.loadSettings()
  })
  afterEach(() => {
    screen.unmount()
    config.destroy()
  })

  it('keeps its draft and saves to its own model after providers and models move', async () => {
    await show([a(), b()])
    await openModel('sample-a', 0)
    await nameField().setValue('Draft name')
    await arrive([b(), provider('sample-a', [model('a-two'), model('a-one')])])
    expect(nameField().element).toHaveProperty('value', 'Draft name')
    await press('Save')
    expect(names()).toEqual([
      ['sample-b', ['b-one', 'b-two']],
      ['sample-a', ['a-two', 'Draft name']],
    ])
    expect(stored()[1].models[1].entryId).toBe(model('a-one').entryId)
    expect(dialog().exists()).toBe(false)
  })

  it('deletes its own model after providers and models move', async () => {
    await show([a(), b()])
    await openModel('sample-a', 0)
    await arrive([b(), provider('sample-a', [model('a-two'), model('a-one')])])
    await press('Delete')
    await dialog().findComponent(ConfirmModal).vm.$emit('confirm')
    expect(names()).toEqual([
      ['sample-b', ['b-one', 'b-two']],
      ['sample-a', ['a-two']],
    ])
  })

  it.each(['provider', 'model'] as const)('closes when its %s is gone', async (gone) => {
    await show([a(), b()])
    await openModel('sample-a', 0)
    const next = gone === 'provider' ? [b()] : [provider('sample-a', [model('a-two')]), b()]
    await arrive(next)
    expect(dialog().exists()).toBe(false)
    expect(stored()).toEqual(next)
  })

  it('adds a new model beside one that arrived meanwhile', async () => {
    await show([a(), b()])
    await openProvider('sample-a')
    await row('sample-a')
      .findAllComponents(Icon)
      .find((icon) => icon.props('tooltip') === add)!
      .trigger('click')
    await nextTick()
    await field(0).setValue('new-model')
    await nameField().setValue('New name')
    await arrive([b(), provider('sample-a', [...a().models, model('a-three')])])
    await press('Save')
    expect(names()).toEqual([
      ['sample-b', ['b-one', 'b-two']],
      ['sample-a', ['a-one', 'a-two', 'a-three', 'New name']],
    ])
  })

  it('stays open with its draft when an earlier save of this screen completes', async () => {
    await show([a(), b()])
    const held = disk.delays.holdNext('save')
    try {
      await openProvider('sample-a')
      screen.findAllComponents(ProviderSettings)[0].vm.$emit('update:client-name', 'Sample client')
      await held.entered
      await row('sample-a').findAllComponents(Card)[1].trigger('click')
      await nameField().setValue('Draft name')
      held.release()
      await flushPromises()
      expect(nameField().element).toHaveProperty('value', 'Draft name')
      await press('Save')
      expect(names()[0]).toEqual(['sample-a', ['a-one', 'Draft name']])
    } finally {
      held.release()
    }
  })
})

it('keeps an image provider window open while its id is typed', async () => {
  useVault([])
  const config = AbeleConfig.getInstance()
  config.init(new FakeSettings() as never)
  await config.loadSettings()
  config.ai.enabled = true
  config.ai.imageProviders = ['sample-a', 'sample-b'].map((id) => ({
    id,
    name: id,
    apiType: 'openai',
    endpoint: '',
    apiKeyId: '',
    models: [],
  }))
  const screen = mount(GeneralSettings, {
    props: { page: 'models' },
    global: { stubs: { Dropdown: true, Search: true } },
  })
  try {
    const row = screen.findAllComponents(ProviderSettings)[0]
    await row.findAllComponents(Icon)[0].trigger('click')
    await nextTick()
    const input = row.findAllComponents(Input)[0].find('input')
    // Passing through the other provider's id must not close the window or move it there.
    for (const id of ['sample-', 'sample-b', 'sample-bc']) {
      await input.setValue(id)
      await flushPromises()
      expect(input.element.isConnected).toBe(true)
      expect(config.ai.imageProviders.map((p) => p.id)).toEqual([id, 'sample-b'])
    }
  } finally {
    screen.unmount()
    config.destroy()
  }
})
