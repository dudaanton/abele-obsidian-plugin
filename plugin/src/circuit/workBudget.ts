import type { Circuit } from './types'

export const sourceByteLimit = 6144
export const wireCheckLimit = 20_000
export const pairCheckLimit = 32_768
export const crossingLimit = 1024
export const svgByteLimit = 2 * 1024 * 1024

/** Prefer named endpoints when routing a bundle would consume the budget. */
export function preflightLabels(model: Circuit): Set<number> {
  const groups = new Map<string, number[]>()
  const routed: number[] = []
  for (const [id, net] of model.nets.entries()) {
    if (net.style === 'label' || net.pins.length < 2) continue
    if (net.style === 'auto' && net.role !== 'signal') continue
    routed.push(id)
    const components = [...new Set(net.pins.map((pin) => model.pins[pin].component))].sort(
      (a, b) => a - b
    )
    const key = components.join(',')
    const group = groups.get(key) ?? []
    group.push(id)
    groups.set(key, group)
  }
  const labels = new Set<number>()
  for (const group of groups.values()) {
    if (group.length > 32) for (const id of group) labels.add(id)
  }
  let remaining = 64
  for (const id of routed) {
    if (!labels.has(id) && --remaining < 0) labels.add(id)
  }
  return labels
}
