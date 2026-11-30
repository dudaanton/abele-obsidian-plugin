export type Build = 'development' | 'production'
export type Scenario = 'bare' | 'workspace'

export interface LoadSample {
  readCompileMs: number
  modulesMs: number
  onloadMs: number
  layoutMs: number
  enableMs: number
  firstFrameMs: number
  settledMs: number
}

export type Phase = keyof LoadSample
export interface Tolerance {
  factor: number
  slackMs: number
}

export type Recorded = {
  recorded: string
  mainJsBytes: number
  yardstickMs?: number
} & Partial<Record<Scenario, LoadSample>>

export interface LoadTimeBaseline {
  tolerance: Partial<Record<Phase, Tolerance>>
  builds: Partial<Record<Build, Record<string, Recorded>>>
  candidates?: Partial<Record<Build, Record<string, Recorded>>>
}

export function compareLoadTime(
  baseline: LoadTimeBaseline,
  build: Build,
  appVersion: string,
  yardstickMs: number,
  best: Partial<Record<Scenario, LoadSample>>
): string[] {
  const was = baseline.builds[build]?.[appVersion]
  if (!was) return []
  const slowdown = was.yardstickMs ? Math.max(1, yardstickMs / was.yardstickMs) : 1
  const over: string[] = []
  for (const name of ['bare', 'workspace'] as const) {
    const before = was[name]
    const now = best[name]
    if (!before || !now) continue
    for (const [phase, tolerance] of Object.entries(baseline.tolerance) as Array<
      [Phase, Tolerance]
    >) {
      const limit =
        Math.max(before[phase] * tolerance.factor, before[phase] + tolerance.slackMs) * slowdown
      if (now[phase] > limit)
        over.push(
          `${name} ${phase}: ${now[phase]} ms, limit ${limit.toFixed(1)} ms (baseline ${before[phase]}, machine ×${slowdown.toFixed(2)})`
        )
    }
  }
  return over
}

export function recordLoadTime(
  baseline: LoadTimeBaseline,
  build: Build,
  appVersion: string,
  mainJsBytes: number,
  yardstickMs: number,
  best: Partial<Record<Scenario, LoadSample>>,
  update: boolean,
  recorded: string
): LoadTimeBaseline & { candidates: NonNullable<LoadTimeBaseline['candidates']> } {
  const entry: Recorded = { recorded, mainJsBytes, yardstickMs, ...best }
  const builds = { ...baseline.builds }
  const candidates = { ...baseline.candidates }
  if (update) {
    builds[build] = { ...builds[build], [appVersion]: entry }
    if (candidates[build]) {
      candidates[build] = { ...candidates[build] }
      delete candidates[build][appVersion]
    }
  } else if (!builds[build]?.[appVersion]) {
    candidates[build] = { ...candidates[build], [appVersion]: entry }
  }
  return { ...baseline, builds, candidates }
}
