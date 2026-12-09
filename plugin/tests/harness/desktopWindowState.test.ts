import { expect, it, vi } from 'vitest'
import { desktopWindowState, desktopWindowStateScript } from '../e2e/helpers/desktopWindowState'

it('normalizes inherited zoom without a recovery record', () => {
  let zoom = 0.8
  desktopWindowState(
    {
      getCurrentWebContents: () => ({
        getZoomFactor: () => zoom,
        setZoomFactor: (n) => {
          zoom = n
        },
      }),
      getCurrentWindow: () => ({ getContentSize: () => [1280, 800], setContentSize: () => {} }),
    },
    {},
    'restore'
  )
  expect(zoom).toBe(1)
})

it('restores geometry in a new worker after the previous worker died without finally', () => {
  let zoom = 1,
    size = [1200, 900]
  const holder = {}
  const remote = {
    getCurrentWebContents: () => ({
      getZoomFactor: () => zoom,
      setZoomFactor: (n: number) => {
        zoom = n
      },
    }),
    getCurrentWindow: () => ({
      getContentSize: () => size,
      setContentSize: (w: number, h: number) => {
        size = [w, h]
      },
    }),
  }
  const worker = (action: 'save' | 'restore') =>
    new Function('require', 'window', desktopWindowStateScript(action))(() => remote, holder)
  worker('save')
  zoom = 0.8
  size = [2000, 1100]
  worker('save') // A second save must not overwrite inherited recovery evidence.
  worker('restore')
  expect(zoom).toBe(1)
  expect(size).toEqual([1200, 900])
  expect(holder).toEqual({})
  worker('restore')
  expect(size).toEqual([1200, 900])
})

it('retains the snapshot when restoration fails', () => {
  const holder = { __abeleWideWindowState: { zoom: 1, size: [1200, 900] } }
  const remote = {
    getCurrentWebContents: () => ({ setZoomFactor: vi.fn() }),
    getCurrentWindow: () => ({
      setContentSize: () => {
        throw Error('window unavailable')
      },
    }),
  }
  expect(() =>
    new Function('require', 'window', desktopWindowStateScript('restore'))(() => remote, holder)
  ).toThrow('window unavailable')
  expect(holder.__abeleWideWindowState).toBeDefined()
})
