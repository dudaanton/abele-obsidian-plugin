import { currentLocale, formatNumber } from './index'

/** The interface language for `toLocale*String`; English keeps the device's own formats. */
export const displayLocale = (): string | undefined =>
  currentLocale().language === 'en' ? undefined : currentLocale().format

/** A whole count with the interface language's grouping. */
export const displayCount = (value: number): string =>
  formatNumber(value, currentLocale().format, {})
