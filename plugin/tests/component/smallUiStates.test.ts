import GalleryVaultPicker from '@/components/GalleryVaultPicker.vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import dayjs from 'dayjs'
import TimeSidebar from '@/components/TimeTrackingSidebar.vue'
import GalleryView from '@/components/Gallery.vue'
import EmptyState from '@/components/obsidian/EmptyState.vue'
import Chart from '@/components/obsidian/Chart.vue'
import { Gallery } from '@/entities/Gallery'
import { GlobalStore } from '@/stores/GlobalStore'
import { useVault } from '../helpers/testEnv'

vi.mock('@/composables/useMenu', () => ({ useMenu: () => ({ open: vi.fn(), unload: vi.fn() }) }))
let view: VueWrapper | undefined
afterEach(() => {
  view?.unmount()
  view = undefined
})

describe('small UI states', () => {
  it('says once that an empty time period has nothing tracked, rather than a blank cleared chart', () => {
    useVault([])
    GlobalStore.getInstance().timeEntryList.value = null
    view = mount(TimeSidebar, { global: { stubs: { Chart: true } } })
    expect(view.findComponent(Chart).exists()).toBe(false)
    expect(view.findAllComponents(EmptyState).map((one) => one.props('text'))).toEqual([
      `Nothing tracked in ${dayjs().format('MMMM YYYY')}`,
    ])
  })
  it.each([false, true])(
    'offers both named gallery import actions only when editable (readonly=%s)',
    (readonly) => {
      useVault([])
      const gallery = new Gallery({
        file: null,
        sourcePath: 'Samples/Note.md',
        images: [],
        layout: 'grid',
        height: 300,
        bg: true,
        readonly,
      })
      view = mount(GalleryView, { props: { gallery } })
      expect(view.findComponent(EmptyState).props('title')).toBe('No pictures yet')
      const labels = view.findAll('button').map((button) => button.text())
      for (const action of ['Add files', 'From the vault']) {
        expect(labels.includes(action)).toBe(!readonly)
      }
    }
  )
  it.each([
    ['', 'No pictures or videos in this vault yet.'],
    ['missing', 'No picture or video has that in its name.'],
  ])('describes the empty vault picker for search %j', async (query, expected) => {
    const app = useVault([])
    view = mount(GalleryVaultPicker, {
      props: { app, existing: new Set<string>() },
      global: { stubs: { Modal: { template: '<div><slot /><slot name="footer" /></div>' } } },
    })
    await view.get('input').setValue(query)
    expect(view.get('.abele-empty-state__description').text()).toBe(expected)
  })
})
