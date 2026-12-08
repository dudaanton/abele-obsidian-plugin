/** CPU clock is supplied by the desktop probe; core measurement needs no host API. */
export function measureSynchronousCpuWork<T>(
  work: () => T,
  cpuNow: () => number
): { value: T; cpuMs: number } {
  const started = cpuNow()
  const value = work()
  return { value, cpuMs: cpuNow() - started }
}
