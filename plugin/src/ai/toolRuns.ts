import { t } from '@/i18n'
import {
  readableToolName,
  structuredFailureLabel,
  toolFailureReason,
  toolPurpose,
} from './toolLine'
import type { ChatMessage } from './types'
import { hasHostRunControl } from './tools/node/hostRunControls'
/** What a tool does, in the words and glyph a run of the agent's work is told by. */
export type ToolKind =
  | 'drawPicture'
  | 'editPicture'
  | 'download'
  | 'capture'
  | 'show'
  | 'start'
  | 'search'
  | 'read'
  | 'write'
  | 'renameChat'
  | 'move'
  | 'delete'
  | 'run'
  | 'ask'
  | 'other'

const KINDS: [RegExp, ToolKind][] = [
  [/(^|__)generate_image$/, 'drawPicture'],
  [/(^|__)edit_image$/, 'editPicture'],
  [/(^|__)(download_image|download_file)$/, 'download'],
  [/(^|__)(screenshot|take_screenshot)$/, 'capture'],
  [
    /(^|__)(open|open_(?:file|view|note|calendar)|present|navigate(?:_[a-z_]+)?|(?:book|github|forge)_open)$/,
    'show',
  ],
  [
    /(^|__)(remember|lint_fix|create_script|cp|node_cp|zip|book_bookmark|book_highlight|canvas_export|canvas_import_excalidraw|canvas_layout|http_import|set_file_trigger|trace_mark|trace_note|trace_point_add|node_commit|node_git_commit|node_git_integrate)$/,
    'write',
  ],
  [
    /(^|__)(forget|node_rm|book_highlight_remove|node_worktree_remove|trace_point_remove)$/,
    'delete',
  ],
  [/(^|__)(node_mv)$/, 'move'],
  [
    /(^|__)((?:node|host)_ls|places|workspace|node_nodes|node_folders|node_tree|geocode)$/,
    'search',
  ],
  [
    /(^|__)(chart_docs|template_docs|script_api_docs|(?:github|forge)_(?:file|commits|pr_files)|node_(?:file|blame|changes|commits|compare|command_status|delegation_status|delegations|git_blame|git_branches|git_diff|git_log|git_status)|host_command_status|book_contents|book_highlights|look_at_drawing|look_at_canvas|current_location|trace_runs|xlsx_sheets)$/,
    'read',
  ],
  // A node tool that starts another session or a worker; its name may carry its server's prefix.
  [/(^|__)start_(session|worker)$/, 'start'],
  [/(^|__)rename_chat$/, 'renameChat'],
  [/^(script_|eval_js$|manage_background_tasks$)|command|bash|shell|exec/i, 'run'],
  [/(^|_)(delete|remove|trash)(_|$)/i, 'delete'],
  [/move|rename|^mv(_|$)/i, 'move'],
  [/delete|remove|trash|^rm(_|$)/i, 'delete'],
  [/search|grep|find|glob|query|list|^ls$/i, 'search'],
  [/write|edit|create|append|save|apply|patch|replace|move|rename|^mv(_|$)/i, 'write'],
  [/read|fetch|open|view|get|calculate/i, 'read'],
  [/command|bash|shell|exec|run/i, 'run'],
  [/ask|question/i, 'ask'],
]

export function toolKind(name: string | undefined): ToolKind {
  return KINDS.find(([test]) => test.test(name ?? ''))?.[1] ?? 'other'
}

export const KIND_ICON: Record<ToolKind, string> = {
  drawPicture: 'image-plus',
  editPicture: 'image',
  download: 'download',
  capture: 'camera',
  show: 'panel-top',
  start: 'bot',
  search: 'search',
  read: 'file-text',
  write: 'pencil',
  renameChat: 'pencil',
  move: 'file-symlink',
  delete: 'trash-2',
  run: 'square-terminal',
  ask: 'message-circle-question',
  other: 'wrench',
}

const KIND_WORDS = {
  drawPicture: [
    'streamB.runSummary.drawPicture.done',
    'streamB.runSummary.drawPicture.running',
    'streamB.runSummary.drawPicture.waiting',
  ],
  editPicture: [
    'streamB.runSummary.editPicture.done',
    'streamB.runSummary.editPicture.running',
    'streamB.runSummary.editPicture.waiting',
  ],
  download: [
    'streamB.runSummary.download.done',
    'streamB.runSummary.download.running',
    'streamB.runSummary.download.waiting',
  ],
  capture: [
    'streamB.runSummary.capture.done',
    'streamB.runSummary.capture.running',
    'streamB.runSummary.capture.waiting',
  ],
  show: [
    'streamB.runSummary.show.done',
    'streamB.runSummary.show.running',
    'streamB.runSummary.show.waiting',
  ],
  renameChat: [
    'streamB.runSummary.renameChat.done',
    'streamB.runSummary.renameChat.running',
    'streamB.runSummary.renameChat.waiting',
  ],
  move: [
    'streamB.runSummary.move.done',
    'streamB.runSummary.move.running',
    'streamB.runSummary.move.waiting',
  ],
  start: [
    'streamB.runSummary.start.done',
    'streamB.runSummary.start.running',
    'streamB.runSummary.start.waiting',
  ],
  search: [
    'streamB.runSummary.search.done',
    'streamB.runSummary.search.running',
    'streamB.runSummary.search.waiting',
  ],
  read: [
    'streamB.runSummary.read.done',
    'streamB.runSummary.read.running',
    'streamB.runSummary.read.waiting',
  ],
  write: [
    'streamB.runSummary.write.done',
    'streamB.runSummary.write.running',
    'streamB.runSummary.write.waiting',
  ],
  delete: [
    'streamB.runSummary.delete.done',
    'streamB.runSummary.delete.running',
    'streamB.runSummary.delete.waiting',
  ],
  run: [
    'streamB.runSummary.run.done',
    'streamB.runSummary.run.running',
    'streamB.runSummary.run.waiting',
  ],
  ask: [
    'streamB.runSummary.ask.done',
    'streamB.runSummary.ask.running',
    'streamB.runSummary.ask.waiting',
  ],
  other: [
    'streamB.runSummary.other.done',
    'streamB.runSummary.other.running',
    'streamB.runSummary.other.waiting',
  ],
} as const

/** Where a run stands: running, waiting for you, refused or failed somewhere in it, or done. */
export type RunState = 'running' | 'waiting' | 'failed' | 'done'

export function callState(call: ChatMessage): RunState {
  if (
    call.toolExecution === 'interrupted' ||
    (call.toolExecution === 'not-run' && call.toolResult === undefined)
  )
    return 'done'
  if (call.toolStatus === 'rejected' || call.subAgentRun?.status === 'error') return 'failed'
  if (call.toolStatus === 'pending') return 'waiting'
  if (call.toolStatus === 'approved' && call.toolResult === undefined) return 'running'
  return 'done'
}

export function callLabel(call: ChatMessage): string {
  if (
    call.toolExecution === 'interrupted' ||
    call.toolExecution === 'not-run' ||
    call.toolName === 'list_chats'
  )
    return runSummary([call])
  const kind = toolKind(call.toolName)
  const state = callState(call)
  const script = kind === 'run' && call.toolName?.startsWith('script_')
  if (script && !toolPurpose(call.toolParams)) return readableToolName(call.toolName?.slice(7))
  if ((!script && state === 'failed') || kind === 'other') return readableToolName(call.toolName)
  if (/(^|_)(list|ls)(_|$)/i.test(call.toolName ?? '')) return readableToolName(call.toolName)
  return t(KIND_WORDS[kind][state === 'running' ? 1 : state === 'waiting' ? 2 : 0])
}

export function runState(calls: readonly ChatMessage[]): RunState {
  const states = calls.map(callState)
  for (const s of ['failed', 'waiting', 'running'] as const) if (states.includes(s)) return s
  return 'done'
}

/** Keep three calls visible, including an earlier call still in progress. */
export function foldedCalls(calls: readonly ChatMessage[]): ChatMessage[] {
  const recent = calls.slice(-3)
  const live: ChatMessage[] = []
  for (let index = 0; index < calls.length - 3; index++)
    if (hasHostRunControl(calls[index])) live.push(calls[index])
  if (live.length) return live.concat(recent)
  for (let index = calls.length - 4; index >= 0; index--) {
    const call = calls[index]
    const state = callState(call)
    if (state === 'running' || state === 'waiting')
      return [call, ...recent.slice(hasHostRunControl(recent[0]) ? 0 : 1)]
  }
  return recent
}

/** The kind most of the run is, for its glyph; the latest call's when they tie. */
export function runKind(calls: readonly ChatMessage[]): ToolKind {
  const counts = new Map<ToolKind, number>()
  for (const c of calls)
    counts.set(toolKind(c.toolName), (counts.get(toolKind(c.toolName)) ?? 0) + 1)
  let best: ToolKind = toolKind(calls.at(-1)?.toolName)
  for (const c of [...calls].reverse()) {
    const kind = toolKind(c.toolName)
    if ((counts.get(kind) ?? 0) > (counts.get(best) ?? 0)) best = kind
  }
  return best
}

/**
 * The run told in a line, kinds in the order they first came: «Searched 2 · Read 3 · Wrote 1».
 * The kind still under way is said as going on.
 */
export function runSummary(calls: readonly ChatMessage[]): string {
  if (
    calls.length === 1 &&
    calls[0].toolName === 'list_chats' &&
    calls[0].toolStatus === 'approved' &&
    calls[0].toolResult !== undefined &&
    calls[0].toolResult.length <= 2048
  ) {
    try {
      const chats: unknown = JSON.parse(calls[0].toolResult)
      if (Array.isArray(chats)) return t('chat.chatsListed', { count: chats.length })
    } catch {
      /* The ordinary tool line still describes malformed or failed results. */
    }
  }
  if (calls.some((call) => call.toolStatus === 'rejected')) {
    const parts: string[] = []
    let adjacent: ChatMessage[] = []
    const flush = () => {
      if (adjacent.length) parts.push(runSummary(adjacent))
      adjacent = []
    }
    for (const call of calls) {
      if (call.toolStatus !== 'rejected') adjacent.push(call)
      else {
        flush()
        if (
          call.toolExecution === 'interrupted' ||
          (call.toolExecution === 'not-run' && call.toolResult === undefined)
        ) {
          const label = t(
            call.toolExecution === 'interrupted'
              ? 'streamB.interrupted.d512d9'
              : 'streamB.notRun.b4a984'
          )
          parts.push(
            `${label.charAt(0).toUpperCase()}${label.slice(1)}: ${readableToolName(call.toolName)}`
          )
          continue
        }
        // Older default refusals have the standard result but no execution marker.
        const denied =
          call.toolExecution === 'not-run' ||
          (call.toolExecution === undefined && call.toolResult === 'User rejected this action')
        const label = structuredFailureLabel(call.toolResult ?? '')
        if (label) {
          const failed = t('streamB.failed.5d28a9')
          parts.push(
            `${failed.charAt(0).toUpperCase()}${failed.slice(1)}: ${readableToolName(call.toolName)}` +
              (label === failed ? '' : ` · ${label}`)
          )
          continue
        }
        parts.push(
          t(denied ? 'streamB.actionDenied' : 'streamB.actionFailed', {
            action: readableToolName(call.toolName),
            reason: toolFailureReason(call.toolResult),
          })
        )
      }
    }
    flush()
    return parts.join(' · ')
  }
  const order: ToolKind[] = []
  const counts = new Map<ToolKind, number>()
  for (const c of calls) {
    const kind = toolKind(c.toolName)
    if (!counts.has(kind)) order.push(kind)
    counts.set(kind, (counts.get(kind) ?? 0) + 1)
  }
  const running = calls.find((c) => callState(c) === 'running')
  const going = running ? toolKind(running.toolName) : null
  const waiting = new Set(
    calls.filter((call) => callState(call) === 'waiting').map((call) => toolKind(call.toolName))
  )
  return order
    .map((kind) => {
      const n = counts.get(kind)
      const word = t(KIND_WORDS[kind][kind === going ? 1 : waiting.has(kind) ? 2 : 0])
      return n > 1 ? `${word} ${n}` : word
    })
    .join(' · ')
}

/** Helper transcripts and reply decisions remain visible instead of being folded into a run. */
export const ownLine = (message: ChatMessage): boolean =>
  message.role === 'tool-call' &&
  !!(
    message.subAgentRun ||
    message.replyProposal ||
    message.chatLetter ||
    (message.toolName === 'delegate' && message.id.startsWith('obsidian:'))
  )

/** A chat's messages as drawn: each on its own, and the agent's calls in a row as one run. */
export type ChatBlock =
  | { kind: 'message'; message: ChatMessage }
  /** `calls` are the tool calls it is told by; `messages` all it draws when open. */
  | { kind: 'run'; id: string; calls: ChatMessage[]; messages: ChatMessage[] }

export function chatBlocks(messages: readonly ChatMessage[]): ChatBlock[] {
  const out: ChatBlock[] = []
  for (const message of messages) {
    const last = out.at(-1)
    if (ownLine(message)) out.push({ kind: 'message', message })
    else if (message.role === 'tool-call') {
      if (last?.kind === 'run' && last.calls[0]?.nodeTurnId === message.nodeTurnId) {
        last.calls.push(message)
        last.messages.push(message)
      } else out.push({ kind: 'run', id: message.id, calls: [message], messages: [message] })
    } else if (message.role === 'tool-result' && last?.kind === 'run') {
      // A result drawn on its own belongs to the run it answers.
      last.messages.push(message)
    } else out.push({ kind: 'message', message })
  }
  return out
}
