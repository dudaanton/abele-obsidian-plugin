import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { buildScene } from '@/scene3d/geometry'
import { createRuntime } from '@/scene3d/render'
import { markPrintRoot } from '@/markdown/printMode'
import type { Scene } from 'three'

beforeEach(() => {
  Object.defineProperty(document, 'win', {
    configurable: true,
    value: {
      createEl: (tag: string) => document.createElement(tag),
      createSpan: () => document.createElement('span'),
    },
  })
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(
    'data:image/png;base64,dGVzdA=='
  )
})
afterEach(() => vi.restoreAllMocks())

const probe = { lost: false, renders: vi.fn() }
async function testRuntime() {
  const three = await import('three')
  const module = {
    loadStlRuntime: () => ({
      THREE: {
        ...three,
        WebGLRenderer: class {
          constructor() {
            probe.lost = false
          }
          getContext = () => ({ isContextLost: () => probe.lost })
          setPixelRatio() {}
          setSize() {}
          render = probe.renders
          dispose() {}
          forceContextLoss() {}
        },
      },
      OrbitControls: class {
        target = new three.Vector3()
        addEventListener() {}
        update() {}
        dispose() {}
      },
    }),
  }
  return createRuntime(document, module as unknown as Parameters<typeof createRuntime>[1], () => {})
}

const surface = buildScene({
  objects: [{ type: 'surface', z: 'x+y', samples: [3, 3] }],
})
surface.objects[0].color = 'color-mix(in srgb, red, blue)'

it('draws a coloured surface using browser-resolved colours, including in a dark theme', async () => {
  const host = document.createElement('div')
  host.style.setProperty('--background-primary', 'hsl(220.5 10% 12%)')
  host.style.setProperty('--text-normal', 'rgb(240 245 250 / 90%)')
  host.style.setProperty('--interactive-accent', 'hsl(270.5 80% 60%)')
  document.body.append(host)
  const { Color, Mesh } = await import('three')
  const context = {
    fillStyle: '',
    clearRect() {},
    fillRect() {},
    getImageData() {
      const rgb = this.fillStyle.includes('color-mix')
        ? [128, 0, 128]
        : this.fillStyle.includes('220.5')
          ? [28, 30, 34]
          : this.fillStyle.includes('270.5')
            ? [156, 71, 235]
            : [240, 245, 250]
      return { data: [...rgb, this.fillStyle.includes('90%') ? 230 : 255] }
    },
  }
  const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext')
  getContext.mockReturnValue(context as unknown as CanvasRenderingContext2D)
  let background: number | undefined
  const samples: number[] = []
  probe.renders.mockImplementation((scene: Scene) => {
    if (scene.background instanceof Color) background = scene.background.getHex()
    scene.traverse((object) => {
      if (object instanceof Mesh) samples.push(object.geometry.getAttribute('color').getX(0))
    })
  })
  const runtime = await testRuntime()
  const view = runtime.attach(host, surface, () => {})
  const explicit = samples.at(-1)
  const foreground = host.querySelector('svg line')?.getAttribute('stroke')
  const paletteView = runtime.attach(
    host,
    buildScene({ objects: [{ type: 'surface', z: 'x+y' }] }),
    () => {}
  )
  paletteView.dispose()
  view.dispose()
  host.remove()
  getContext.mockRestore()
  expect(background).toBe(0x1c1e22)
  expect(foreground).toBe('rgb(240, 245, 250)')
  expect(explicit).toBeCloseTo(new Color(0x800080).lerp(new Color(0x1c1e22), 0.72).r)
  expect(samples.at(-1)).toBeCloseTo(new Color(0x9c47eb).lerp(new Color(0x1c1e22), 0.72).r)
})

it('recreates a lost context on activation and retains one text node per printed tick', async () => {
  const runtime = await testRuntime()
  const print = document.createElement('div')
  markPrintRoot(print)
  const printed = runtime.attach(print, surface, () => {})
  const host = document.createElement('div')
  const view = runtime.attach(host, surface, () => {})
  const count = host.querySelectorAll('svg text').length
  probe.lost = true
  const activated = view.activate()
  view.dispose()
  const text = [...print.querySelectorAll('svg text')]
  printed.dispose()
  expect(activated).toBe(true)
  expect(text.length * 2).toBe(count)
  expect(text.length).toBeGreaterThan(0)
  expect(text.every((node) => !node.hasAttribute('stroke'))).toBe(true)
})
