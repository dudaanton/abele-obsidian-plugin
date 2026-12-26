import type { Circuit, Diagnostic } from './types'

export const sourceByteLimit = 24 * 1024
export const wireCheckLimit = 20_000
export const pairCheckLimit = 32_768
export const crossingLimit = 1024
export const svgByteLimit = 2 * 1024 * 1024

export function routeCheckBudget(model: Circuit): number {
  return Math.min(
    wireCheckLimit,
    Math.floor(300_000 / Math.max(1, model.pins.length * 4 + model.components.length))
  )
}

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
  if (routed.length > 48 && routed.length > model.components.length * 2) {
    return new Set(routed)
  }
  let remaining = 64
  for (const id of routed) {
    if (model.nets[id].pins.length > 32 || (!labels.has(id) && --remaining < 0)) labels.add(id)
  }
  return labels
}

export function describeBudgetLabels(model: Circuit, labels: ReadonlySet<number>): Diagnostic[] {
  const diagnostics: Diagnostic[] = []
  const named = [...labels].filter((id) => model.nets[id].style !== 'wire')
  if (named.length) {
    diagnostics.push({
      ...model.nets[named[0]].span,
      severity: 'warning',
      code: 'dense-labels',
      message: `Showing ${named.length} nets by name to keep this schematic responsive.`,
    })
  }
  for (const id of labels) {
    const net = model.nets[id]
    if (net.style !== 'wire') continue
    diagnostics.push({
      ...net.span,
      severity: 'error',
      code: 'wire-limit',
      message: `Routing ${net.name} would exceed the work limit. Use draw label or split the schematic.`,
    })
  }
  return diagnostics
}
