import { describe, expect, it } from 'vitest'
import { compareLoadTime, recordLoadTime } from '../e2e/helpers/loadTimeBaseline'

const sample = {
  readCompileMs: 50,
  modulesMs: 20,
  onloadMs: 100,
  layoutMs: 100,
  enableMs: 200,
  firstFrameMs: 210,
  settledMs: 210,
}
const tolerance = { onloadMs: { factor: 1.5, slackMs: 40 } }
const recorded = { recorded: '2026-01-01', mainJsBytes: 1000, yardstickMs: 30, bare: sample }

describe('load-time baselines', () => {
  it('records a candidate for an unmeasured app version without using another version as a gate', () => {
    const baseline = { tolerance, builds: { development: { '1.14.4': recorded } } }
    const result = recordLoadTime(
      baseline,
      'development',
      '1.15.1',
      1200,
      31,
      { bare: sample },
      false,
      '2026-02-01'
    )
    expect(result.builds.development?.['1.14.4']).toEqual(recorded)
    expect(result.builds.development?.['1.15.1']).toBeUndefined()
    expect(result.candidates.development?.['1.15.1']).toMatchObject({
      bare: sample,
      recorded: '2026-02-01',
    })
    expect(
      compareLoadTime(result, 'development', '1.15.1', 31, { bare: { ...sample, onloadMs: 300 } })
    ).toEqual([])
  })

  it('keeps a real regression gated against the same app version', () => {
    const baseline = { tolerance, builds: { development: { '1.14.4': recorded } } }
    expect(
      compareLoadTime(baseline, 'development', '1.14.4', 30, { bare: { ...sample, onloadMs: 151 } })
    ).toEqual(['bare onloadMs: 151 ms, limit 150.0 ms (baseline 100, machine ×1.00)'])
  })

  it('promotes only the selected app version when explicitly updating', () => {
    const baseline = { tolerance, builds: { development: { '1.14.4': recorded } } }
    const result = recordLoadTime(
      baseline,
      'development',
      '1.15.1',
      1200,
      31,
      { bare: sample },
      true,
      '2026-02-01'
    )
    expect(result.builds.development?.['1.14.4']).toEqual(recorded)
    expect(result.builds.development?.['1.15.1']).toMatchObject({ bare: sample })
    expect(result.candidates.development?.['1.15.1']).toBeUndefined()
  })
})
