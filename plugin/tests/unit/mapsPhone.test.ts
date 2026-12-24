import { afterEach, expect, it, vi } from 'vitest'
import { flushPromises, shallowMount } from '@vue/test-utils'
import { Platform, StringValue, type BasesEntry } from 'obsidian'
import MapBaseView from '@/components/mapBase/MapBaseView.vue'
import MapControls from '@/components/map/MapControls.vue'
import { ControlItem } from '@/components/obsidian/ControlItem'
import Modal from '@/components/obsidian/Modal.vue'
import { mapRows } from '@/bases/mapRows'
const fake = vi.hoisted(() => ({
  handlers: new Map<string, (...args: any[]) => any>(),
  fitBounds: vi.fn(),
  easeTo: vi.fn(),
  leaves: [] as any[],
  style: undefined as undefined | ((style: unknown) => Promise<unknown>),
}))
vi.mock('obsidian', async (original) => ({
  ...(await original<object>()),
  StringValue: class {
    constructor(private value: string) {}
    toString() {
      return this.value
    }
    isTruthy() {
      return !!this.value
    }
  },
  NullValue: class {},
  ListValue: class {},
}))
vi.mock('@/components/GalleryViewer.vue', () => ({ default: {} }))
vi.mock('@/components/obsidian/Markdown.vue', () => ({ default: {} }))
vi.mock('@/maps/layers', () => ({
  PLACE_LAYER: 'places',
  CLUSTER_LAYER: 'clusters',
  PlaceLayers: class {
    update = vi.fn().mockResolvedValue(undefined)
    dispose() {}
    source() {
      return { getClusterLeaves: async () => fake.leaves, getClusterExpansionZoom: async () => 14 }
    }
  },
}))
vi.mock('@/maps/backgroundStyle', async (original) => {
  const real = await original<typeof import('@/maps/backgroundStyle')>()
  return {
    ...real,
    loadBackgroundStyle: (...args: Parameters<typeof real.loadBackgroundStyle>) =>
      fake.style?.(args[0]) ?? real.loadBackgroundStyle(...args),
  }
})
vi.mock('@/helpers/loadMaplibre', async () => {
  const { LngLatBounds, LngLat } = await import('maplibre-gl')
  return {
    loadMaplibre: async () => ({
      LngLatBounds,
      LngLat,
      ScaleControl: class {},
      Marker: class {
        setLngLat() {
          return this
        }
        addTo() {
          return this
        }
        remove() {}
      },
      Map: class {
        constructor(private options: any) {}
        on(event: string, layer: any, callback?: any) {
          fake.handlers.set(callback ? `${event}:${layer}` : event, callback ?? layer)
        }
        resize() {}
        getStyle() {
          return { version: 8, sources: {}, layers: [] }
        }
        getSource() {
          return {}
        }
        setStyle() {}
        addControl() {}
        getContainer() {
          return this.options.container
        }
        getCanvasContainer() {
          return this.options.container
        }
        getCenter() {
          return { lng: 20, lat: 12 }
        }
        getZoom() {
          return 3
        }
        fitBounds = fake.fitBounds
        easeTo = fake.easeTo
        remove() {}
      },
    }),
  }
})
const places = [
  { id: 'one', path: 'One.md', title: 'One', lat: 12, lon: 20, properties: [] },
  { id: 'two', path: 'Two.md', title: 'Two', lat: 12.01, lon: 20.02, properties: [] },
  { id: 'three', path: 'Three.md', title: 'Three', lat: 12.03, lon: 20.01, properties: [] },
]
let wrapper: ReturnType<typeof shallowMount> | undefined
const originalPhone = Platform.isPhone
const originalFullscreen = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  'requestFullscreen'
)
afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  ;(Platform as { isPhone: boolean }).isPhone = originalPhone
  fake.handlers.clear()
  fake.style = undefined
  vi.clearAllMocks()
  if (originalFullscreen)
    Object.defineProperty(HTMLElement.prototype, 'requestFullscreen', originalFullscreen)
  else Reflect.deleteProperty(HTMLElement.prototype, 'requestFullscreen')
})
async function view() {
  wrapper = shallowMount(MapBaseView, {
    props: { places, styleUrl: {}, background: '', backgrounds: [] },
    global: { stubs: { MapControls: false } },
  })
  await flushPromises()
  fake.fitBounds.mockClear()
  return wrapper
}
function control(w: ReturnType<typeof shallowMount>, label: string) {
  const item = w
    .getComponent(MapControls)
    .findAllComponents(ControlItem)
    .find((item) => item.props('tooltip') === label)
  if (!item) throw Error(`Missing control: ${label}`)
  return item
}
it('frames cluster leaves even when a touch lands away from the cluster centre', async () => {
  await view()
  fake.leaves = places.map((p) => ({ properties: { id: p.id } }))
  fake.handlers.get('click:clusters')!({
    features: [{ properties: { cluster_id: 1, point_count: 3 } }],
    lngLat: { lng: 20.3, lat: 12.3 },
    originalEvent: { clientX: 100, clientY: 100 },
  })
  await flushPromises()
  expect(fake.fitBounds).toHaveBeenCalledOnce()
  expect(fake.fitBounds.mock.calls[0][0].toArray()).toEqual([
    [20, 12],
    [20.02, 12.03],
  ])
  expect(fake.easeTo).not.toHaveBeenCalled()
})
it('the fit-all control frames all places independently of fullscreen', async () => {
  const w = await view()
  control(w, 'Fit all places').vm.$emit('click')
  expect(fake.fitBounds).toHaveBeenCalledOnce()
  expect(fake.fitBounds.mock.calls[0][0].toArray()).toEqual([
    [20, 12],
    [20.02, 12.03],
  ])
})
it('requests desktop fullscreen from its own control while keeping a separate fit-all action', async () => {
  const requestFullscreen = vi.fn().mockResolvedValue(undefined)
  Object.defineProperty(HTMLElement.prototype, 'requestFullscreen', {
    configurable: true,
    value: requestFullscreen,
  })
  const w = await view()
  control(w, 'Full screen').vm.$emit('click')
  expect(requestFullscreen).toHaveBeenCalledOnce()
  expect(requestFullscreen.mock.contexts[0]).toBe(w.element)
  expect(fake.fitBounds).not.toHaveBeenCalled()
  const fit = control(w, 'Fit all places')
  expect(fit.props('icon')).not.toBe(control(w, 'Full screen').props('icon'))
  fit.vm.$emit('click')
  expect(fake.fitBounds).toHaveBeenCalledOnce()
})
it('hides fullscreen when its API is missing and keeps fit-all available', async () => {
  Object.defineProperty(HTMLElement.prototype, 'requestFullscreen', {
    configurable: true,
    value: undefined,
  })
  const w = await view()
  expect(
    w
      .getComponent(MapControls)
      .findAllComponents(ControlItem)
      .some((item) => item.props('tooltip') === 'Full screen')
  ).toBe(false)
  control(w, 'Fit all places').vm.$emit('click')
  expect(fake.fitBounds).toHaveBeenCalledOnce()
})
it('a phone place card uses the content-sized native sheet', async () => {
  ;(Platform as { isPhone: boolean }).isPhone = true
  const w = await view()
  ;(w.vm as unknown as { openCard: (p: (typeof places)[0]) => void }).openCard(places[0])
  await flushPromises()
  expect(w.findComponent(Modal).props('phoneSheet')).toBe(true)
  expect(w.findComponent(Modal).props('contentSized')).toBe(true)
  expect(w.findComponent(Modal).props('size')).toBeUndefined()
})
it('does not turn a filename or repeated title into the card and list subtitle', () => {
  const row = {
    file: { path: 'Sample.md', basename: 'Sample' },
    getValue: (id: string) =>
      new StringValue(
        id === 'note.coordinates' ? '12, 20' : id === 'note.kind' ? 'Museum' : 'Sample'
      ),
  } as unknown as BasesEntry
  const result = mapRows(
    [row],
    { coordinates: 'note.coordinates', icon: null, color: null },
    ['file.name', 'note.title', 'note.kind'],
    String
  )
  expect(result.places[0].properties).toEqual([{ name: 'note.kind', value: 'Museum' }])
})

it('says the map has recovered once no failed tile is left in view, not merely at rest', async () => {
  const w = await view()
  const rest = () => fake.handlers.get('idle')!()
  // A tile that failed counts as loaded for the library, which comes to rest all the same.
  const tile = { state: 'errored', uses: 1 }
  fake.handlers.get('error')!({ error: new Error('offline'), tile })
  expect(w.emitted('failure')).toEqual([['offline']])
  await w.setProps({ problem: 'offline' })
  rest()
  expect(w.emitted('recovered')).toBeUndefined()
  // Read again, or moved out of view.
  tile.state = 'loaded'
  rest()
  expect(w.emitted('recovered')).toHaveLength(1)

  const gone = { state: 'errored', uses: 1 }
  fake.handlers.get('error')!({ error: new Error('offline'), tile: gone })
  gone.uses = 0
  rest()
  expect(w.emitted('recovered')).toHaveLength(2)
})

it('leaves a background that could not be read at all to Retry', async () => {
  const w = await view()
  fake.handlers.get('error')!({ error: new Error('no style') })
  await w.setProps({ problem: 'offline' })
  fake.handlers.get('idle')!()
  expect(w.emitted('recovered')).toBeUndefined()
})

it('says nothing of a background that failed after another took its place', async () => {
  const w = await view()
  const style = { version: 8, sources: {}, layers: [] }
  let fail!: (error: Error) => void
  fake.style = () => new Promise((_, reject) => (fail = reject))
  await w.setProps({ styleUrl: 'https://example.com/first.json' })
  fake.style = async () => style
  await w.setProps({ styleUrl: 'https://example.com/second.json' })
  await flushPromises()
  fail(new Error('offline'))
  await flushPromises()
  expect(w.emitted('failure')).toBeUndefined()
  // The one in use still says so.
  fake.style = () => Promise.reject(new Error('offline'))
  await w.setProps({ styleUrl: 'https://example.com/third.json' })
  await flushPromises()
  expect(w.emitted('failure')).toEqual([['offline']])
})
