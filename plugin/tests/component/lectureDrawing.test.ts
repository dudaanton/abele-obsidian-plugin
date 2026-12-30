import { afterEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { h } from 'vue'
import LectureDrawingBlock from '@/components/LectureDrawingBlock.vue'
import { markPrintRoot } from '@/markdown/printMode'
import { printReady } from '@/markdown/printReady'
import type { DrawingSpec } from '@/scene3d/drawing'

const math = vi.hoisted(() => ({ render: vi.fn() }))
vi.mock('obsidian', async (importOriginal) => ({
  ...(await importOriginal<typeof import('obsidian')>()),
  loadMathJax: async () => {},
  finishRenderMath: async () => {},
  renderMath: (source: string) => {
    math.render(source)
    const result = document.createElement('span')
    result.textContent = source
    result.dataset.math = ''
    return result
  },
}))

const spec: DrawingSpec = {
  look: 'drawing',
  objects: [{ type: 'arrow', from: [0, 0, 0], to: [1, 0, 1], label: '$E_x$' }],
  notes: ['$E = 1$'],
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

it('leaves rotation inactive until explicitly enabled and resets on Escape', async () => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    }
  )
  const view = mount(LectureDrawingBlock, {
    props: { spec },
    global: {
      stubs: {
        Icon: true,
        Button: {
          props: ['text'],
          render() {
            return h('button', this.text)
          },
        },
      },
    },
  })
  await flushPromises()
  const plot = view.get<HTMLElement>('.abele-lecture-plot')
  const path = view.get('svg > path')
  const initial = path.attributes('d')
  plot.element.setPointerCapture = vi.fn()
  plot.element.hasPointerCapture = vi.fn(() => false)
  const drag = () => {
    for (const [type, x] of [
      ['pointerdown', 0],
      ['pointermove', 40],
    ] as const) {
      const event = new MouseEvent(type, { bubbles: true, clientX: x, button: 0 })
      Object.assign(event, { pointerId: 1, isPrimary: true })
      plot.element.dispatchEvent(event)
    }
  }
  drag()
  expect(path.attributes('d')).toBe(initial)
  expect(plot.element.setPointerCapture).not.toHaveBeenCalled()
  await view.get('button').trigger('click')
  drag()
  await flushPromises()
  expect(path.attributes('d')).not.toBe(initial)
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
  await flushPromises()
  expect(path.attributes('d')).toBe(initial)
  expect(view.find('canvas').exists()).toBe(false)
  expect(math.render.mock.calls.flat().sort()).toEqual(['E = 1', 'E_x'])
  view.unmount()
})

it('waits for formula rendering in the printable vector drawing', async () => {
  const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(720)
  const host = document.createElement('div')
  markPrintRoot(host)
  const view = mount(LectureDrawingBlock, { attachTo: host, props: { spec } })
  await printReady(host)
  expect(view.findAll('[data-math]')).toHaveLength(2)
  expect(view.find('svg > path').exists()).toBe(true)
  expect(view.findAll('svg > path')).toHaveLength(2)
  expect(view.get('svg').attributes('width')).toBe('720')
  expect(Number(view.get('svg').attributes('height'))).toBeLessThanOrEqual(365)
  expect(view.get('.abele-lecture-plot').attributes('style') ?? '').not.toContain('cqw')
  expect(view.classes()).toContain('is-narrow')
  expect(view.get<HTMLElement>('.abele-lecture-label').element.style.left).toMatch(/%$/)
  expect(view.find('button').exists()).toBe(false)
  view.unmount()
  width.mockRestore()
})

it('fits a shallow drawing closely in a narrow pane', async () => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    }
  )
  const view = mount(LectureDrawingBlock, {
    props: {
      spec: {
        look: 'drawing',
        objects: [
          {
            type: 'wire',
            points: [
              [0, 0, 0],
              [8, 0, 0],
            ],
            label: 'a',
          },
        ],
      },
    },
  })
  await flushPromises()
  const [, , width, height] = view.get('svg').attributes('viewBox').split(' ').map(Number)
  expect(height).toBeLessThan(width / 2)
  view.unmount()
})
