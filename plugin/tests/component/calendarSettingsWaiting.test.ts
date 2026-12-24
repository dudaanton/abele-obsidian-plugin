/** A calendar's typed fields while they wait to be saved, on a debounce that really waits. */
import { afterEach, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import CalendarsSettings from '@/components/settings/CalendarsSettings.vue'
import Input from '@/components/obsidian/Input.vue'
import { AbeleConfig } from '@/services/AbeleConfig'
import { newFeed } from '@/calendars/settings'
import { configureAbele, useVault } from '../helpers/testEnv'
import { useFakeClock } from '../helpers/fakeClock'

vi.mock('obsidian', async (original) => ({
  ...(await original<typeof import('obsidian')>()),
  debounce: (run: () => void, wait: number) => {
    let timer = 0
    return () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(run, wait)
    }
  },
}))

const advance = useFakeClock()
let view: VueWrapper | null = null
afterEach(() => {
  view?.unmount()
  view = null
  vi.restoreAllMocks()
})

it('keeps what is typed when settings arrive before it is saved', async () => {
  useVault([])
  const config = configureAbele()
  config.calendars = {
    refreshMinutes: 30,
    feeds: [{ ...newFeed([]), id: 'one', source: 'caldav' }],
  }
  vi.spyOn(config, 'saveSettings').mockImplementation(async () => {
    AbeleConfig.getInstance().version.value++
  })
  const screen = (view = mount(CalendarsSettings))
  await screen.get('button[aria-label="Change this calendar"]').trigger('click')
  const type = async (placeholder: string, value: string) => {
    const input = screen
      .findAllComponents(Input)
      .find((i) => i.props('placeholder') === placeholder)!
    await input.get('input').setValue(value)
  }
  await type('https://caldav.icloud.com', 'https://dav.test')
  await screen.findAllComponents(Input)[0].get('input').setValue('45')

  // Another device renamed the calendar meanwhile.
  config.calendars = {
    refreshMinutes: 30,
    feeds: [{ ...config.calendars.feeds[0], name: 'Renamed' }],
  }
  config.version.value++
  await flushPromises()
  await type('name@example.com', 'sample-user')
  await advance(600)

  expect(config.calendars.refreshMinutes).toBe(45)
  expect(config.calendars.feeds[0]).toMatchObject({
    name: 'Renamed',
    server: 'https://dav.test',
    username: 'sample-user',
  })
})
