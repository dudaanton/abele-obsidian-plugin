/** Admission barrier for the language acceptance fixture after an app reload. */
export async function waitForPairedConnection(
  connection: { state: { value: string }; connect(): Promise<void> },
  timeoutMs = 60_000
) {
  const started = performance.now()
  let lastError = 'not connected'
  while (connection.state.value !== 'connected') {
    if (performance.now() - started >= timeoutMs)
      throw Error(`Paired connection not ready after ${timeoutMs} ms: ${lastError}`)
    try {
      await connection.connect()
    } catch (error) {
      // Reload starts admission before the fixture restores its loopback route.
      // A loaded host can exhaust that attempt's authentication deadline. Retry
      // admission only; never replay workspace creation or language requests.
      if (!(error instanceof Error) || error.message !== 'connection_timeout') throw error
      lastError = error.message
    }
    if (connection.state.value !== 'connected')
      await new Promise((resolve) => setTimeout(resolve, 250))
  }
}
