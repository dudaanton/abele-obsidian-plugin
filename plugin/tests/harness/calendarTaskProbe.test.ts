// @vitest-environment node
import { expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { driveCalendarTaskProbe, calendarTaskSetup } from '../helpers/calendarTaskProbe'
import { dateRelativeScript } from '../e2e/helpers/dateRelativeClock'

it('reports a second-profile setup failure as a failed assertion with the real runner', () => {
  const root = path.resolve(import.meta.dirname, '../..')
  const run = spawnSync(
    process.execPath,
    [
      path.join(root, 'node_modules/vitest/vitest.mjs'),
      'run',
      '--config',
      'tests/fixtures/harness/vitest.calendar-task.config.ts',
      '--reporter=json',
    ],
    { cwd: root, encoding: 'utf8', timeout: 25000 }
  )
  expect(run.status, run.stdout + run.stderr).toBe(1)
  const report = JSON.parse(run.stdout)
  const cases = report.testResults.flatMap(
    (file: { assertionResults: unknown[] }) => file.assertionResults
  )
  expect(cases.map((test: { status: string }) => test.status)).toEqual([
    'passed',
    'failed',
    'skipped',
  ])
  expect(cases[1].failureMessages.join('\n')).toContain('Sample original renderer deadline')
  expect(run.stdout + run.stderr).not.toContain('must never run')
}, 30000)

it('keeps the actual timeline probe error when generator cleanup would also time out', async () => {
  const source = readFileSync('tests/e2e/taskTimelineScroll.e2e.test.ts', 'utf8')
  const fn = source.slice(
    source.indexOf('async function runProbe('),
    source.indexOf('\nconst REMOVE_TIMELINE_FIXTURE')
  )
  const js = ts.transpile(fn, { target: ts.ScriptTarget.ES2022 })
  const original = Error('Sample initial renderer deadline')
  const evaluate = vi
    .fn()
    .mockRejectedValueOnce(original)
    .mockRejectedValue(Error('Sample cleanup deadline'))
  const run = new Function(
    'evalRaw',
    'evalLong',
    'script',
    'console',
    'driveCalendarTaskProbe',
    'withNativeInput',
    'dateRelativeScript',
    js + ';return runProbe'
  )(
    vi.fn(),
    evaluate,
    () => '(async function*(){})()',
    { info: vi.fn() },
    driveCalendarTaskProbe,
    async (action: () => Promise<unknown>) => action(),
    dateRelativeScript
  )
  await expect(run(false)).rejects.toBe(original)
  expect(evaluate).toHaveBeenCalledTimes(1)
})

it('retains a failed renderer step instead of awaiting return behind that pending step', async () => {
  const original = Error('Sample positioning deadline')
  const evaluate = vi.fn(async () => {
    throw original
  })
  const cancel = vi.fn()
  await expect(
    driveCalendarTaskProbe(
      'sample',
      'probe()',
      {
        launch: vi.fn(),
        evaluate,
        gesture: async (action) => action(),
        cancel,
        progress: vi.fn(),
      },
      100000
    )
  ).rejects.toBe(original)
  expect(evaluate).toHaveBeenCalledTimes(1)
  expect(cancel).toHaveBeenCalledOnce()
})

it('admits each gesture before starting its renderer deadline and releases before resuming', async () => {
  let admitted = false
  const seen: string[] = []
  const evaluate = vi.fn(async (code: string) => {
    if (code.includes('__calendarTaskGesture(')) {
      expect(admitted).toBe(true)
      seen.push('gesture')
      return 'pressed'
    }
    expect(admitted).toBe(false)
    if (seen.length === 0) {
      seen.push('next')
      return JSON.stringify({ done: false, value: { gesture: 'sample click' } })
    }
    if (code.includes('.return()')) {
      seen.push('close')
      return 'closed'
    }
    seen.push('resume')
    return JSON.stringify({ done: true, value: JSON.stringify({ complete: true }) })
  })
  const result = await driveCalendarTaskProbe(
    'sample',
    'probe()',
    {
      launch: vi.fn(),
      evaluate,
      cancel: vi.fn(),
      progress: vi.fn(),
      gesture: async (action) => {
        admitted = true
        try {
          return await action()
        } finally {
          admitted = false
        }
      },
    },
    100000
  )
  expect(result).toEqual({ complete: true })
  expect(seen).toEqual(['next', 'gesture', 'resume', 'close'])
})

it('turns setup failure into the original case failure, including unavailable collection', async () => {
  const original = Error('Sample target unavailable')
  const log = vi.fn()
  const setup = calendarTaskSetup(log)
  await setup.run(async () => {
    throw original
  })
  expect(() => setup.assertReady()).toThrow(original)
  expect(log).toHaveBeenCalledWith(original)
})

it('leaves explicit real-phone coverage exclusions to the live runner', async () => {
  const covered = Object.assign(Error('Sample emulation covered by the real target'), {
    name: 'EmulationCoveredError',
  })
  const log = vi.fn()
  const setup = calendarTaskSetup(log)
  await expect(
    setup.run(async () => {
      throw covered
    })
  ).rejects.toBe(covered)
  expect(log).not.toHaveBeenCalled()
})

it('keeps the original work budget while excluding input admission time', async () => {
  let time = 0
  let step = 0
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => time)
  const limits: number[] = []
  try {
    await driveCalendarTaskProbe(
      'sample',
      'probe()',
      {
        launch: vi.fn(),
        cancel: vi.fn(),
        progress: vi.fn(),
        gesture: async (action) => {
          time += 100000
          return action()
        },
        evaluate: async (code, limit) => {
          limits.push(limit)
          if (code.includes('.return()')) return 'closed'
          if (code.includes('__calendarTaskGesture(')) {
            time += 20
            return 'pressed'
          }
          time += 10
          return JSON.stringify(
            step++ === 0
              ? { done: false, value: { gesture: 'sample click' } }
              : { done: true, value: '{}' }
          )
        },
      },
      100,
      50
    )
    expect(limits).toEqual([50, 40, 20, 60000])
  } finally {
    clock.mockRestore()
  }
})

it('retains a failed gesture when cleanup of the suspended generator also fails', async () => {
  const original = Error('Sample press failed')
  const evaluate = vi
    .fn()
    .mockResolvedValueOnce(JSON.stringify({ done: false, value: { gesture: 'sample click' } }))
    .mockRejectedValueOnce(Error('Sample cleanup failed'))
  const progress = vi.fn()
  await expect(
    driveCalendarTaskProbe(
      'sample',
      'probe()',
      {
        launch: vi.fn(),
        evaluate,
        cancel: vi.fn(),
        progress,
        gesture: async () => {
          throw original
        },
      },
      100000
    )
  ).rejects.toBe(original)
  expect(progress).toHaveBeenCalledWith(
    'sample: secondary cleanup failure: Error: Sample cleanup failed'
  )
})
