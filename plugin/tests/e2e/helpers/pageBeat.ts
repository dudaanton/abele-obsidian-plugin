/**
 * How long the page was held up during a call made to it from outside, told by the page itself.
 *
 * The time a CLI call takes also holds the start of the CLI's own process, which alone can pass a
 * second on a machine running several vaults. A timer in the page sees only the page: while the
 * main thread is held it does not beat. Serialized into the page, so it closes over nothing.
 */
export function installPageBeat(
  timers: Pick<typeof globalThis, 'setInterval' | 'clearInterval'>,
  everyMs = 50
): { longest(since: number): number; stop(): void } {
  let last = Date.now()
  const gaps: { from: number; to: number }[] = []
  const timer = timers.setInterval(() => {
    const now = Date.now()
    // Timers are allowed to be a little late; only real gaps are worth keeping.
    if (now - last > everyMs * 2) gaps.push({ from: last, to: now })
    last = now
  }, everyMs)
  return {
    /** The longest hold after `since` (ms since the epoch), the one still open included. */
    longest: (since) =>
      Math.max(
        0,
        ...[...gaps, { from: last, to: Date.now() }].map(
          (gap) => gap.to - Math.max(gap.from, since)
        )
      ),
    stop: () => timers.clearInterval(timer),
  }
}
