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

const dayField = () =>
  view
    .findAllComponents(Setting)
    .find((s) => String(s.props('name')).startsWith('Day of'))!
    .findComponent(Input)
    .find('input')

/** Typed as a person does it, a key at a time; the field is still the one being typed into. */
const typeDay = async (value: string) => {
  for (let i = 0; i <= value.length; i++) {
    // Not `setValue`, which also fires the `change` of a field that is left.
    dayField().element.value = value.slice(0, i)
    await dayField().trigger('input')
  }
  await flushPromises()
}
const leaveField = async () => {
  await dayField().trigger('change')
  await flushPromises()
}

it('saves a numbered day as a number once it is typed', async () => {
  await typeDay('15')
  expect(config.journals[0].dayOfPeriod).toBe('first')
  await leaveField()
  expect(config.journals[0].dayOfPeriod).toBe(15)
})

it('still takes the words, and keeps the last good day when something else is typed', async () => {
  await typeDay('last')
  await leaveField()
  expect(config.journals[0].dayOfPeriod).toBe('last')
  for (const wrong of ['', 'las', '0', '400', '1.5']) {
    await typeDay(wrong)
    expect(config.journals[0].dayOfPeriod).toBe('last')
    await leaveField()
    expect(config.journals[0].dayOfPeriod).toBe('last')
    // The field shows the day that is saved, not the one that was refused.
    expect(dayField().element.value).toBe('last')
  }
})

it('saves a day still being typed when the settings close, and not a wrong one', async () => {
  await typeDay('15')
  view.unmount()
  expect(config.journals[0].dayOfPeriod).toBe(15)
  expect(config.saveSettings).toHaveBeenCalled()
  view = mount(JournalsSettings)
  await typeDay('400')
  view.unmount()
  expect(config.journals[0].dayOfPeriod).toBe(15)
})
