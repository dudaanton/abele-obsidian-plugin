/** The journals screen: what is typed into the day field reaches the settings as a day. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import JournalsSettings from '@/components/settings/JournalsSettings.vue'
import Input from '@/components/obsidian/Input.vue'
import Setting from '@/components/obsidian/Setting.vue'
import { Journal } from '@/entities/Journal'
import { AbeleConfig } from '@/services/AbeleConfig'
import { configureAbele, useVault } from '../helpers/testEnv'

let config: AbeleConfig
let view: VueWrapper

beforeEach(() => {
  useVault([])
  config = configureAbele()
  vi.spyOn(config, 'saveSettings').mockResolvedValue(undefined)
  config.journals = [
    new Journal({
      id: 'sample',
      name: 'Sample',
      type: 'sample',
      isDefault: false,
      recurrence: 'monthly',
      dayOfPeriod: 'first',
    }),
  ]
  view = mount(JournalsSettings)
})
afterEach(() => {
  view.unmount()
  config.journals = []
  vi.restoreAllMocks()
})

const typeDay = async (value: string) => {
  const row = view
    .findAllComponents(Setting)
    .find((s) => String(s.props('name')).startsWith('Day of'))!
  row.findComponent(Input).vm.$emit('update:model-value', value)
  await flushPromises()
}

it('saves a numbered day as a number', async () => {
  await typeDay('15')
  expect(config.journals[0].dayOfPeriod).toBe(15)
})

it('still takes the words, and keeps the last good day while something else is typed', async () => {
  await typeDay('last')
  expect(config.journals[0].dayOfPeriod).toBe('last')
  for (const unfinished of ['', 'las', '0', '400', '1.5']) {
    await typeDay(unfinished)
    expect(config.journals[0].dayOfPeriod).toBe('last')
  }
})
