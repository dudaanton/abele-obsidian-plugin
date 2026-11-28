import { describe, expect, it, vi } from 'vitest'
import { CanvasViewer } from '@/canvas/Viewer'
import { parseCanvas } from '@/canvas/core/model'
import * as painter from '@/canvas/core/painter'

const graph = () =>
  parseCanvas({
    nodes: [
      { id: 'alpha', type: 'text', text: 'Alpha', x: 0, y: 0, width: 200, height: 100 },
      { id: 'beta', type: 'file', file: 'sample-note.md', x: 400, y: 0, width: 200, height: 100 },
    ],
    edges: [],
    abele: {
      steps: [
        { id: 'start', reveal: ['alpha'], focus: 'alpha', say: 'First explanation' },
        { id: 'next', reveal: ['beta'], focus: 'beta', say: 'Second explanation' },
      ],
    },
  })
const theme = {
  paper: 'white',
  card: 'white',
  text: 'black',
  border: 'gray',
  accent: 'blue',
  muted: 'gray',
  font: 'sans-serif',
  size: 16,
  lineHeight: 1.4,
  presets: [],
}
const make = () => {
  const el = document.createElement('div')
  document.body.append(el)
  const sync = vi.fn(),
    dispose = vi.fn()
  const viewer = new CanvasViewer(el, {
    theme: () => theme,
    assets: async () => ({}),
    cards: { sync, destroy: dispose },
    openNode: vi.fn(),
  })
  return { viewer, el, sync, dispose }
}
describe('canvas viewer controls and lifetime', () => {
  it('reframes automatic Fit when controls reduce the surface, but preserves explicit cameras', () => {
    let resized = () => {}
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          resized = callback
        }
        observe() {}
        disconnect() {}
      }
    )
    const { viewer, el } = make()
    let height = 600
    Object.defineProperties(viewer.stage, {
      clientWidth: { value: 390 },
      clientHeight: { get: () => height },
    })
    try {
      viewer.load(graph())
      height = 100
      resized()
      expect((100 - viewer.camera.y) * viewer.camera.zoom).toBeLessThanOrEqual(100)
      const camera = { x: 50, y: 60, zoom: 2 }
      viewer.setCamera(camera)
      height = 300
      resized()
      expect(viewer.camera).toEqual(camera)
    } finally {
      viewer.destroy()
      el.remove()
      vi.unstubAllGlobals()
    }
  })
  it('does not reframe or cancel a pointer edit when a pending-status row changes surface height', () => {
    let resized = () => {}
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          resized = callback
        }
        observe() {}
        disconnect() {}
      }
    )
    const { viewer, el } = make()
    let height = 600
    Object.defineProperties(viewer.stage, {
      clientWidth: { value: 390 },
      clientHeight: { get: () => height },
    })
    try {
      viewer.load(graph())
      const cancel = vi.fn()
      viewer.input = { down: () => true, move: () => {}, up: () => {}, cancel, paint: () => {} }
      viewer.stage.dispatchEvent(
        new PointerEvent('pointerdown', {
          pointerId: 1,
          pointerType: 'touch',
          clientX: 40,
          clientY: 40,
          bubbles: true,
        })
      )
      const camera = { ...viewer.camera }
      height = 500
      resized()
      expect(cancel).not.toHaveBeenCalled()
      expect(viewer.camera).toEqual(camera)
    } finally {
      viewer.destroy()
      el.remove()
      vi.unstubAllGlobals()
    }
  })
  it('does not paint a second image beneath a live markdown note card', () => {
    const { viewer, el, sync } = make()
    viewer.load(graph())
    Object.defineProperties(viewer.stage, {
      clientWidth: { value: 600 },
      clientHeight: { value: 400 },
    })
    sync.mockReturnValue(new Set(['beta']))
    const image = { source: document.createElement('img'), width: 100, height: 60 }
    const images = new Map([
      ['beta', [image]],
      ['alpha', [image]],
    ])
    ;(viewer as unknown as { assets: painter.CanvasAssets }).assets = {
      contents: new Map([['beta', 'Body before image']]),
      images,
    }
    const context = vi
      .spyOn(viewer.canvas, 'getContext')
      .mockReturnValue({ setTransform: vi.fn() } as never)
    const paint = vi.spyOn(painter, 'paintCanvas').mockReturnValue({ visible: [], warnings: [] })
    try {
      ;(viewer as unknown as { paint(): void }).paint()
      const assets = paint.mock.calls[0][4]!
      expect(assets.contents?.get('beta')).toBe('')
      expect(assets.images?.has('beta')).toBe(false)
      expect(assets.images?.get('alpha')).toEqual([image])
      expect(images.has('beta')).toBe(true)
    } finally {
      viewer.destroy()
      el.remove()
      paint.mockRestore()
      context.mockRestore()
    }
  })
  it('does not open a hidden file card inside a collapsed group, but opens it when expanded', () => {
    const { viewer, el } = make()
    const open = vi.spyOn((viewer as unknown as { ports: { openNode(): void } }).ports, 'openNode')
    const data = {
      nodes: [
        {
          id: 'frame',
          type: 'group' as const,
          label: 'Collapsed sample',
          collapsed: true,
          x: 0,
          y: 0,
          width: 300,
          height: 200,
        },
        {
          id: 'note',
          type: 'file' as const,
          file: 'sample-note.md',
          x: 30,
          y: 40,
          width: 200,
          height: 100,
        },
      ],
      edges: [],
    }
    const tap = () => {
      for (const type of ['pointerdown', 'pointerup'])
        viewer.stage.dispatchEvent(
          new PointerEvent(type, {
            pointerId: 1,
            pointerType: 'touch',
            clientX: 80,
            clientY: 80,
            bubbles: true,
          })
        )
    }
    try {
      viewer.load(data)
      tap()
      expect(open).not.toHaveBeenCalled()
      viewer.load({ ...data, nodes: [{ ...data.nodes[0], collapsed: false }, data.nodes[1]] })
      tap()
      expect(open).toHaveBeenCalledOnce()
    } finally {
      viewer.destroy()
      el.remove()
    }
  })
  it('plays and rewinds with keys and taps; narration stays literal and navigation bounded', () => {
    const { viewer, el } = make()
    viewer.load(graph())
    viewer.go(1, false)
    expect(el.querySelector('.abele-canvas-narration')?.textContent).toBe('First explanation')
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    expect(viewer.step).toBe(2)
    ;(el.querySelector('[aria-label="Previous step"]') as HTMLButtonElement).click()
    expect(viewer.step).toBe(1)
    const next = el.querySelector('[aria-label="Next step"]') as HTMLButtonElement
    next.click()
    next.click()
    expect(viewer.step).toBe(2)
    ;(el.querySelector('[aria-label="Show whole diagram"]') as HTMLButtonElement).click()
    expect(viewer.step).toBeNull()
    viewer.destroy()
    el.remove()
  })
  it('uses horizontal touch swipes for steps but not pinch, vertical pan or cancellation', () => {
    const { viewer, el } = make()
    viewer.load(graph())
    viewer.go(1, false)
    const pointer = (type: string, id: number, x: number, y: number) =>
      viewer.stage.dispatchEvent(
        new PointerEvent(type, {
          pointerId: id,
          pointerType: 'touch',
          clientX: x,
          clientY: y,
          bubbles: true,
        })
      )
    pointer('pointerdown', 1, 250, 150)
    pointer('pointermove', 1, 80, 150)
    pointer('pointerup', 1, 80, 150)
    expect(viewer.step).toBe(2)
    pointer('pointerdown', 2, 80, 150)
    pointer('pointermove', 2, 240, 150)
    pointer('pointercancel', 2, 240, 150)
    expect(viewer.step).toBe(2)
    pointer('pointerdown', 3, 250, 150)
    pointer('pointermove', 3, 250, 300)
    pointer('pointerup', 3, 250, 300)
    expect(viewer.step).toBe(2)
    pointer('pointerdown', 4, 80, 150)
    pointer('pointerdown', 5, 240, 150)
    pointer('pointermove', 4, 0, 150)
    pointer('pointerup', 4, 0, 150)
    pointer('pointerup', 5, 240, 150)
    expect(viewer.step).toBe(2)
    viewer.destroy()
    el.remove()
  })
  it('starts a fresh primary touch after a previous finger lost its pointerup', () => {
    const { viewer, el } = make()
    const down = vi.fn(() => true),
      move = vi.fn(),
      up = vi.fn(),
      cancel = vi.fn()
    viewer.input = { down, move, up, cancel, paint: () => {} }
    const pointer = (type: string, id: number, x: number) =>
      viewer.stage.dispatchEvent(
        new PointerEvent(type, {
          pointerId: id,
          pointerType: 'touch',
          isPrimary: true,
          clientX: x,
          clientY: 80,
          bubbles: true,
        })
      )
    try {
      pointer('pointerdown', 1, 80)
      // The host ended this touch without a pointerup or pointercancel.
      pointer('pointerdown', 2, 120)
      pointer('pointermove', 2, 150)
      pointer('pointerup', 2, 150)
      expect(cancel).toHaveBeenCalledOnce()
      expect(down).toHaveBeenCalledTimes(2)
      expect(move).toHaveBeenCalledOnce()
      expect(up).toHaveBeenCalledOnce()
    } finally {
      viewer.destroy()
      el.remove()
    }
  })
  it('recovers a lone non-primary touch when the host lost the previous pointer release', () => {
    const { viewer, el } = make()
    const down = vi.fn(() => true),
      move = vi.fn(),
      up = vi.fn(),
      cancel = vi.fn()
    viewer.input = { down, move, up, cancel, paint: () => {} }
    const pointer = (type: string, id: number, x: number, isPrimary: boolean) =>
      viewer.stage.dispatchEvent(
        new PointerEvent(type, {
          pointerId: id,
          pointerType: 'touch',
          isPrimary,
          clientX: x,
          clientY: 80,
          bubbles: true,
        })
      )
    const touch = (type: string, count: number) => {
      const event = new Event(type, { bubbles: true })
      Object.defineProperty(event, 'touches', { value: Array(count).fill({}) })
      viewer.stage.dispatchEvent(event)
    }
    try {
      pointer('pointerdown', 1, 80, true)
      pointer('pointerdown', 2, 120, false)
      touch('touchstart', 1)
      pointer('pointermove', 2, 150, false)
      pointer('pointerup', 2, 150, false)
      touch('touchend', 0)
      expect(down).toHaveBeenCalledTimes(2)
      expect(move).toHaveBeenCalledOnce()
      expect(up).toHaveBeenCalledOnce()
      expect(viewer.pointers.size).toBe(0)
    } finally {
      viewer.destroy()
      el.remove()
    }
  })
  it('retains an explicit node focus while the viewer is hidden until it has a size', () => {
    let resized: ResizeObserverCallback = () => {}
    const Original = globalThis.ResizeObserver
    globalThis.ResizeObserver = class {
      constructor(callback: ResizeObserverCallback) {
        resized = callback
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver
    const { viewer, el } = make()
    try {
      viewer.load(graph())
      viewer.focusRegion(viewer.graph.nodes[0])
      Object.defineProperties(viewer.stage, {
        clientWidth: { value: 600 },
        clientHeight: { value: 400 },
      })
      resized([], {} as ResizeObserver)
      expect(viewer.camera.x + 300 / viewer.camera.zoom).toBe(100)
      expect(viewer.camera.y + 200 / viewer.camera.zoom).toBe(50)
    } finally {
      viewer.destroy()
      el.remove()
      globalThis.ResizeObserver = Original
    }
  })
  it('does not carry playback from a previous file when the adapter resets the view', () => {
    const { viewer, el } = make()
    viewer.load(graph())
    viewer.go(2, false)
    viewer.load(graph(), true)
    expect(viewer.step).toBeNull()
    expect(viewer.scene().graph.nodes).toHaveLength(2)
    viewer.destroy()
    el.remove()
  })
  it('keeps a stable step id across external reorder and releases rendering resources', () => {
    const { viewer, el, dispose } = make()
    viewer.load(graph())
    viewer.go(2, false)
    const changed = graph()
    ;(changed.abele!.steps as unknown[]).reverse()
    viewer.load(changed)
    expect(viewer.step).toBe(1)
    expect(viewer.scene().say).toBe('Second explanation')
    viewer.destroy()
    viewer.destroy()
    expect(dispose).toHaveBeenCalledOnce()
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))
    expect(viewer.step).toBe(1)
    el.remove()
  })
  it('shows a parse/playback error without discarding the diagram or executing narration markup', () => {
    const { viewer, el } = make()
    const data = graph()
    ;(data.abele!.steps as { say: string }[])[0].say = '<img src=x onerror=alert(1)>'
    viewer.load(data)
    viewer.go(1, false)
    expect(el.querySelector('.abele-canvas-narration img')).toBeNull()
    expect(el.querySelector('.abele-canvas-narration')?.textContent).toContain('<img')
    data.abele!.steps = 'broken'
    viewer.load(data)
    expect(el.querySelector('.abele-canvas-status')?.textContent).toMatch(/steps/i)
    expect(viewer.scene().graph.nodes).toHaveLength(2)
    viewer.destroy()
    el.remove()
  })
})
