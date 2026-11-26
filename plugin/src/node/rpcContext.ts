/** Keep protocol codes usable by read retries while identifying the failed RPC. */
export async function withRpcContext<T>(
  method: string,
  revision: unknown,
  call: () => Promise<T>
): Promise<T> {
  try {
    return await call()
  } catch (cause) {
    const code = cause && typeof cause === 'object' && 'code' in cause ? cause.code : undefined
    throw Object.assign(
      new Error(
        `${method} (revision ${JSON.stringify(revision)}): ${cause instanceof Error ? cause.message : String(cause)}`,
        { cause }
      ),
      { code }
    )
  }
}
