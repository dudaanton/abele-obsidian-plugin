import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { computed, effectScope, nextTick, ref, watch, type EffectScope } from 'vue'
import dayjs from 'dayjs'
import { useDate } from '@/composables/useDate'
import { useTimelineDays } from '@/composables/useTimelineDays'
import { dateRelativeScript } from '../e2e/helpers/dateRelativeClock'

const scopes: EffectScope[] = []
it('uses the same local date as calendar fixtures without shifting transport deadlines', async () => {
  const realNow = Date.now()
  const scope = effectScope()
  scopes.push(scope)
  const run = new Function('read', `return ${dateRelativeScript('(async () => read())()')}`)
  const result = await run(() =>
    scope.run(() => {
      const { now } = useDate()
      return { day: now.value.format('YYYY-MM-DD'), transport: Date.now() }
    })
  )
  expect(result.day).toBe('2032-06-15')
  expect(result.transport).toBe(realNow)
})
it('moves an open timeline to the next Today and overdue partition at midnight', async () => {
  vi.setSystemTime(new Date(2031, 11, 31, 23, 59, 59))
  const scope = effectScope()
  scopes.push(scope)
  const { today, timeline } = scope.run(() => {
    const { now } = useDate()
    const today = computed(() => now.value.format('YYYY-MM-DD'))
    const timeline = useTimelineDays(
      () => [
        ['2031-12-31', ['sample-a']],
        ['2032-01-01', ['sample-b']],
      ],
      () => today.value,
      () => [],
      20,
      { initial: 1, record: vi.fn() }
    )
    return { today, timeline }
  })!
  expect(today.value).toBe('2031-12-31')
  expect(timeline.visible.value).toHaveLength(2)
  expect(timeline.folded.value).toHaveLength(0)
  await vi.advanceTimersByTimeAsync(2000)
  expect(today.value).toBe('2032-01-01')
  expect(timeline.visible.value.map(([date]) => date)).toEqual(['2032-01-01'])
  expect(timeline.folded.value.map(([date]) => date)).toEqual(['2031-12-31'])
})
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2024, 0, 1, 12, 0, 0))
})
afterEach(() => {
  scopes.splice(0).forEach((scope) => scope.stop())
  vi.restoreAllMocks()
  vi.useRealTimers()
})

it('shares one minute clock, does no frame polling and stops when all consumers hide', async () => {
  const frame = vi.spyOn(window, 'requestAnimationFrame')
  const visible = [ref(true), ref(true), ref(true)]
  const dates = visible.map((active) => {
    const scope = effectScope()
    scopes.push(scope)
    return scope.run(() => useDate(active))!
  })
  await vi.advanceTimersByTimeAsync(60_000)
  console.info(`date clock: frames/minute=${frame.mock.calls.length}, timers=${vi.getTimerCount()}`)
  expect(frame).not.toHaveBeenCalled()
  expect(vi.getTimerCount()).toBe(1)
  visible.forEach((active) => {
    active.value = false
  })
  await nextTick()
  expect(vi.getTimerCount()).toBe(0)
  const old = dates[1].now.value
  vi.setSystemTime(new Date(2024, 0, 2, 12, 0, 0))
  visible[0].value = true
  await nextTick()
  expect(dates[0].now.value.format('YYYY-MM-DD')).toBe('2024-01-02')
  expect(dates[1].now.value).toBe(old)
  expect(vi.getTimerCount()).toBe(1)
})

it('notifies all cached date labels when one getter catches up across midnight', async () => {
  const scope = effectScope()
  scopes.push(scope)
  const { due, dateLabel, dueLabel, changed } = scope.run(() => {
    const { now } = useDate()
    const date = dayjs(new Date(2024, 0, 2))
    const due = ref(dayjs(new Date(2024, 0, 3)))
    const dateLabel = computed(() => date.diff(now.value.startOf('day'), 'day'))
    const dueLabel = computed(() => due.value.diff(now.value.startOf('day'), 'day'))
    const changed = vi.fn()
    watch(now, changed, { flush: 'sync' })
    return { due, dateLabel, dueLabel, changed }
  })!
  expect(dateLabel.value).toBe(1)
  expect(dueLabel.value).toBe(2)
  vi.setSystemTime(new Date(2024, 0, 2, 12))
  due.value = dayjs(new Date(2024, 0, 4))
  // Only this computed was invalidated by its own data. Its read discovers the new day.
  expect(dueLabel.value).toBe(2)
  expect(dateLabel.value).toBe(0)
  expect(changed).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(60_000)
  expect(dateLabel.value).toBe(0)
  expect(changed).toHaveBeenCalledTimes(1)
})

it('suspends when the document hides and catches up once on return', async () => {
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  const scope = effectScope()
  scopes.push(scope)
  const date = scope.run(() => useDate())!
  hidden.mockReturnValue(true)
  document.dispatchEvent(new Event('visibilitychange'))
  expect(vi.getTimerCount()).toBe(0)
  vi.setSystemTime(new Date(2024, 0, 2))
  hidden.mockReturnValue(false)
  document.dispatchEvent(new Event('visibilitychange'))
  await nextTick()
  expect(date.now.value.format('YYYY-MM-DD')).toBe('2024-01-02')
  expect(vi.getTimerCount()).toBe(1)
})
