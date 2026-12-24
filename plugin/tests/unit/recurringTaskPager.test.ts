import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import dayjs from 'dayjs'
import {
  besideOccurrence,
  findNextOccurrencePath,
  nextOccurrenceDates,
  nextOccurrencePath,
  possiblePreviousOccurrence,
  previousOccurrencePath,
  seriesMark,
} from '@/helpers/recurringTaskPager'
import { readTaskDates } from '@/helpers/taskDates'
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
  it('omits navigation when its folder or title is unavailable', () => {
    const first = occurrence('Sample/Sample task.md', '2028-01-04')
    const next = occurrence('Sample/Sample task 2028-01-05.md', '2028-01-05')
    AbeleConfig.getInstance().tasksFolder = undefined as unknown as string
    expect(nextOccurrencePath(first)).toBeNull()
    expect(findNextOccurrencePath(first, [next])).toBeNull()
    expect(previousOccurrencePath(next, [first])).toBeNull()
    AbeleConfig.getInstance().tasksFolder = 'Sample'
    expect(nextOccurrencePath({ ...first, content: '' })).toBeNull()
  })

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
      previousOccurrencePath(current, [
        occurrence('Elsewhere/Sample task.md', '2028-01-04', 'every day', 'Other task'),
      ])
    ).toBeNull()
    expect(
      previousOccurrencePath(current, [occurrence('Sample/Sample task.md', '2028-01-03')])
    ).toBeNull()
    expect(previousOccurrencePath(current, [])).toBeNull()
  })

  it('finds a predecessor completed before its scheduled date', () => {
    const previous = {
      ...occurrence('Sample/Sample task.md', '2028-01-20', 'every 3 days from completion'),
      completedAt: dayjs('2028-01-01'),
    }
    const current = occurrence(
      'Sample/Sample task 2028-01-04.md',
      '2028-01-04',
      previous.recurrence
    )
    expect(possiblePreviousOccurrence(current, previous)).toBe(true)
    expect(previousOccurrencePath(current, [previous])).toBe(previous.path)
  })

  it('matches a generated last-weekday date after frontmatter stores only its calendar day', () => {
    const previous = occurrence('Sample/Sample task.md', '2027-12-31', 'every last Friday')
    const current = occurrence(
      'Sample/Sample task 2028-01-28.md',
      '2028-01-28',
      previous.recurrence
    )
    expect(previousOccurrencePath(current, [previous])).toBe(previous.path)
  })

  it('navigates the collision-suffixed occurrence and ignores an unrelated unsuffixed file', () => {
    const first = occurrence('Sample/Sample task.md', '2028-01-04')
    const unrelated = occurrence(
      'Sample/Sample task 2028-01-05.md',
      '2028-01-05',
      'every week',
      'Other task'
    )
    const generated = occurrence('Sample/Sample task 2028-01-05 (1).md', '2028-01-05')
    expect(findNextOccurrencePath(first, [unrelated, generated])).toBe(generated.path)
    expect(findNextOccurrencePath(first, [unrelated])).toBeNull()
    expect(
      findNextOccurrencePath(first, [{ ...unrelated, recurrence: first.recurrence }])
    ).toBeNull()
    expect(
      findNextOccurrencePath(first, [
        {
          ...unrelated,
          recurrence: first.recurrence,
          content: first.content,
          due: dayjs('2028-01-06'),
        },
      ])
    ).toBeNull()
    expect(previousOccurrencePath(generated, [first])).toBe(first.path)
  })

  describe('two series of one title and dates', () => {
    const garden = { groups: '[[Garden]]' }
    const balcony = { groups: ['[[Balcony]]'] }
    const of = (path: string, due: string, props: Record<string, unknown>) => ({
      ...occurrence(path, due),
      series: seriesMark(readTaskDates(props), props.groups),
    })
    const first = of('Sample/Sample task.md', '2028-01-04', garden)
    const second = of('Sample/Sample task (1).md', '2028-01-04', balcony)
    const afterFirst = of('Sample/Sample task 2028-01-05.md', '2028-01-05', garden)
    const afterSecond = of('Sample/Sample task 2028-01-05 (1).md', '2028-01-05', balcony)

    it('each lead to their own next and previous task', () => {
      expect(findNextOccurrencePath(first, [second, afterFirst, afterSecond])).toBe(afterFirst.path)
      expect(findNextOccurrencePath(second, [first, afterFirst, afterSecond])).toBe(
        afterSecond.path
      )
      for (const order of [
        [first, second],
        [second, first],
      ]) {
        expect(previousOccurrencePath(afterFirst, [...order, afterSecond])).toBe(first.path)
        expect(previousOccurrencePath(afterSecond, [...order, afterFirst])).toBe(second.path)
      }
    })

    it('do not lead to the task of the other when their own is not there', () => {
      expect(findNextOccurrencePath(second, [first, afterFirst])).toBeNull()
      expect(previousOccurrencePath(afterSecond, [first, afterFirst])).toBeNull()
    })

    it('are told apart by the time and the day of creation too', () => {
      const early = {
        ...of('Sample/Sample task.md', '2028-01-04', {}),
        created: dayjs('2028-01-01'),
      }
      const late = { ...early, path: 'Sample/Sample task (1).md', created: dayjs('2028-01-02') }
      const next = { ...afterFirst, series: early.series, created: late.created }
      expect(findNextOccurrencePath(early, [late, next])).toBeNull()
      expect(findNextOccurrencePath(late, [early, next])).toBe(next.path)
      const timed = { ...first, series: seriesMark({ dateTime: null, dueTime: dayjs() }, null) }
      expect(timed.series).not.toBe(early.series)
    })

    it('still lead on when the group of one task was changed since', () => {
      const regrouped = { ...afterFirst, series: 'Sample other' }
      expect(findNextOccurrencePath(first, [regrouped])).toBe(regrouped.path)
      expect(previousOccurrencePath(regrouped, [first])).toBe(first.path)
      // One of the same group that could not have made this name does not stand in the way.
      const renamed = {
        ...first,
        path: 'Sample/Other.md',
        series: regrouped.series,
        due: dayjs('2028-01-01'),
      }
      expect(previousOccurrencePath(regrouped, [renamed, first])).toBe(first.path)
    })
  })

  describe('two series counted from completion, one task of which was reopened', () => {
    const rule = 'every 3 days from completion'
    const of = (path: string, due: string, series: string, completedAt: string | null = null) => ({
      ...occurrence(path, due, rule),
      series,
      completedAt: completedAt ? dayjs(completedAt) : null,
    })
    const reopened = of('Sample/Sample task.md', '2028-01-01', 'Garden')
    const balcony = of('Sample/Sample task 2028-01-13 (1).md', '2028-01-13', 'Balcony')

    it('do not lead back to the other series, whose own next task is there', () => {
      const next = of('Sample/Sample task 2028-01-13.md', '2028-01-13', 'Garden')
      expect(previousOccurrencePath(next, [reopened, balcony])).toBe(reopened.path)
      expect(previousOccurrencePath(balcony, [reopened, next])).toBeNull()
    })

    it('do not lead back to the other series when its next task is of an earlier day', () => {
      const next = of('Sample/Sample task 2028-01-10.md', '2028-01-10', 'Garden', '2028-01-20')
      expect(previousOccurrencePath(balcony, [reopened, next])).toBeNull()
      expect(besideOccurrence(balcony, nextOccurrenceDates(balcony), next)).toBe(true)
    })

    it('do not lead back to an open task that follows another of the other series', () => {
      const next = of('Sample/Sample task 2028-01-10.md', '2028-01-10', 'Garden')
      expect(previousOccurrencePath(balcony, [reopened, next])).toBeNull()
      expect(previousOccurrencePath(balcony, [next, reopened])).toBeNull()
      expect(previousOccurrencePath(next, [reopened, balcony])).toBe(reopened.path)
      expect(findNextOccurrencePath(next, [reopened, balcony])).toBeNull()
    })

    it('do not lead on to the next task of a reopened one of the other series', () => {
      const current = of('Sample/Other.md', '2028-01-05', 'Balcony', '2028-01-10')
      const next = of('Sample/Sample task 2028-01-13.md', '2028-01-13', 'Garden')
      expect(findNextOccurrencePath(current, [reopened, next])).toBeNull()
      expect(findNextOccurrencePath(current, [next])).toBe(next.path)
    })

    it('still lead back from a task whose group was changed, with later ones after it', () => {
      const later = of('Sample/Sample task 2028-01-16.md', '2028-01-16', 'Garden')
      expect(previousOccurrencePath(balcony, [reopened, later])).toBe(reopened.path)
    })
  })

  it('keeps a root-level series separate from nested folders', () => {
    const first = occurrence('Sample task.md', '2028-01-04')
    const nested = occurrence('Archive/Sample task 2028-01-05.md', '2028-01-05')
    expect(findNextOccurrencePath(first, [nested])).toBeNull()
    expect(previousOccurrencePath(nested, [first])).toBeNull()
  })

  it('recognizes a generated successor after checked boxes are reset', () => {
    const first = occurrence(
      'Sample/Sample action.md',
      '2028-01-04',
      'every day',
      '- [x] Sample action'
    )
    const path = nextOccurrencePath(first)!
    const next = occurrence(path, '2028-01-05', 'every day', '- [ ] Sample action')
    expect(findNextOccurrencePath(first, [next])).toBe(path)
    expect(previousOccurrencePath(next, [first])).toBe(first.path)
  })

  it('finds a generated successor in the configured tasks folder', () => {
    const first = occurrence('Projects/Sample task.md', '2028-01-04')
    const next = occurrence('Sample/Sample task 2028-01-05.md', '2028-01-05')
    expect(nextOccurrencePath(first)).toBe(next.path)
    expect(findNextOccurrencePath(first, [next])).toBe(next.path)
    expect(previousOccurrencePath(next, [first])).toBe(first.path)
  })
})
