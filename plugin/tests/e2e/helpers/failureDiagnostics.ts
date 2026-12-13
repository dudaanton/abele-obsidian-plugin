interface ReportedFailure {
  name?: string
  message?: string
  stack?: string
}

/** A captured assertion stack is a location, not the failure's diagnostic heading. */
export function failureDiagnostics(error: ReportedFailure, operation: string, vault: string): void {
  if (!error.message || error.message.includes(` [vault=${vault || 'front'}]: `)) return
  error.message = `${operation} [vault=${vault || 'front'}]: ${error.message}`
  if (typeof error.stack === 'string')
    error.stack = error.stack.replace(/^[^\n]*/, () => `${error.name || 'Error'}: ${error.message}`)
}
