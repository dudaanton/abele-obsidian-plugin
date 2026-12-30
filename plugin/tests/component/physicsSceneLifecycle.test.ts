import { afterEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import Scene3dBlock from '@/components/Scene3dBlock.vue'

const mocks = vi.hoisted(() => ({
  attach: vi.fn(),
  terminate: vi.fn(),
}))

vi.mock('@/scene3d/runtime', () => ({
  sceneRenderer: async () => ({ attach: mocks.attach }),
}))

vi.mock('@/scene3d/geometry.worker?worker&inline', () => ({
  default: class {
    onmessage?: (message: { data: { scene: object } }) => void
    terminate = mocks.terminate
    postMessage() {
      queueMicrotask(() => this.onmessage?.({ data: { scene: {} } }))
    }
  },
}))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

it.each([false, true])(
  'draws, activates and releases a scene, initial activation fails=%s',
  async (recreate) => {
    let intersect: IntersectionObserverCallback | undefined
    const activate = vi.fn(() => true)
    if (recreate) activate.mockReturnValueOnce(false)
    const dispose = vi.fn()
    const exit = vi.fn()
    mocks.attach.mockReturnValue({ activate, dispose, exit, resize: vi.fn(), reset: vi.fn() })
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      }
    )
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(callback: IntersectionObserverCallback) {
          intersect = callback
        }
        observe() {}
        disconnect() {}
      }
    )
    const view = mount(Scene3dBlock, {
      props: {
        spec: {
          objects: [
            {
              type: 'wire',
              points: [
                [0, 0, 0],
                [1, 0, 0],
              ],
            },
          ],
        },
      },
      global: {
        stubs: {
          Icon: true,
          Button: {
            template: '<button @click="$emit(\'click\')">{{ text }}</button>',
            props: ['text'],
            emits: ['click'],
          },
        },
      },
    })
    const visible = (isIntersecting: boolean) =>
      intersect?.([{ isIntersecting } as IntersectionObserverEntry], {} as IntersectionObserver)
    expect(mocks.attach).not.toHaveBeenCalled()
    visible(true)
    await flushPromises()
    expect(mocks.attach).toHaveBeenCalledOnce()
    expect(activate).not.toHaveBeenCalled()
    await view.get('button').trigger('click')
    await flushPromises()
    const attempts = recreate ? 2 : 1
    expect(activate).toHaveBeenCalledTimes(attempts)
    expect(mocks.attach).toHaveBeenCalledTimes(attempts)
    expect(view.findAll('button')).toHaveLength(2)
    visible(false)
    expect(dispose).toHaveBeenCalledTimes(attempts)
    expect(mocks.terminate).toHaveBeenCalledTimes(attempts)
    view.unmount()
  }
)
