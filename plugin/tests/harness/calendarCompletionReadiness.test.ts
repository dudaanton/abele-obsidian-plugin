// @vitest-environment node
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

it('waits for the configured feed to finish reading before using its occurrences', async () => {
  const source = readFileSync('tests/e2e/calendarCompletion.e2e.test.ts', 'utf8')
  const setup =
    source.slice(
      source.indexOf('        await service.refresh()'),
      source.indexOf('        const staleFixture =')
    ) +
    source.slice(source.indexOf('        const events ='), source.indexOf('        const done ='))
  const state = {
    events: {} as Record<string, unknown[]>,
    status: { 'sample-feed': { reading: true, at: null as number | null, error: null } },
  }
  let observed = false
  const run = new Function(
    'service',
    'app',
    'until',
    `return (async () => {${setup}; return events})()`
  )
  const events = await run(
    { state, refresh: async () => {} },
    { vault: { getAbstractFileByPath: () => null }, workspace: { getLeavesOfType: () => [] } },
    async (probe: () => unknown) => {
      expect(probe()).toBeFalsy()
      observed = true
      state.events['sample-feed'] = [{}, {}, {}]
      state.status['sample-feed'] = { reading: false, at: 1, error: null }
      return probe()
    }
  )
  expect(observed).toBe(true)
  expect(events).toHaveLength(3)
})

it('waits for classified log marks and laid-out calendar panes before sampling', () => {
  const source = readFileSync('tests/e2e/logsCalendar.e2e.test.ts', 'utf8')
  expect(source).toContain('await until(() => readMarks().checked > 0')
  expect(source).toContain('laid-out calendar panes')
})
