import type dayjs from 'dayjs'
import { applyTimeToDate, parseDateOrNull, parseDateTimeOrNull } from './datesHelper'

export interface TaskDates {
  date: dayjs.Dayjs | null
  dateTime: dayjs.Dayjs | null
  due: dayjs.Dayjs | null
  dueTime: dayjs.Dayjs | null
}

/** `2028-03-01T09:30`, as a date property with a time is stored: the time inside it. */
function timeWithin(date: unknown): string | null {
  return typeof date === 'string'
    ? (/^\s*\d{4}-\d{2}-\d{2}[T ](\d{2}:\d{2})/.exec(date)?.[1] ?? null)
    : null
}

/** The dates of a task note. A time has its own property, or stands inside the date itself. */
export function readTaskDates(frontmatter: Record<string, any>): TaskDates {
  const read = (date: any, time: any) => {
    const day = parseDateOrNull(date)
    const inside = time ? null : timeWithin(date)
    const at = inside
      ? parseDateTimeOrNull(day?.format('YYYY-MM-DD'), inside)
      : parseDateTimeOrNull(date, time)
    return [applyTimeToDate(day, at), at] as const
  }
  const [date, dateTime] = read(frontmatter.date, frontmatter.dateTime)
  const [due, dueTime] = read(frontmatter.due, frontmatter.dueTime)
  return { date, dateTime, due, dueTime }
}
