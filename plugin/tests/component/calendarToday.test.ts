/** The Today button brings the month back, whatever day is selected. */
import { afterEach, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { ref } from 'vue'
import dayjs from 'dayjs'
import Calendar from '@/components/Calendar.vue'
import { installFakeIntersectionObserver } from '../helpers/fakeIntersectionObserver'
import { configureAbele, useVault } from '../helpers/testEnv'

const today = dayjs('2030-11-15')
vi.mock('@/composables/useDate', () => ({ useDate: () => ({ now: ref(dayjs('2030-11-15')) }) }))

let view: VueWrapper
afterEach(() => view.unmount())

it.each([['month'], ['year']] as const)('from another %s, with today selected', async (shown) => {
  installFakeIntersectionObserver()
  useVault([])
  configureAbele()
  view = mount(Calendar, { props: { selectedDate: today, view: shown } })
  const title = () => view.get('.abele-calendar__header').text()
  const before = title()
  const next = shown === 'year' ? 'Next year' : 'Next month'
  for (let i = 0; i < 3; i++) await view.get(`[aria-label="${next}"]`).trigger('click')
  expect(title()).not.toBe(before)
  await view.get('.abele-calendar__header-today').trigger('click')
  expect(title()).toBe(before)
  expect(view.emitted('date-selected')).toHaveLength(1)
})
