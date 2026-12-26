import { expect, it } from 'vitest'
import { installCanvasFallback, hasNativeCanvas } from '@/canvas/registry'

it.each([false, true])('preserves host registration (native initially %s)', (initial) => {
  const native = () => 'native'
  const viewer = () => 'viewer'
  const embed = () => 'embed'
  function claim<T>(map: Record<string, T>, value: T): void {
    if (Object.hasOwn(map, 'canvas')) throw new Error('Already registered')
    map.canvas = value
  }
  function release<T>(map: Record<string, T>): void {
    expect(Object.hasOwn(map, 'canvas')).toBe(true)
    delete map.canvas
    expect(Object.hasOwn(map, 'canvas')).toBe(false)
    expect('canvas' in map).toBe(false)
    expect(Object.keys(map)).toEqual([])
  }
  let failUnregister = false
  const listeners: Array<() => void> = []
  const viewRegistry = {
    on(event: string, listener: () => void) {
      expect(event).toBe('extensions-updated')
      listeners.push(listener)
    },
    trigger(event: string) {
      expect(event).toBe('extensions-updated')
      for (const listener of listeners) listener()
    },
    isExtensionRegistered(extension: string) {
      return Object.hasOwn(this.typeByExtension, extension)
    },
    typeByExtension: {} as Record<string, string>,
    viewByType: {} as Record<string, () => string>,
    registerView() {
      claim(this.viewByType, native)
    },
    unregisterView() {
      release(this.viewByType)
    },
    unregisterExtensions() {
      release(this.typeByExtension)
      this.trigger('extensions-updated')
      if (failUnregister) throw new Error('Unregister failed after notifying')
    },
    registerExtensions() {
      claim(this.typeByExtension, 'canvas')
      this.trigger('extensions-updated')
    },
  }
  const embedRegistry = {
    embedByExtension: {} as Record<string, () => string>,
    unregisterExtension() {
      release(this.embedByExtension)
    },
    registerExtension() {
      claim(this.embedByExtension, native)
    },
  }
  const seen: boolean[] = []
  viewRegistry.on('extensions-updated', () =>
    seen.push(viewRegistry.isExtensionRegistered('canvas'))
  )
  const app = { viewRegistry, embedRegistry }
  const enable = () => {
    viewRegistry.registerView()
    viewRegistry.registerExtensions()
    embedRegistry.registerExtension()
  }
  const disable = () => {
    viewRegistry.unregisterView()
    embedRegistry.unregisterExtension()
    viewRegistry.unregisterExtensions()
  }
  const original = viewRegistry.viewByType
  if (initial) enable()
  const dispose = installCanvasFallback(app, 'abele-canvas', viewer, embed)
  const check = (on: boolean) => {
    expect(hasNativeCanvas(app)).toBe(on)
    for (const table of [
      viewRegistry.typeByExtension,
      viewRegistry.viewByType,
      embedRegistry.embedByExtension,
    ]) {
      expect('canvas' in table).toBe(true)
      expect(Object.hasOwn(table, 'canvas')).toBe(true)
      expect(Object.keys(table)).toEqual(['canvas'])
      expect(Object.getOwnPropertyDescriptor(table, 'canvas')?.value).toBe(table.canvas)
    }
    expect(viewRegistry.typeByExtension.canvas).toBe(on ? 'canvas' : 'abele-canvas')
    expect(viewRegistry.viewByType.canvas).toBe(on ? native : viewer)
    expect(embedRegistry.embedByExtension.canvas).toBe(on ? native : embed)
  }
  check(initial)
  expect(seen.at(-1)).toBe(true)
  if (initial) disable()
  check(false)
  expect(seen.at(-1)).toBe(true)
  enable()
  check(true)
  expect(enable).toThrow('Already registered')
  failUnregister = true
  expect(disable).toThrow('Unregister failed after notifying')
  check(false)
  expect(seen.slice(-2)).toEqual([false, true])
  if (!initial) enable()
  dispose()
  expect(seen.at(-1)).toBe(!initial)
  expect(viewRegistry.viewByType).toBe(original)
  expect(viewRegistry.viewByType.canvas).toBe(initial ? undefined : native)
  expect(viewRegistry.typeByExtension.canvas).toBe(initial ? undefined : 'canvas')
  expect(embedRegistry.embedByExtension.canvas).toBe(initial ? undefined : native)
  if (initial) enable()
})
