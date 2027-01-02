export function validCompactionThreshold(value: unknown): boolean {
  return (
    value == null ||
    value === '' ||
    (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0)
  )
}

export function compactionThreshold(configured?: number, window?: number): number {
  const tokens = configured ?? 300_000
  return window ? Math.min(tokens, Math.floor(window * 0.75)) : tokens
}
