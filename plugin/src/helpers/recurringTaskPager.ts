import dayjs from 'dayjs'
import { AbeleConfig } from '@/services/AbeleConfig'
import { RecurrenceParser } from './RecurrenceParser'
import { getNewTaskPathFromString, getRecurrentTaskTitle } from './tasksUtils'

export interface RecurringOccurrence {
  path: string
  content: string
  recurrence: string | null
  date: dayjs.Dayjs | null
  due: dayjs.Dayjs | null
  completedAt: dayjs.Dayjs | null
}

const parser = new RecurrenceParser()

/** Task frontmatter keeps a calendar date unless a separate time is set. */
export function sameOccurrenceDay(a: dayjs.Dayjs | null, b: dayjs.Dayjs | null): boolean {
  return a === null || b === null ? a === b : a.format('YYYY-MM-DD') === b.format('YYYY-MM-DD')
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

/** Look up the actual generated file; creation may have added a numeric collision suffix. */
export function findNextOccurrencePath(
  current: RecurringOccurrence,
  candidates: RecurringOccurrence[]
): string | null {
  const generated = nextOccurrencePath(current)
  const next = nextOccurrenceDates(current)
  if (!generated || !next) return null
  const matches = candidates.filter(
    (candidate) =>
      candidate.path !== current.path &&
      occurrenceFolder(candidate.path) === occurrenceFolder(generated) &&
      candidate.recurrence === current.recurrence &&
      titleStem(candidate.content) === titleStem(current.content) &&
      matchesGeneratedPath(candidate.path, generated) &&
      sameOccurrenceDay(candidate.date, next.date) &&
      sameOccurrenceDay(candidate.due, next.due)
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
  let nearestUndatedCompletion: RecurringOccurrence | null = null
  for (const candidate of candidates) {
    if (!possiblePreviousOccurrence(current, candidate)) continue
    if (titleStem(candidate.content) !== titleStem(current.content)) continue
    if (parser.parse(candidate.recurrence || '')?.fromCompletion && !candidate.completedAt) {
      const candidateDate = candidate.due || candidate.date
      if (
        matchesGeneratedPath(
          current.path,
          getNewTaskPathFromString(
            getRecurrentTaskTitle(candidate.content, current.due || current.date || undefined)
          )
        ) &&
        (!nearestUndatedCompletion ||
          candidateDate?.isAfter(nearestUndatedCompletion.due || nearestUndatedCompletion.date))
      )
        nearestUndatedCompletion = candidate
      continue
    }
    const generated = nextOccurrencePath(candidate)
    if (!generated || !matchesGeneratedPath(current.path, generated)) continue
    return candidate.path
  }
  return nearestUndatedCompletion?.path ?? null
}
