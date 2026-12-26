import { expect, it } from 'vitest'
import { installCanvasFallback, hasNativeCanvas } from '@/canvas/registry'

it.each([false, true])('preserves host registration (native initially %s)', (initial) => {
  const native = () => 'native'
  const viewer = () => 'viewer'
  const embed = () => 'embed'
  function claim<T>(map: Record<string, T>, value: T): void {
    if (map.canvas) throw new Error('Already registered')
    map.canvas = value
  }
  const viewRegistry = {
    typeByExtension: {} as Record<string, string>,
    viewByType: {} as Record<string, () => string>,
    registerView() {
      claim(this.viewByType, native)
    },
    registerExtensions() {
      claim(this.typeByExtension, 'canvas')
    },
  }
  const embedRegistry = {
    embedByExtension: {} as Record<string, () => string>,
    registerExtension() {
      claim(this.embedByExtension, native)
    },
  }
  const app = { viewRegistry, embedRegistry }
  const enable = () => {
    viewRegistry.registerView()
    viewRegistry.registerExtensions()
    embedRegistry.registerExtension()
  }
  const disable = () => {
    delete viewRegistry.viewByType.canvas
    delete viewRegistry.typeByExtension.canvas
    delete embedRegistry.embedByExtension.canvas
  }
  const original = viewRegistry.viewByType
  if (initial) enable()
  const dispose = installCanvasFallback(app, 'abele-canvas', viewer, embed)
  const check = (on: boolean) => {
    expect(hasNativeCanvas(app)).toBe(on)
    expect(viewRegistry.typeByExtension.canvas).toBe(on ? 'canvas' : 'abele-canvas')
    expect(viewRegistry.viewByType.canvas).toBe(on ? native : viewer)
    expect(embedRegistry.embedByExtension.canvas).toBe(on ? native : embed)
  }
  check(initial)
  if (initial) disable()
  check(false)
  enable()
  check(true)
  disable()
  check(false)
  if (!initial) enable()
  dispose()
  expect(viewRegistry.viewByType).toBe(original)
  expect(viewRegistry.viewByType.canvas).toBe(initial ? undefined : native)
  expect(viewRegistry.typeByExtension.canvas).toBe(initial ? undefined : 'canvas')
  expect(embedRegistry.embedByExtension.canvas).toBe(initial ? undefined : native)
  if (initial) enable()
})
