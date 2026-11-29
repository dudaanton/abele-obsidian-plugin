import dayjs from 'dayjs'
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

export function nextOccurrenceDates(task: RecurringOccurrence) {
  if (!task.recurrence || !parser.parse(task.recurrence) || (!task.due && !task.date)) return null
  const due = task.due ? parser.getNextDate(task.due, task.recurrence, task.completedAt) : null
  const date = task.date ? parser.getNextDate(task.date, task.recurrence, task.completedAt) : null
  if ((task.due && !due) || (task.date && !date)) return null
  return { due, date }
}

/** The same date and name that completing this note passes to createTask. */
export function nextOccurrencePath(task: RecurringOccurrence): string | null {
  const next = nextOccurrenceDates(task)
  if (!next) return null
  return getNewTaskPathFromString(getRecurrentTaskTitle(task.content, next.due || next.date))
}

/** Verify the forward step; when completion is absent, use the nearest dated note in the series. */
export function previousOccurrencePath(
  current: RecurringOccurrence,
  candidates: RecurringOccurrence[]
): string | null {
  const folder = current.path.slice(0, current.path.lastIndexOf('/') + 1)
  let nearestUndatedCompletion: RecurringOccurrence | null = null
  for (const candidate of candidates) {
    if (candidate.path === current.path || !candidate.path.startsWith(folder)) continue
    if (candidate.recurrence !== current.recurrence) continue
    if (parser.parse(candidate.recurrence || '')?.fromCompletion && !candidate.completedAt) {
      const currentDate = current.due || current.date
      const candidateDate = candidate.due || candidate.date
      if (
        currentDate &&
        candidateDate?.isBefore(currentDate) &&
        getNewTaskPathFromString(getRecurrentTaskTitle(candidate.content, currentDate)) ===
          current.path &&
        (!nearestUndatedCompletion ||
          candidateDate.isAfter(nearestUndatedCompletion.due || nearestUndatedCompletion.date))
      )
        nearestUndatedCompletion = candidate
      continue
    }
    const next = nextOccurrenceDates(candidate)
    if (!next || nextOccurrencePath(candidate) !== current.path) continue
    if (next.date?.valueOf() !== current.date?.valueOf()) continue
    if (next.due?.valueOf() !== current.due?.valueOf()) continue
    return candidate.path
  }
  return nearestUndatedCompletion?.path ?? null
}
