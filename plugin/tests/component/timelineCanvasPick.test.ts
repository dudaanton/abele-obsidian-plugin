/** The history timeline keeps its place while the picked note is only updated. */
import { afterEach, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import TimelineCanvas from '@/components/timelineBase/TimelineCanvas.vue'
import type { TimelineItem } from '@/bases/timelineLayout'
import { useVault } from '../helpers/testEnv'

const scroll = vi.hoisted(() => ({ y: null as null | (() => number), to: (_: number) => {} }))
vi.mock('@/components/timelineBase/timelineGestures', () => ({
  createGestures: (host: { scrollY: () => number }) => {
    scroll.y = host.scrollY
    return { dispose() {} }
  },
}))
vi.mock('@/components/timelineBase/timelineScene', async (original) => ({
  ...(await original<object>()),
  buildScene: () => ({ boxes: [], rows: [], eraRows: 0, contentH: 5000 }),
}))
vi.mock('@/components/timelineBase/timelineDraw', () => ({ paint: () => [] }))

let view: VueWrapper
afterEach(() => view.unmount())

const item = (id: string) => ({ id, title: id }) as unknown as TimelineItem

it('starts at the top for another pick, not for the same one read again', async () => {
  useVault([])
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({} as never)
  view = mount(TimelineCanvas, {
    props: {
      items: [],
      lanes: [],
      view: { t0: 0, ppy: 1 },
      limits: [0, 1],
      extent: [0, 1],
      selected: item('one'),
      lang: 'en',
      narrow: false,
      today: 2030,
      canCreate: false,
    },
  })
  await view.vm.$nextTick()
  ;(view.vm as unknown as { scrollTo: (y: number) => void }).scrollTo(300)
  expect(scroll.y!()).toBe(300)
  await view.setProps({ selected: item('one') })
  expect(scroll.y!()).toBe(300)
  await view.setProps({ selected: item('two') })
  expect(scroll.y!()).toBe(0)
})
