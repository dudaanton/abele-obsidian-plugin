/**
 * The mermaid viewer: a diagram fitted to the note, which zooms and moves inside its frame.
 *
 * happy-dom lays nothing out, so the frame's width is given here the way the browser would
 * report it, and what is asserted is the transform the viewer puts on the drawing — the one
 * thing that decides what the person sees.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { Notice, Platform } from 'obsidian'
import MermaidDiagram from '@/components/mermaid/MermaidDiagram.vue'
import { clearDiagramCache } from '@/mermaid/renderMermaid'
import { GlobalStore } from '@/stores/GlobalStore'
import { useVault } from '../helpers/testEnv'
import {
  installFakeIntersectionObserver,
  resetFakeIntersectionObservers,
  scrollIntoView,
} from '../helpers/fakeIntersectionObserver'

// Viewer geometry is tested independently from pele's real layouts (covered by peleRender).
const peleStub = vi.hoisted(() => ({
  calls: [] as string[],
  render: async (id: string, source: string) => {
    const size = /size (\d+)x(\d+)/.exec(source)
    const width = Number(size?.[1] ?? 200)
    const height = Number(size?.[2] ?? 100)
    return { svg: `<svg id="${id}" viewBox="0 0 ${width} ${height}"></svg>` }
  },
}))
vi.mock('pele/lazy', () => ({
  renderAsync: async (source: string, options: { idPrefix: string }) => {
    peleStub.calls.push(source)
    const { svg } = await peleStub.render(options.idPrefix, source)
    const size = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg)
    return {
      svg,
      width: Number(size?.[1]),
      height: Number(size?.[2]),
      type: 'flowchart',
      links: [],
    }
  },
}))
vi.mock('@/mermaid/diagramExport', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/mermaid/diagramExport')>()),
  exportSvgPicture: async () => new Blob([], { type: 'image/png' }),
}))
const defaultRender = peleStub.render
/** The width the note gives the diagram. */
let noteWidth = 400
const openLinkText = vi.fn()

class FakeResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeEach(() => {
  const app = useVault([]) as unknown as Record<string, unknown>
  app.workspace = { openLinkText }
  openLinkText.mockReset()
  clearDiagramCache()
  peleStub.calls.length = 0
  peleStub.render = defaultRender
  installFakeIntersectionObserver()
  resetFakeIntersectionObservers()
  vi.stubGlobal('ResizeObserver', FakeResizeObserver)
  noteWidth = 400
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get(this: HTMLElement) {
      return this.classList.contains('abele-mermaid') ? noteWidth : 0
    },
  })
  document.body.className = ''
  document.body.replaceChildren()
  Notice.shown.length = 0
})

afterEach(() => {
  vi.unstubAllGlobals()
  delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth
})

/** A flowchart of the given natural size, as the stub renderer reads it. */
const chart = (width: number, height: number) => `graph TD\n%% size ${width}x${height}`

const open = async (source: string, props: Record<string, unknown> = {}) => {
  const wrapper = mount(MermaidDiagram, {
    attachTo: document.body,
    props: { source, sourcePath: 'Notes/Flow.md', ...props },
  })
  scrollIntoView(wrapper.element)
  await flushPromises()
  return wrapper
}

const transform = (wrapper: VueWrapper) =>
  (wrapper.find('.abele-mermaid__canvas').element as HTMLElement).style.transform

const scaleOf = (wrapper: VueWrapper) => Number(/scale\(([\d.]+)\)/.exec(transform(wrapper))?.[1])

describe('drawing', () => {
  it('waits until the diagram comes near the screen', async () => {
    const wrapper = mount(MermaidDiagram, {
      attachTo: document.body,
      props: { source: chart(300, 100), sourcePath: 'a.md' },
    })
    await flushPromises()
    expect(peleStub.calls).toHaveLength(0)
    expect(wrapper.find('svg').exists()).toBe(false)

    scrollIntoView(wrapper.element)
    await flushPromises()
    expect(peleStub.calls).toHaveLength(1)
    expect(wrapper.find('svg').exists()).toBe(true)
  })

  it('shows what Mermaid said was wrong instead of a diagram', async () => {
    peleStub.render = async () => {
      throw Object.assign(new Error('x'), { message: 'Parse error on line 2: unexpected A' })
    }
    const wrapper = await open('graph TD\nA-->')
    expect(wrapper.find('.abele-mermaid__error-text').text()).toBe(
      'Parse error on line 2: unexpected A'
    )
    expect(wrapper.find('.abele-mermaid__frame').exists()).toBe(false)
  })

  it('keeps the themed drawing when the theme switches', async () => {
    const wrapper = await open(chart(300, 100))
    expect(wrapper.find('svg').exists()).toBe(true)

    document.body.classList.add('theme-dark')
    GlobalStore.getInstance().themeVersion.value++
    await flushPromises()

    expect(peleStub.calls.at(-1)).toBe(chart(300, 100))
    expect(wrapper.findAll('svg')).toHaveLength(1)
  })
})

describe('fitting the note', () => {
  it('narrows a wide diagram to the note and takes the height that leaves it', async () => {
    const wrapper = await open(chart(800, 400))
    expect(scaleOf(wrapper)).toBe(0.5)
    expect((wrapper.find('.abele-mermaid__frame').element as HTMLElement).style.height).toBe(
      '200px'
    )
  })

  it('shows a small diagram at its own size, in the middle', async () => {
    const wrapper = await open(chart(200, 200))
    expect(transform(wrapper)).toBe('translate(100px, 0px) scale(1)')
  })

  it('caps a tall diagram and shrinks it to fit under the cap', async () => {
    const wrapper = await open(chart(400, 4000))
    const height = parseInt(
      (wrapper.find('.abele-mermaid__frame').element as HTMLElement).style.height
    )
    expect(height).toBeLessThanOrEqual(640)
    expect(scaleOf(wrapper)).toBeCloseTo(height / 4000)
  })
})

/**
 * On a phone the controls are always on screen — there is no hover to call them up — and laid
 * over the diagram they covered its right edge for good. There they stand under the frame.
 */
describe('the controls on a phone', () => {
  afterEach(() => {
    Platform.isMobile = false
  })

  it('stand in a bar under the diagram, not over it', async () => {
    Platform.isMobile = true
    const wrapper = await open(chart(800, 300))

    expect(wrapper.classes()).toContain('abele-mermaid_bar')
    expect(wrapper.find('.abele-mermaid__frame .abele-mermaid__controls').exists()).toBe(false)
    const frame = wrapper.find('.abele-mermaid__frame').element
    expect(frame.nextElementSibling?.classList.contains('abele-mermaid__bar')).toBe(true)
    await wrapper.find('.abele-mermaid__zoom-in').trigger('click')
    expect(scaleOf(wrapper)).toBeCloseTo(0.625)
  })

  it('lie over the diagram on a computer, where they show on hover', async () => {
    const wrapper = await open(chart(800, 300))
    expect(wrapper.classes()).not.toContain('abele-mermaid_bar')
  })
})

describe('the controls', () => {
  it('zooms in and out, and fits the diagram again', async () => {
    const wrapper = await open(chart(800, 300))
    await wrapper.find('.abele-mermaid__zoom-in').trigger('click')
    expect(scaleOf(wrapper)).toBeCloseTo(0.625)
    await wrapper.find('.abele-mermaid__zoom-out').trigger('click')
    await wrapper.find('.abele-mermaid__zoom-out').trigger('click')
    expect(scaleOf(wrapper)).toBeCloseTo(0.4)
    await wrapper.find('.abele-mermaid__reset').trigger('click')
    expect(scaleOf(wrapper)).toBe(0.5)
  })

  it('pans with the arrow buttons and the arrow keys', async () => {
    const wrapper = await open(chart(200, 200))
    await wrapper.find('[aria-label="Pan up"]').trigger('click')
    expect(transform(wrapper)).toBe('translate(100px, 80px) scale(1)')
    await wrapper.find('.abele-mermaid__frame').trigger('keydown', { key: 'ArrowLeft' })
    expect(transform(wrapper)).toBe('translate(180px, 80px) scale(1)')
  })

  it('zooms with the wheel only while Mod is held, and leaves the page scroll alone', async () => {
    const wrapper = await open(chart(800, 300))
    const frame = wrapper.find('.abele-mermaid__frame').element

    const plain = new WheelEvent('wheel', { deltaY: -100, cancelable: true })
    frame.dispatchEvent(plain)
    expect(plain.defaultPrevented).toBe(false)
    expect(scaleOf(wrapper)).toBe(0.5)

    const withMod = new WheelEvent('wheel', { deltaY: -100, ctrlKey: true, cancelable: true })
    // happy-dom's WheelEvent drops the modifier keys it is given.
    Object.defineProperty(withMod, 'ctrlKey', { value: true })
    frame.dispatchEvent(withMod)
    expect(withMod.defaultPrevented).toBe(true)
    expect(scaleOf(wrapper)).toBeGreaterThan(0.5)
  })

  it('moves the diagram by dragging it', async () => {
    const wrapper = await open(chart(200, 200))
    const frame = wrapper.find('.abele-mermaid__frame')
    await frame.trigger('pointerdown', {
      pointerId: 1,
      pointerType: 'mouse',
      button: 0,
      clientX: 10,
      clientY: 10,
    })
    await frame.trigger('pointermove', { pointerId: 1, clientX: 40, clientY: 30 })
    await frame.trigger('pointerup', { pointerId: 1, clientX: 40, clientY: 30 })
    expect(transform(wrapper)).toBe('translate(130px, 20px) scale(1)')
  })

  it('opens a note a node links to, but not at the end of a drag', async () => {
    peleStub.render = async (id: string) => ({
      svg: `<svg id="${id}" viewBox="0 0 10 10"><g class="pele-node" data-id="A"><a class="internal-link" href="Target"><text>Target</text></a></g></svg>`,
    })
    const wrapper = await open('graph TD\nA\nclass A internal-link')
    const link = wrapper.find('a.internal-link')
    await link.trigger('click')
    expect(openLinkText).toHaveBeenCalledWith('Target', 'Notes/Flow.md', false)

    const frame = wrapper.find('.abele-mermaid__frame')
    await frame.trigger('pointerdown', {
      pointerId: 2,
      pointerType: 'mouse',
      button: 0,
      clientX: 0,
      clientY: 0,
    })
    await frame.trigger('pointermove', { pointerId: 2, clientX: 50, clientY: 0 })
    await frame.trigger('pointerup', { pointerId: 2, clientX: 50, clientY: 0 })
    await link.trigger('click')
    expect(openLinkText).toHaveBeenCalledTimes(1)
  })

  it('copies the source', async () => {
    const writeText = vi.fn(async () => undefined)
    Object.defineProperty(window.navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    })
    const wrapper = await open(chart(300, 100))
    const menu = { items: [] as { title: string; handler: (() => void) | null }[] }
    const { Menu } = await import('obsidian')
    vi.spyOn(Menu.prototype, 'showAtPosition').mockImplementation(function (this: typeof menu) {
      menu.items = this.items
      return this as never
    })
    await wrapper.get('[aria-label="Drawing actions"]').trigger('click')
    expect(menu.items.map((item) => item.title)).toEqual([
      'Copy as image',
      'Save image…',
      'Save to vault',
      'Copy as SVG',
      'Save as SVG…',
      'Copy source',
    ])
    menu.items.find((item) => item.title === 'Copy source')?.handler?.()
    await flushPromises()
    expect(writeText).toHaveBeenCalledWith(chart(300, 100))
    expect(Notice.shown).toContain('Diagram source copied')
  })
})

describe('full screen', () => {
  it('opens the diagram in a dialog of its own and closes it again', async () => {
    const wrapper = await open(chart(800, 300))
    await wrapper.find('.abele-mermaid__fullscreen').trigger('click')
    await flushPromises()

    const dialog = document.querySelector('.modal.abele-modal_full')
    expect(dialog).not.toBeNull()
    expect(dialog?.querySelector('.abele-mermaid_full svg')).not.toBeNull()
    // Drawn once for both: the dialog took the note's drawing.
    expect(peleStub.calls).toHaveLength(1)

    wrapper.unmount()
    expect(document.querySelector('.modal.abele-modal_full')).toBeNull()
  })
})
