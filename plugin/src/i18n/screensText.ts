import type { Dayjs } from 'dayjs'
import { currentLocale, dateFormatter, formatNumber } from './index'

/** The interface language for `toLocale*String`; English keeps the device's own formats. */
export const displayLocale = (): string | undefined =>
  currentLocale().language === 'en' ? undefined : currentLocale().format

/** A whole count with the interface language's grouping. */
export const displayCount = (value: number): string =>
  formatNumber(value, currentLocale().format, {})

/** A day with its weekday, as the interface language writes it. */
export const displayWeekDate = (value: Dayjs): string =>
  currentLocale().language === 'en'
    ? value.format('ddd D MMMM YYYY')
    : dateFormatter(currentLocale().format, {
        weekday: 'short',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      }).format(value.toDate())
