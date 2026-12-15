/** Admission barrier after installing or restoring a paired fixture route. */
export async function waitForPairedConnection(
  connection: { state: { value: string }; connect(): Promise<void> },
  timeoutMs = 60_000,
  replacedRoute = false
) {
  const started = performance.now()
  let lastError = 'not connected'
  while (connection.state.value !== 'connected') {
    if (performance.now() - started >= timeoutMs)
      throw Error(`Paired connection not ready after ${timeoutMs} ms: ${lastError}`)
    const staleRoute = replacedRoute
    replacedRoute = false
    try {
      await connection.connect()
    } catch (error) {
      // Reload starts admission before the fixture restores its loopback route.
      // A loaded host can exhaust that attempt's authentication deadline. Retry
      // admission only; never replay workspace creation or language requests.
      if (!(error instanceof Error)) throw error
      if (staleRoute && error.message === 'paired_route_tls_or_unreachable') {
        // An admission already in flight at reload captured the original connector.
        // Drain it once; a failure using the replacement route must still fail.
      } else if (error.message !== 'connection_timeout') throw error
      lastError = error.message
    }
    if (connection.state.value !== 'connected')
      await new Promise((resolve) => setTimeout(resolve, 250))
  }
}
