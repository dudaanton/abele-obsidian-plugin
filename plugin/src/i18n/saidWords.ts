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
/**
 * Sentences kept in other areas that are thrown or stored in English, because a model reads them
 * too: what a tool refuses with, why a letter was not delivered, what an import left out.
 */
export const SAID_ELSEWHERE = [
  'screens.request.noScript',
  'screens.protocol.notFound',
  'settings.sync.presentation.ceb8c1fa2307911c',
  'area.taskNotFound',
  'chat.letterInterrupted',
  'chat.letterNode.closed',
  'chat.letterNode.empty',
  'chat.letterNode.offline',
  'chat.letterNode.separate',
  'chat.letterNode.stopped',
  'chat.letterNode.unaccepted',
  'chat.letterRefusal.closed',
  'chat.letterRefusal.cycle',
  'chat.letterRefusal.node',
  'chat.letterRefusal.self',
  'chat.letterRefusal.unknown',
  'chatTree.createFailed',
  'image.timeLimit.error',
  'node.error.requestMissing',
  'node.error.stale',
  'node.manager.contextUpdate',
  'node.manager.integrationContextUpdate',
  'node.manager.invalidCancel',
  'node.manager.invalidCommand',
  'node.manager.invalidIntegration',
  'node.manager.notSubmitted',
  'node.manager.permissionChanged',
  'requests.changedElsewhere',
  'requests.env.changedToo',
  'requests.file.environmentProblem',
  'requests.file.formUnsupported',
  'requests.file.headerProblem',
  'requests.file.methodProblem',
  'requests.file.pendingEdit',
  'requests.file.problem',
  'requests.file.secretChecked',
  'requests.file.secretPending',
  'requests.file.sensitiveUnavailable',
  'requests.import.bodyFile',
  'requests.import.multipart',
  'requests.import.scripts',
  'requests.import.valuesNotAdded',
  'requests.unfilledValue',
  'requests.valuesNotKept',
  'screens.savedKey.address',
  'screens.savedKey.changed',
  'screens.savedKey.chooseKey',
  'screens.savedKey.persistence',
  'screens.savedKey.publicHttp',
  'screens.savedKey.unreadable',
  'settings.mcp.headerKeyMissing',
  'streamB.nodeHistoryCannotRead',
] as const satisfies readonly MessageKey[]
/** Values that are sentences of their own. */
const NESTED = new Set(['reason', 'other', 'what', 'stage', 'source'])
const NUMBERS = new Set(['count', 'size', 'limit', 'status', 'seconds', 'present', 'known'])

/**
 * What a damaged file was found to have wrong inside. All of it means the same to a person, so
 * the exact words follow one shared sentence as its detail.
 */
export const DAMAGED: ReadonlySet<string> = new Set([
  'Too many or duplicate document parts',
  'Invalid document part path',
  'Invalid ZIP part size',
  'Inconsistent or duplicate ZIP parts',
  'Incomplete document archive',
  'Too many saved document parts',
  'Unsupported or invalid Office XML encoding',
  'Invalid relationship path',
  'XML contains a forbidden character',
  'Invalid XML entities',
  'Unsupported XML entities',
  'DOCTYPE and entities are not supported',
  'Malformed XML',
  'Malformed XML closing tag',
  'Malformed XML attributes',
  'Undefined XML attribute namespace',
  'Duplicate XML attribute',
  'Undefined XML namespace',
  'Multiple XML roots',
  'Overlapping XML edits',
  'No workbook relationship',
  'External workbook parts are not supported',
  'Unsupported sheet relationship',
  'Invalid worksheet',
  'Invalid, duplicate or out-of-order worksheet row',
  'Invalid shared formula group',
  'Invalid or duplicate worksheet cell',
  'Invalid shared string',
  'Too many merged ranges',
  'Invalid column widths',
  'Missing worksheet data',
  'Missing cell style record',
  'Missing font record',
  'Number format ID limit exceeded',
  'Invalid spreadsheet string surrogate',
  'No text run',
  'Invalid cell span',
  'Invalid vertical merge',
  'Canvas ink has an incompatible extension container',
  'Canvas lines has an incompatible extension container',
  'Invalid STL geometry',
  'Invalid 3MF XML',
  'Invalid 3MF number',
  'Invalid 3MF transform',
  'Invalid 3MF archive',
  'Invalid 3MF model',
  'Invalid 3MF colour',
  'Invalid 3MF material index',
  'Invalid 3MF component cycle',
  'Invalid 3MF object reference',
  'Invalid 3MF vertex reference',
])

interface Template {
  key: MessageKey
  names: string[]
  pattern: RegExp
  /** Its longest fixed words: a cheap test before the pattern. */
  mark: string
  weight: number
}

const translate = t as (key: MessageKey, params?: Record<string, string>) => string

interface Sentences {
  exact: Map<string, MessageKey>
  templates: Template[]
}

function collect(
  wholeAreas: string[],
  templateArea: string,
  extra: readonly string[] = []
): Sentences {
  const exact = new Map<string, MessageKey>()
  const templates: Template[] = []
  for (const [key, value] of Object.entries(english) as [MessageKey, unknown][]) {
    if (typeof value !== 'string') continue
    if (!value.includes('{')) {
      const ours = extra.includes(key) || wholeAreas.some((area) => key.startsWith(area))
      if (ours && !exact.has(value)) exact.set(value, key)
    } else if (key.startsWith(templateArea) || extra.includes(key)) {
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
  return { exact, templates }
}

function find({ exact, templates }: Sentences, text: string): string | undefined {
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

let said: Sentences | undefined
function known(text: string): string | undefined {
  if (DAMAGED.has(text)) return t('screens.said.damagedInside', { details: text })
  return find((said ??= collect(EXACT, SAID, SAID_ELSEWHERE)), text)
}

/**
 * The same lookup over the sentences of one area only, for text so short (`Added: …`) that
 * looking for it in every error would find it where it was not meant.
 */
export function sentencesOf(area: string): (text: string) => string | undefined {
  let own: Sentences | undefined
  return (text) => find((own ??= collect([area], area)), text)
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
