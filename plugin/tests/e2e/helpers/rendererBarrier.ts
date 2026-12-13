interface PendingRenderer {
  operation: string
  deadline: number
  recoverAt: number
  recovered: boolean
  ready(remainingMs: number): boolean
  recover(remainingMs: number): void
  failure?: Error
}

/** One invalidation per vault, shared by every CLI/eval entry point in this worker. */
export class RendererBarrier {
  private pending = new Map<string, PendingRenderer>()
  constructor(private clock: { now(): number; pause(ms: number): void }) {}

  invalidate(
    vault: string,
    operation: string,
    ready: PendingRenderer['ready'],
    recover: PendingRenderer['recover'],
    timeoutMs: number
  ): void {
    const now = this.clock.now()
    this.pending.set(vault, {
      operation,
      ready,
      recover,
      deadline: now + timeoutMs,
      recoverAt: now + (timeoutMs * 2) / 3,
      recovered: false,
    })
  }

  wait(vault: string, allowanceMs: number): void {
    const state = this.pending.get(vault)
    if (!state) return
    if (state.failure) throw state.failure
    const deadline = Math.min(state.deadline, this.clock.now() + allowanceMs)
    let cause: unknown
    do {
      try {
        if (state.ready(Math.max(1, deadline - this.clock.now())) === true) {
          this.pending.delete(vault)
          return
        }
      } catch (error) {
        cause = error
      }
      const now = this.clock.now()
      if (now >= deadline) break
      if (!state.recovered && now >= state.recoverAt) {
        state.recovered = true
        console.warn('[abele e2e] renderer barrier recovery', {
          vault: vault || 'front',
          operation: state.operation,
          lastProbe: String(cause ?? 'not ready'),
        })
        try {
          state.recover(deadline - now)
        } catch (error) {
          cause = error
        }
      }
      this.clock.pause(Math.min(100, Math.max(0, deadline - this.clock.now())))
    } while (this.clock.now() < deadline)
    state.failure = new Error(
      `Renderer barrier [vault=${vault || 'front'}] ${state.operation} never became ready; recovery=${state.recovered ? 'attempted once' : 'not reached'}; last probe: ${String(cause ?? 'readiness handshake absent')}`,
      { cause }
    )
    throw state.failure
  }
}
