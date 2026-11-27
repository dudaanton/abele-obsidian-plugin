/** Default tiers reject freezes; tight frame timing is an opt-in measurement. */
export function assertInputFrameDelay(gapMs: number, measure = false, budgetMs = 90, fps = 60) {
  const limit = measure ? budgetMs : 500
  if (!Number.isFinite(gapMs) || (measure ? gapMs > limit : gapMs >= limit))
    throw new Error(`Gesture frame gap ${gapMs} ms exceeded the ${limit} ms limit`)
  if (!Number.isFinite(fps) || fps < 30)
    throw new Error(
      `environment: window at ${Number.isFinite(fps) ? Math.round(fps * 10) / 10 : 'unknown'} fps`
    )
}

/** Self-contained for injection into the renderer's animation-frame probe. */
export function inputFrameClock() {
  let previous: { wall: number; cpu: number } | undefined
  let previousFrame: number | undefined
  let explicitFrames = false
  let frameSamples = 0
  let wasActive = false
  return {
    wallMs: 0,
    cpuMs: 0,
    samples: 0,
    elapsedMs: 0,
    epoch: 0,
    get fps() {
      return this.elapsedMs > 0
        ? ((explicitFrames ? frameSamples : this.samples) * 1000) / this.elapsedMs
        : 0
    },
    frame(wall: number, active: boolean) {
      explicitFrames = true
      if (active !== wasActive) {
        this.epoch++
        previous = undefined
      }
      wasActive = active
      if (active && previousFrame !== undefined) {
        frameSamples++
        this.elapsedMs += wall - previousFrame
        this.wallMs = Math.max(this.wallMs, wall - previousFrame)
      }
      previousFrame = active ? wall : undefined
    },
    sample(wall: number, cpu: number | undefined, active: boolean) {
      if (!Number.isFinite(cpu)) throw new Error('Missing Performance ThreadTime evidence')
      if (!Number.isFinite(wall)) throw new Error('Missing Performance Timestamp evidence')
      if (previous && wall <= previous.wall) return
      if (active && previous) {
        this.samples++
        if (!explicitFrames) {
          this.elapsedMs += wall - previous.wall
          this.wallMs = Math.max(this.wallMs, wall - previous.wall)
        }
        this.cpuMs = Math.max(this.cpuMs, (cpu! - previous.cpu) * 1000)
      }
      previous = active ? { wall, cpu: cpu! } : undefined
    },
  }
}

/** Start one CPU read per frame without making the animation clock wait for its reply. */
export function sampleInputFrame(
  clock: ReturnType<typeof inputFrameClock>,
  wall: number,
  active: boolean,
  readCpu: () => Promise<{ wall: number; cpu: number | undefined }>,
  onError: (error: unknown) => void
): Promise<void> {
  clock.frame(wall, active)
  const epoch = clock.epoch
  return readCpu()
    .then((metric) => {
      if (epoch === clock.epoch) clock.sample(metric.wall, metric.cpu, active)
    })
    .catch(onError)
}
