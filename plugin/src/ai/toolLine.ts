import { PRIVATE_FIELD, webAddress } from './toolWebPage'
import type { ChatMessage } from './types'
import { t } from '@/i18n'
import { hostRunLabel, isNodeCommandDisplay } from './tools/node/hostRunControls'
import { extractResultPath, toolFilePaths, toolPathArgument } from './toolFiles'
import { saidWords } from '@/i18n/saidWords'
import { diffLineCounts } from '@/components/diffModel'
import { isRequestCredentialHeader } from '@/secrets/credentialHeaders'
import { HostRunSchema } from '@abele/node-protocol'
export { extractResultPath } from './toolFiles'

/**
 * What a tool call shows of itself in a chat, as text.
 *
 * Here rather than in the message component because finding words in a chat has to look at the
 * same text the message draws: a word found in a result the message does not show, or missed in
 * one it does, is a count that does not match the screen.
 */

/** How much of a tool's result the message shows under its details. */
export const TOOL_RESULT_MAX_LENGTH = 1000
export const terminalText = (text: string): string =>
  text.replace(new RegExp(`${String.fromCharCode(27)}\\[[0-?]*[ -/]*[@-~]`, 'g'), '')

export function collapsedToolLabel(message: ChatMessage): string {
  return isNodeCommandDisplay(message)
    ? t(hostRunLabel(message))
    : readableToolName(message.toolName)
}

/** MCP identifiers stay in details; the action line uses the server and action as words. */
export function readableToolName(name?: string): string {
  if (name === 'compact_context') return t('chat.compactContextTool')
  if (name === 'rename_chat') return t('settings.metadata.renameChat')
  if (name === 'set_file_trigger') return t('settings.metadata.setFileTrigger')
  if (name === 'manage_file_triggers') return t('settings.metadata.manageFileTriggers')
  if (name === 'list_chats') return t('settings.metadata.listChats')
  if (name === 'send_message_to_chat') return t('settings.metadata.sendMessageToChat')
  if (!name) return ''
  if (name === 'mv') return t('streamB.moveFile.f83e6d')
  if (name === 'rm') return t('streamB.deleteFile.28e18d')
  if (name === 'cp') return t('streamB.copyFile.b60f1c')
  if (name === 'ls') return t('streamB.listFiles')
  const words = (value: string) => value.replace(/[_-]+/g, ' ').trim()
  const capital = (value: string) => value.charAt(0).toUpperCase() + value.slice(1)
  const match = /^mcp__(.+?)__(.+)$/.exec(name)
  if (!match) return capital(words(name))
  const server = match[1].replace(/^abele_/, '')
  const action = server === 'debugger' ? match[2].replace(/^debug_/, '') : match[2]
  return `${capital(words(server))}: ${words(action)}`
}

export const truncate = (s: string, max: number): string =>
  s.length > max ? s.slice(0, max) + '…' : s

/** Display argv without losing empty arguments, spaces or shell metacharacters. */
export function commandText(params?: Record<string, unknown>): string | undefined {
  if (typeof params?.command === 'string') return params.command
  if (!Array.isArray(params?.argv) || !params.argv.every((arg) => typeof arg === 'string')) return
  return params.argv
    .map((arg: string) => (/^[\w./:=+-]+$/.test(arg) ? arg : `'${arg.replace(/'/g, "'\\''")}'`))
    .join(' ')
}

/** The short thing after the tool's name on its line: the file, the address, the query. */
export function toolSummary(
  message: Pick<
    ChatMessage,
    'toolName' | 'toolParams' | 'toolResult' | 'toolTitle' | 'toolPath' | 'toolPaths'
  >
): string {
  const paths = toolFilePaths(message)
  if (paths.length) return paths.join(' ')
  const said = paramsSummary(message)
  if (said || !message.toolTitle) return said
  // Another agent's own words for the call, without the name the line already starts with.
  const title = message.toolTitle.trim()
  const name = message.toolName ?? ''
  const rest =
    name && title.toLowerCase().startsWith(name.toLowerCase() + ' ')
      ? title.slice(name.length + 1)
      : title.toLowerCase() === name.toLowerCase()
        ? ''
        : title
  return truncate(rest.replace(/\s+/g, ' '), 160)
}

function paramsSummary(message: Pick<ChatMessage, 'toolName' | 'toolParams' | 'toolResult'>) {
  const name = message.toolName
  const p = message.toolParams
  // For apply_template, show created file path once available
  if (name === 'apply_template') {
    return extractResultPath(message.toolResult) || String(p?.path || '')
  }
  if (!p) return ''
  if (name === 'compact_context' && typeof p.keep === 'string') return truncate(p.keep.trim(), 160)
  if (name === 'rename_chat' && typeof p.title === 'string') return truncate(p.title, 160)
  if (p.file_path) return truncate(String(p.file_path), 160)
  const command = commandText(p)
  if (command !== undefined) return truncate(command.replace(/\s+/g, ' '), 160)
  if (p.description) return truncate(String(p.description), 160)
  if (p.pattern) return truncate(String(p.pattern), 160)
  if (p.path) return String(p.path)
  if (p.from && p.to) return `${p.from} → ${p.to}`
  if (p.url) return String(p.url)
  if (p.query) return String(p.query)
  if (p.name) return String(p.name)
  return ''
}

/** The parameters as the details under a tool call print them. */
export const toolParamsText = (params: Record<string, unknown>): string =>
  JSON.stringify(params, null, 2)

const firstLine = (text: string) => terminalText(text).trim().split(/\r?\n/, 1)[0]

// Match only sensitive names, so an ordinary option cannot consume the next flag.
const sensitiveArgument = new RegExp(
  `((?<![\\w-])(?=[\\w-]*(?:${PRIVATE_FIELD.source}))(?:(?:--[\\w-]+)(?:=|\\s+)|[\\w-]+=))(?:"(?:\\\\.|[^"\\\\])*(?:"|$)|'[^']*(?:'|$)|[^\\s"';&|]+)`,
  'gi'
)

function hideInlineSecrets(text: string): string {
  const headers = [...text.matchAll(/\b([\w-]+)\s*:/g)]
    .map((match) => match[1])
    .filter(isRequestCredentialHeader)
  if (headers.length) {
    const header = new RegExp(
      `\\b(${headers.join('|')})\\s*:\\s*(?:"(?:\\\\.|[^"\\\\])*(?:"|$)|'[^']*(?:'|$)|(?:\\\\.|[^\\\\'"\\r\\n])+)`,
      'gi'
    )
    text = text.replace(header, '$1: <hidden>')
  }
  return text
    .replace(
      /(["'])(--[\w-]+|[\w-]+)=(?:\\.|(?!\1)[^\\])*(?:\1|$)/g,
      (argument, quote: string, key: string) =>
        PRIVATE_FIELD.test(key) ? `${quote}${key}=<hidden>${quote}` : argument
    )
    .replace(/\b(https?:\/\/)[^\s/@]+@/gi, '$1')
    .replace(sensitiveArgument, '$1<hidden>')
    .replace(/([?&#])([\w%-]+)=([^\s&#'"]*)/g, (pair, separator: string, key: string) => {
      const decoded = new URLSearchParams(`${key}=`).keys().next().value ?? key
      return PRIVATE_FIELD.test(decoded) ? `${separator}${key}=<hidden>` : pair
    })
}
const shortText = (value: unknown): string =>
  typeof value === 'string' ? truncate(hideInlineSecrets(firstLine(value.slice(0, 8192))), 200) : ''
const firstText = (...values: unknown[]): string => values.map(shortText).find(Boolean) ?? ''

function smallResult(result?: string): Record<string, unknown> {
  if (!result || result.length > 2048 || !result.startsWith('{')) return {}
  try {
    return JSON.parse(result) as Record<string, unknown>
  } catch {
    return {}
  }
}

export function structuredFailureLabel(result: string): string | undefined {
  if (!/^[{["]/.test(result.trimStart())) return
  const code = smallResult(result.trimStart()).code
  if (
    typeof code === 'string' &&
    ['unauthorized', 'forbidden', 'permission_denied', 'access_denied'].includes(code)
  )
    return t('screens.serverDelete.forbidden')
  if (code === 'outcome_unknown') return t('streamC.165b25262bb6405a')
  return t('streamB.failed.5d28a9')
}

export function toolFailureReason(result = ''): string {
  return structuredFailureLabel(result) ?? shortText(saidWords(result.slice(0, 512)))
}

function previewCommand(params: Record<string, unknown>): string {
  const command = params.command ?? params.cmd
  if (typeof command === 'string') {
    return oneLineCommand(hideInlineSecrets(terminalText(command.slice(0, 8192))))
  }
  if (Array.isArray(params.argv) && params.argv.every((arg) => typeof arg === 'string')) {
    let hideNext = false
    const argv = params.argv.map((arg: string) => {
      if (hideNext) {
        hideNext = false
        return '<hidden>'
      }
      const option = /^(--[\w-]+|[\w-]+)(=|$)/.exec(arg)
      hideNext = !!option && arg.startsWith('--') && !option[2] && PRIVATE_FIELD.test(option[1])
      const header = /^([\w-]+):/.exec(arg)
      if (header && isRequestCredentialHeader(header[1])) return `${header[1]}: <hidden>`
      return option?.[2] && PRIVATE_FIELD.test(option[1])
        ? `${option[1]}=<hidden>`
        : hideInlineSecrets(arg)
    })
    return oneLineCommand(commandText({ argv }) ?? '')
  }
  return ''
}

const oneLineCommand = (command: string) =>
  truncate(command.replace(/\s*\r?\n\s*/g, ' ').trim(), 8192)

export function toolPurpose(p: Record<string, unknown> = {}) {
  return firstText(p.description, p.purpose, p._purpose, p.justification, p.reason)
}

export function foldedToolLine(message: ChatMessage) {
  const name = message.toolName ?? ''
  const p = message.toolParams ?? {}
  const result = () => smallResult(message.toolResult)
  let text = ''
  let tooltip = ''
  let detail = ''
  let url: string | undefined
  let paths: string[] = []
  const move = /^(node_)?mv$/.test(name)
  if (name === 'eval_js') {
    text = firstText(p.purpose, p.description)
  } else if (
    ['host_write', 'host_edit', 'host_read'].includes(name) &&
    !message.toolPaths?.length &&
    typeof p.path === 'string'
  ) {
    text = firstText(p.path)
  } else if (
    typeof p.command === 'string' ||
    typeof p.cmd === 'string' ||
    Array.isArray(p.argv) ||
    /^(script_|manage_background_tasks$)|command|bash|shell|exec|(^|_)run(_|$)/i.test(name)
  ) {
    const command = previewCommand(p)
    text = toolPurpose(p)
    if (text) tooltip = name.startsWith('script_') ? readableToolName(name.slice(7)) : command
    else
      text =
        command ||
        firstText(p.script, p.task_id, p.name, p.action) ||
        Object.entries(p)
          .filter(([key]) => !PRIVATE_FIELD.test(key) && !key.startsWith('_'))
          .map(([, value]) => shortText(value))
          .find(Boolean) ||
        ''
  } else if (message.toolWebPage) {
    const address = webAddress(message.toolWebPage.url)
    url = address?.href
    text = firstText(message.toolWebPage.title) || address?.host || ''
    if (address && message.toolWebPage.title) detail = address.host
  } else if (typeof p.url === 'string') {
    text = firstText(p.purpose, p.description) || webAddress(p.url)?.host || ''
  } else if (/search|grep|find|glob|query/i.test(name)) {
    text = firstText(p.query, p.pattern, p.search, p.text)
    const criteria = p.criteria ?? p.conditions
    if (!text && Array.isArray(criteria)) {
      text = truncate(
        criteria
          .slice(0, 8)
          .map((criterion) => firstText(criterion?.value, criterion?.property))
          .filter(Boolean)
          .join(' · '),
        200
      )
    }
    detail = firstText(p.path, p.folder, p.directory, p.glob)
    const metadata = result()
    const resultHead = message.toolResult?.slice(0, 80) ?? ''
    const countLabel = /^(?:\d+ of )?(\d+) files:/.exec(resultHead)?.[1]
    const count =
      metadata.total ??
      metadata.matchCount ??
      metadata.count ??
      (countLabel ? Number(countLabel) : resultHead === 'No files found.' ? 0 : undefined)
    if (typeof count === 'number') detail = t('chat.toolMatches', { count })
  } else {
    if (
      !name.startsWith('mcp__') ||
      Object.entries(p).some(([key, value]) => toolPathArgument(name, key, value))
    )
      paths = toolFilePaths({
        toolName: message.toolName,
        toolParams: p,
        toolPath: message.toolPath,
        toolPaths: message.toolPaths,
        toolResult:
          name === 'apply_template' && message.toolStatus === 'approved'
            ? message.toolResult
            : undefined,
      })
    if (/^(node_)?(mv|cp)$/.test(name) && typeof p.from === 'string') {
      paths = [p.from, ...paths]
    } else if (!paths.length && ['ls', 'list', 'node_list', 'node_ls'].includes(name)) {
      if (typeof p.path === 'string' && p.path) paths = [p.path]
    }
    if (paths.length) {
      const start = p.start_line ?? p.offset
      const end =
        p.end_line ??
        (typeof start === 'number' && typeof p.limit === 'number' ? start + p.limit - 1 : undefined)
      if (/read/i.test(name) && typeof start === 'number') {
        detail = typeof end === 'number' ? `${start}–${end}` : String(start)
      }
    } else {
      text =
        firstText(
          p.title,
          p.name,
          p.skill,
          p.template,
          p.template_name,
          p.agent,
          p.agent_name,
          p.memory,
          p.chat_id
        ) ||
        shortText(toolSummary({ ...message, toolResult: undefined })) ||
        Object.entries(p)
          .flatMap(([key, value]) =>
            PRIVATE_FIELD.test(key) || key === 'url' || toolPathArgument(name, key, value)
              ? []
              : [shortText(value)]
          )
          .find(Boolean) ||
        ''
    }
  }
  const reason =
    message.toolStatus === 'rejected' || message.subAgentRun?.status === 'error'
      ? toolFailureReason(message.toolResult)
      : message.toolStatus === 'pending'
        ? t('streamB.waitingForYourApproval.af7a94')
        : ''
  return { text, tooltip, detail, paths, url, reason, move }
}

const changeCounts = new WeakMap<
  NonNullable<ChatMessage['toolDiff']>,
  { added: number; removed: number }
>()

export function toolChangeText(edit: ChatMessage): string {
  const diff = edit.toolDiff
  if (
    !diff ||
    edit.toolStatus !== 'approved' ||
    edit.toolResult === undefined ||
    edit.toolExecution
  )
    return ''
  let count = changeCounts.get(diff)
  if (!count) {
    if (diff.old.length + diff.new.length > 32_768) return ''
    count = diff.old
      ? diffLineCounts(diff.old, diff.new)
      : { added: diff.new ? diff.new.replace(/\n$/, '').split('\n').length : 0, removed: 0 }
    changeCounts.set(diff, count)
  }
  const change = `+${count.added} −${count.removed}`
  const created = diff.old === '' && ['create', 'apply_template'].includes(edit.toolName ?? '')
  return created ? t('chat.toolNewFile', { change }) : change
}

/** Preview words that are also shown beside the original tool line when the run is opened. */
export function toolPreviewText(message: ChatMessage): string {
  const { text, detail, reason } = foldedToolLine(message)
  const original = toolSummary(message)
  return [text === original ? '' : text, detail, reason].filter(Boolean).join(' · ')
}

/** The result as the details under a tool call print it. */
export function toolResultText(result: string, toolName?: string): string {
  try {
    const value: unknown = JSON.parse(result)
    if (/^(node|host)_command_(run|status|cancel)$/.test(toolName ?? '')) {
      const run = HostRunSchema.safeParse(value)
      if (run.success) {
        const { state, exit_code, signal, chunks } = run.data
        const status = [state, exit_code, signal].filter((part) => part !== null).join(' · ')
        return truncate(
          terminalText([status, chunks.map(({ text }) => text).join('')].join('\n')),
          TOOL_RESULT_MAX_LENGTH
        )
      }
    }
    const label = (key: string) => {
      const words = key.replace(/[_-]+/g, ' ')
      return words.charAt(0).toUpperCase() + words.slice(1)
    }
    const lines = (item: unknown, depth = 0): string => {
      if (item === null) return 'null'
      if (typeof item === 'string') return terminalText(item)
      if (typeof item === 'number' || typeof item === 'boolean') return String(item)
      if (typeof item !== 'object') return ''
      if (depth > 4) return '…'
      return Object.entries(item)
        .map(([key, value]) => `${label(key)}: ${lines(value, depth + 1)}`)
        .join('\n')
    }
    return truncate(lines(value), TOOL_RESULT_MAX_LENGTH)
  } catch {
    return truncate(terminalText(result), TOOL_RESULT_MAX_LENGTH)
  }
}
