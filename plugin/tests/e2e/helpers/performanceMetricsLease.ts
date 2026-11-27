type MetricsDebugger = {
  sendCommand(method: string, params?: { timeDomain?: string }): Promise<unknown>
}
type MetricsHost = {
  __abeleMetricsLease?: { readers: number; opening: Promise<unknown>; closing?: Promise<unknown> }
}

/** Shared in the renderer because separate eval calls can profile the same debugger session. */
export async function acquirePerformanceMetrics(
  api: MetricsDebugger,
  host: MetricsHost = globalThis as MetricsHost
) {
  let lease = host.__abeleMetricsLease
  if (lease?.closing) {
    await lease.closing
    return acquirePerformanceMetrics(api, host)
  }
  if (!lease) {
    lease = {
      readers: 0,
      opening: api.sendCommand('Performance.enable', { timeDomain: 'threadTicks' }),
    }
    host.__abeleMetricsLease = lease
  }
  lease.readers++
  try {
    await lease.opening
  } catch (error) {
    lease.readers--
    if (!lease.readers && host.__abeleMetricsLease === lease) delete host.__abeleMetricsLease
    throw error
  }
}

export async function releasePerformanceMetrics(
  api: MetricsDebugger,
  host: MetricsHost = globalThis as MetricsHost
) {
  const lease = host.__abeleMetricsLease
  if (!lease) throw new Error('Performance metrics lease is missing')
  if (--lease.readers < 0) throw new Error('Performance metrics lease was released twice')
  if (lease.readers) return
  lease.closing = api.sendCommand('Performance.disable').finally(() => {
    if (host.__abeleMetricsLease === lease) delete host.__abeleMetricsLease
  })
  await lease.closing
}
