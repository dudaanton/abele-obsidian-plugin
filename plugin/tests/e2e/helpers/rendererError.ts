export interface RendererError {
  name: string
  message: string
  stack?: string
  cause?: RendererError
}

/** Injected verbatim in the renderer; errors' properties are not JSON enumerable. */
export function serializeRendererError(error: unknown): RendererError {
  const seen = new Set<unknown>()
  const visit = (value: unknown, depth: number): RendererError => {
    if (seen.has(value)) return { name: 'Error', message: '[circular cause]' }
    if (depth > 16) return { name: 'Error', message: '[cause depth exceeded]' }
    if (value === null || (typeof value !== 'object' && typeof value !== 'function'))
      return { name: 'Error', message: String(value) }
    seen.add(value)
    const read = (key: string): unknown => {
      try {
        return (value as Record<string, unknown>)[key]
      } catch {
        return undefined
      }
    }
    const cause = read('cause')
    return {
      name: String(read('name') ?? 'Error'),
      message: String(read('message') ?? value),
      stack: typeof read('stack') === 'string' ? (read('stack') as string) : undefined,
      ...(cause === undefined ? {} : { cause: visit(cause, depth + 1) }),
    }
  }
  return visit(error, 0)
}

/** Keep a worker stack for Vitest and the exact renderer stack as attached evidence. */
export function restoreRendererError(
  value: RendererError | string,
  operation: string,
  vault: string,
  origin = 'Renderer'
): Error {
  const wire = typeof value === 'string' ? { name: 'Error', message: value } : value
  const restore = (item: RendererError): Error => {
    const error = new Error(item.message, item.cause ? { cause: restore(item.cause) } : {})
    error.name = item.name
    if (item.stack) error.stack += `\n${origin} stack:\n${item.stack}`
    return error
  }
  const error = restore(wire)
  error.message = `${operation} [vault=${vault || 'front'}]: ${wire.message}`
  // Assertion polling can replace the stack. Keep the renderer evidence in the message too.
  if (wire.stack || wire.cause) error.message += `\n${origin} error: ${JSON.stringify(wire)}`
  if (error.stack)
    error.stack = error.stack.replace(/^[^\n]*/, () => `${error.name}: ${error.message}`)
  return error
}
