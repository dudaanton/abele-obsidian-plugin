/** Keep a stalled Electron capture from holding an entire live test run. */
export async function boundedCapture<T>(
  capture: () => Promise<T>,
  timeoutMs: number,
  timer: typeof setTimeout = setTimeout,
  clear: typeof clearTimeout = clearTimeout
): Promise<T> {
  let handle: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      capture(),
      new Promise<never>((_, reject) => {
        handle = timer(
          () => reject(new Error(`Screenshot capture did not finish in ${timeoutMs} ms`)),
          timeoutMs
        )
      }),
    ])
  } finally {
    if (handle !== undefined) clear(handle)
  }
}
