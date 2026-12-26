import { expect, it, vi } from 'vitest'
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
  const viewRegistry = {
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
    },
    registerExtensions() {
      claim(this.typeByExtension, 'canvas')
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
  const snapshots: string[][] = []
  const trigger = vi.fn(() => snapshots.push(Object.keys(viewRegistry.typeByExtension)))
  const app = { viewRegistry, embedRegistry, workspace: { trigger } }
  const enable = () => {
    viewRegistry.registerView()
    viewRegistry.registerExtensions()
    embedRegistry.registerExtension()
  }
  const disable = () => {
    viewRegistry.unregisterView()
    viewRegistry.unregisterExtensions()
    embedRegistry.unregisterExtension()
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
  expect(trigger).toHaveBeenLastCalledWith('extensions-updated')
  expect(snapshots[0]).toEqual(['canvas'])
  if (initial) disable()
  check(false)
  enable()
  check(true)
  expect(enable).toThrow('Already registered')
  disable()
  check(false)
  if (!initial) enable()
  dispose()
  expect(trigger).toHaveBeenLastCalledWith('extensions-updated')
  expect(trigger).toHaveBeenCalledTimes(2)
  expect(snapshots.at(-1)).toEqual(initial ? [] : ['canvas'])
  expect(viewRegistry.viewByType).toBe(original)
  expect(viewRegistry.viewByType.canvas).toBe(initial ? undefined : native)
  expect(viewRegistry.typeByExtension.canvas).toBe(initial ? undefined : 'canvas')
  expect(embedRegistry.embedByExtension.canvas).toBe(initial ? undefined : native)
  if (initial) enable()
})
