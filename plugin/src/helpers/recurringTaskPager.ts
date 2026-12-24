import dayjs from 'dayjs'
import { groupEntries } from '@/properties/groups'
import { AbeleConfig } from '@/services/AbeleConfig'
import { RecurrenceParser } from './RecurrenceParser'
import type { TaskDates } from './taskDates'
import { getNewTaskPathFromString, getRecurrentTaskTitle } from './tasksUtils'

export interface RecurringOccurrence {
  path: string
  content: string
  recurrence: string | null
  date: dayjs.Dayjs | null
  due: dayjs.Dayjs | null
  completedAt: dayjs.Dayjs | null
  created?: dayjs.Dayjs | null
  /** Its `seriesMark`. */
  series?: string
}

const parser = new RecurrenceParser()

/** Task frontmatter keeps a calendar date unless a separate time is set. */
export function sameOccurrenceDay(a: dayjs.Dayjs | null, b: dayjs.Dayjs | null): boolean {
  return a === null || b === null ? a === b : a.format('YYYY-MM-DD') === b.format('YYYY-MM-DD')
}

/** What an occurrence takes from the one before it and tells two series of one title apart. */
export const seriesMark = (times: Pick<TaskDates, 'dateTime' | 'dueTime'>, groups: unknown) =>
  JSON.stringify([
    times.dateTime?.format('HH:mm') ?? null,
    times.dueTime?.format('HH:mm') ?? null,
    groupEntries(groups),
  ])

type SeriesOf = Pick<RecurringOccurrence, 'created' | 'series'>

/** Whether two tasks of one title and rule look to be of one series. */
export function sameSeries(a: SeriesOf, b: SeriesOf): boolean {
  // The day a task was created goes from one occurrence to the next.
  return (
    (!a.created || !b.created || sameOccurrenceDay(a.created, b.created)) && a.series === b.series
  )
}

export function matchesGeneratedPath(actual: string, generated: string): boolean {
  if (actual === generated) return true
  if (!generated.endsWith('.md')) return false
  const stem = generated.slice(0, -3)
  return actual.startsWith(stem) && /^ \([1-9]\d*\)\.md$/.test(actual.slice(stem.length))
}

export const titleStem = (content: string) =>
  content
    .split('\n')
    .find((line) => line.trim())
    ?.replace(/- \[x\]/gi, '- [ ]')
    .trim() ?? ''
export const occurrenceFolder = (path: string) => path.slice(0, path.lastIndexOf('/') + 1)

export function possiblePreviousOccurrence(
  current: RecurringOccurrence,
  candidate: RecurringOccurrence
): boolean {
  if (candidate.path === current.path || candidate.recurrence !== current.recurrence) return false
  const fromCompletion = !!parser.parse(candidate.recurrence || '')?.fromCompletion
  if (fromCompletion && !candidate.completedAt) {
    const currentDate = current.due || current.date
    const candidateDate = candidate.due || candidate.date
    return !!currentDate && !!candidateDate && candidateDate.isBefore(currentDate, 'day')
  }
  const next = nextOccurrenceDates(candidate)
  return (
    !!next && sameOccurrenceDay(next.date, current.date) && sameOccurrenceDay(next.due, current.due)
  )
}

export function nextOccurrenceDates(task: RecurringOccurrence) {
  if (!task.recurrence || !parser.parse(task.recurrence) || (!task.due && !task.date)) return null
  const due = task.due ? parser.getNextDate(task.due, task.recurrence, task.completedAt) : null
  const date = task.date ? parser.getNextDate(task.date, task.recurrence, task.completedAt) : null
  if ((task.due && !due) || (task.date && !date)) return null
  return { due, date }
}

/** The same date and name that completing this note passes to createTask. */
export function nextOccurrencePath(task: RecurringOccurrence): string | null {
  if (typeof AbeleConfig.getInstance().tasksFolder !== 'string' || !task.content?.trim())
    return null
  const next = nextOccurrenceDates(task)
  if (!next) return null
  return getNewTaskPathFromString(getRecurrentTaskTitle(task.content, next.due || next.date))
}

/** Whether `next` is what completing `task` makes, as far as its name, title, rule and dates say. */
function leadsTo(task: RecurringOccurrence, next: RecurringOccurrence): boolean {
  if (task.path === next.path || task.recurrence !== next.recurrence) return false
  if (titleStem(task.content) !== titleStem(next.content)) return false
  const dates = nextOccurrenceDates(task)
  if (
    !dates ||
    !sameOccurrenceDay(dates.date, next.date) ||
    !sameOccurrenceDay(dates.due, next.due)
  )
    return false
  const generated = nextOccurrencePath(task)
  return !!generated && matchesGeneratedPath(next.path, generated)
}

/**
 * Those of `matches` in the current task's own series. Where there are none, as when a group or a
 * time was changed since, those that no other task beside it accounts for by its own series.
 */
function ownSeries(
  current: RecurringOccurrence,
  matches: RecurringOccurrence[],
  candidates: RecurringOccurrence[],
  leads: (match: RecurringOccurrence, other: RecurringOccurrence) => boolean
): RecurringOccurrence[] {
  const own = matches.filter((match) => sameSeries(match, current))
  if (own.length) return own
  return matches.filter(
    (match) =>
      !candidates.some(
        (other) => other.path !== current.path && sameSeries(match, other) && leads(match, other)
      )
  )
}

/** Whether a task stands beside this one: due the same days, or with the same days after it. */
export function besideOccurrence(
  current: RecurringOccurrence,
  next: ReturnType<typeof nextOccurrenceDates>,
  candidate: RecurringOccurrence
): boolean {
  const same = (a: Pick<TaskDates, 'date' | 'due'>, b: Pick<TaskDates, 'date' | 'due'>) =>
    sameOccurrenceDay(a.date, b.date) && sameOccurrenceDay(a.due, b.due)
  if (same(candidate, current)) return true
  const other = next && nextOccurrenceDates(candidate)
  return !!other && same(other, next)
}

/**
 * Look up the actual generated file; creation may have added a numeric collision suffix. The
 * candidates include the tasks beside the current one, which may be of another series.
 */
export function findNextOccurrencePath(
  current: RecurringOccurrence,
  candidates: RecurringOccurrence[]
): string | null {
  const generated = nextOccurrencePath(current)
  const next = nextOccurrenceDates(current)
  if (!generated || !next) return null
  const generatedLike = candidates.filter(
    (candidate) =>
      candidate.path !== current.path &&
      occurrenceFolder(candidate.path) === occurrenceFolder(generated) &&
      candidate.recurrence === current.recurrence &&
      titleStem(candidate.content) === titleStem(current.content) &&
      matchesGeneratedPath(candidate.path, generated) &&
      sameOccurrenceDay(candidate.date, next.date) &&
      sameOccurrenceDay(candidate.due, next.due)
  )
  const matches = ownSeries(current, generatedLike, candidates, (match, other) =>
    leadsTo(other, match)
  )
  matches.sort((a, b) => {
    if (a.path === generated) return -1
    if (b.path === generated) return 1
    return a.path.localeCompare(b.path, undefined, { numeric: true })
  })
  return matches[0]?.path ?? null
}

/** Verify the forward step; when completion is absent, use the nearest dated note in the series. */
export function previousOccurrencePath(
  current: RecurringOccurrence,
  candidates: RecurringOccurrence[]
): string | null {
  if (typeof AbeleConfig.getInstance().tasksFolder !== 'string' || !current.content?.trim())
    return null
  /** A task to be counted from its completion, with none stored: any earlier one may be it. */
  const undated = (task: RecurringOccurrence) =>
    !!parser.parse(task.recurrence || '')?.fromCompletion && !task.completedAt
  const matches = candidates.filter((candidate) => {
    if (!possiblePreviousOccurrence(current, candidate)) return false
    if (titleStem(candidate.content) !== titleStem(current.content)) return false
    const generated = undated(candidate)
      ? getNewTaskPathFromString(
          getRecurrentTaskTitle(candidate.content, current.due || current.date || undefined)
        )
      : nextOccurrencePath(candidate)
    return !!generated && matchesGeneratedPath(current.path, generated)
  })
  let nearestUndatedCompletion: RecurringOccurrence | null = null
  for (const candidate of ownSeries(current, matches, candidates, leadsTo)) {
    if (!undated(candidate)) return candidate.path
    if (
      !nearestUndatedCompletion ||
      (candidate.due || candidate.date)?.isAfter(
        nearestUndatedCompletion.due || nearestUndatedCompletion.date
      )
    )
      nearestUndatedCompletion = candidate
  }
  return nearestUndatedCompletion?.path ?? null
}
