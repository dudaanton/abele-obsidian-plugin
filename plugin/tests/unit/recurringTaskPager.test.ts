import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import dayjs from 'dayjs'
import { nextOccurrencePath, previousOccurrencePath } from '@/helpers/recurringTaskPager'
import { AbeleConfig } from '@/services/AbeleConfig'

let previousFolder: string
beforeEach(() => {
  const config = AbeleConfig.getInstance()
  previousFolder = config.tasksFolder
  config.tasksFolder = 'Sample'
})
afterEach(() => {
  AbeleConfig.getInstance().tasksFolder = previousFolder
})

const occurrence = (
  path: string,
  due: string,
  recurrence = 'every day',
  content = 'Sample task'
) => ({
  path,
  content,
  recurrence,
  date: null,
  due: dayjs(due),
  completedAt: null,
})

describe('recurring task pager', () => {
  it.each([
    ['every day', '2028-01-04', '2028-01-05'],
    ['every 2 days', '2028-01-04', '2028-01-06'],
    ['every week on Mon, Wed', '2028-01-03', '2028-01-05'],
    ['every month', '2028-01-31', '2028-02-29'],
  ])('finds the generated next name for %s', (rule, date, next) => {
    expect(nextOccurrencePath(occurrence('Sample/Sample task.md', date, rule))).toBe(
      `Sample/Sample task ${next}.md`
    )
  })

  it('retains a date already in the title', () => {
    expect(
      nextOccurrencePath(
        occurrence(
          'Sample/Sample task 2028-01-04.md',
          '2028-01-04',
          'every day',
          'Sample task 2028-01-04'
        )
      )
    ).toBe('Sample/Sample task 2028-01-04 2028-01-05.md')
  })

  it('advances both date and due while naming the note from due', () => {
    const previous = {
      ...occurrence('Sample/Sample task.md', '2028-01-03'),
      date: dayjs('2028-01-01'),
    }
    const current = {
      ...occurrence('Sample/Sample task 2028-01-04.md', '2028-01-04'),
      date: dayjs('2028-01-02'),
    }
    expect(nextOccurrencePath(previous)).toBe(current.path)
    expect(previousOccurrencePath(current, [previous])).toBe(previous.path)
    expect(previousOccurrencePath({ ...current, date: dayjs('2028-01-03') }, [previous])).toBeNull()
  })

  it('uses completion for a forward step and verifies a previous occurrence from its own completion', () => {
    const previous = {
      ...occurrence('Sample/Sample task.md', '2028-01-01', 'every 3 days from completion'),
      completedAt: dayjs('2028-01-10'),
    }
    const current = occurrence(
      'Sample/Sample task 2028-01-13.md',
      '2028-01-13',
      previous.recurrence
    )
    expect(nextOccurrencePath(previous)).toBe(current.path)
    expect(previousOccurrencePath(current, [previous])).toBe(previous.path)
    expect(previousOccurrencePath(current, [{ ...previous, completedAt: null }])).toBe(
      previous.path
    )
  })

  it('uses the nearest matching series note when a completion date was not stored', () => {
    const current = occurrence(
      'Sample/Sample task 2028-01-13.md',
      '2028-01-13',
      'every 3 days from completion'
    )
    const older = occurrence('Sample/Older.md', '2028-01-01', current.recurrence, 'Sample task')
    const nearer = occurrence('Sample/Nearer.md', '2028-01-08', current.recurrence, 'Sample task')
    expect(previousOccurrencePath(current, [older, nearer])).toBe(nearer.path)
  })

  it('returns only a previous task that generates this exact path and date', () => {
    const current = occurrence('Sample/Sample task 2028-01-05.md', '2028-01-05')
    expect(
      previousOccurrencePath(current, [occurrence('Sample/Sample task.md', '2028-01-04')])
    ).toBe('Sample/Sample task.md')
    expect(
      previousOccurrencePath(current, [occurrence('Elsewhere/Sample task.md', '2028-01-04')])
    ).toBeNull()
    expect(
      previousOccurrencePath(current, [occurrence('Sample/Sample task.md', '2028-01-03')])
    ).toBeNull()
    expect(previousOccurrencePath(current, [])).toBeNull()
  })
})
