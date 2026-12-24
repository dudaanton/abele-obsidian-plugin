import { english } from './catalogs'
import { currentLocale, t } from './index'
import { presentUiError } from './streamBErrors'
import type { MessageKey } from './types'

/**
 * Errors are thrown, compared, stored and read by agents in English. A screen that shows one
 * finds its sentence here, by the English text itself, so nothing that recognises an error by
 * its message has to know about languages. Text that is not in the catalog stays as it was said.
 */

const SAID = 'screens.said.'
/** Areas whose whole sentences may also arrive as stored text. */
const EXACT = [SAID, 'settings.sync.presentation.', 'streamBError.']
/** Sentences with values in them kept in other areas. */
const TEMPLATES = ['screens.request.noScript', 'settings.sync.presentation.ceb8c1fa2307911c']
/** Values that are sentences of their own. */
const NESTED = new Set(['reason', 'other', 'what', 'stage'])
const NUMBERS = new Set(['count', 'size', 'limit', 'status', 'seconds', 'present', 'known'])

interface Template {
  key: MessageKey
  names: string[]
  pattern: RegExp
  /** Its longest fixed words: a cheap test before the pattern. */
  mark: string
  weight: number
}

const translate = t as (key: MessageKey, params?: Record<string, string>) => string

let index: { exact: Map<string, MessageKey>; templates: Template[] } | undefined
function sentences() {
  if (index) return index
  const exact = new Map<string, MessageKey>()
  const templates: Template[] = []
  for (const [key, value] of Object.entries(english) as [MessageKey, unknown][]) {
    if (typeof value !== 'string') continue
    if (!value.includes('{')) {
      if (EXACT.some((area) => key.startsWith(area)) && !exact.has(value)) exact.set(value, key)
    } else if (key.startsWith(SAID) || TEMPLATES.includes(key)) {
      const names: string[] = []
      const parts = value.split(/\{\w+\}/)
      const source = value.replace(/\{(\w+)\}|[.*+?^$()|[\]\\/]/g, (found, name?: string) => {
        if (!name) return '\\' + found
        names.push(name)
        return NUMBERS.has(name) ? '([\\d?]+)' : name === 'code' ? '([^\\s()]+)' : '([^]+?)'
      })
      templates.push({
        key,
        names,
        pattern: new RegExp(`^${source}$`),
        mark: parts.reduce((longest, part) => (part.length > longest.length ? part : longest)),
        weight: parts.join('').length,
      })
    }
  }
  // The more a template says itself, the surer it is.
  templates.sort((a, b) => b.weight - a.weight)
  return (index = { exact, templates })
}

function known(text: string): string | undefined {
  const { exact, templates } = sentences()
  const key = exact.get(text)
  if (key) return translate(key)
  for (const template of templates) {
    if (!text.includes(template.mark)) continue
    const found = template.pattern.exec(text)
    if (!found) continue
    return translate(
      template.key,
      Object.fromEntries(
        template.names.map((name, i) => [
          name,
          NESTED.has(name) ? saidWords(found[i + 1]) : found[i + 1],
        ])
      )
    )
  }
  return undefined
}

/** An error's English text in the interface language, or as it is when it is not one of ours. */
export function saidWords(text: string): string {
  if (!text || currentLocale().language === 'en') return text
  const whole = known(text.trim())
  if (whole !== undefined) return whole
  // `Sample.md: The local file changed…`, `Error: …`: what comes before the reason stays.
  for (let at = text.indexOf(': '); at > 0; at = text.indexOf(': ', at + 2)) {
    const tail = known(text.slice(at + 2).trim())
    if (tail === undefined) continue
    const head = text.slice(0, at)
    return /^\w*Error$/.test(head) ? tail : `${known(head) ?? head}: ${tail}`
  }
  return text
}

/** What an error says to the person reading the screen. */
export const errorWords = (error: unknown): string => saidWords(presentUiError(error))
