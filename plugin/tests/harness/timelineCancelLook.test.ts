import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { wait } from '../e2e/helpers/wait'
import { probeSnippet, runProbe } from '../helpers/probeSnippet'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

it('catches a cancelled drag that is written to the note afterwards', async () => {
  let source = 'as it was'
  setTimeout(() => (source = 'moved'), 700)
  const style = { paddingTop: '', height: '' }
  const code = probeSnippet(
    'timelineDrag',
    "await until('the cancelled drag put back'",
    'report.overdueCancel=overdueState()'
  )
  const cancelled = runProbe<boolean>(`const report={}; ${code}; return report.cancelled`, {
    wait,
    until: async (_: string, fn: () => unknown) => fn(),
    settle: () => wait(100),
    dates: () => ['sample'],
    initial: ['sample'],
    initialSource: 'as it was',
    folder: 'sample',
    document: { querySelector: () => null },
    root: { querySelector: () => ({ style }) },
    app: { vault: { read: async () => source, getAbstractFileByPath: () => ({}) } },
  })
  await vi.advanceTimersByTimeAsync(5000)
  expect(await cancelled).toBe(false)
})
