import { shallowReactive, toRaw } from 'vue'
import type { ChatMessage } from '../../types'

interface HostRunControl {
  startedAt: number
  offline?: boolean
  stop(): Promise<void>
}

// Controls belong to the live in-memory row, never to a reopened or imported transcript.
interface HostRunObservation {
  control?: HostRunControl
  output?: string
  result?: string
  startedAt?: number
  finishedAt?: number
  exitCode?: number | null
  state?: string
  offline?: boolean
}
const observations = shallowReactive(new WeakMap<ChatMessage, HostRunObservation>())
const controls = shallowReactive(new WeakSet<ChatMessage>())

export function hasHostRunControl(message: ChatMessage): boolean {
  return controls.has(toRaw(message))
}

export function isNodeCommandDisplay(message: ChatMessage) {
  return /^(?:(?:node|host)_command_run|node_git_(?:commit|integrate))$/.test(
    message.toolName ?? ''
  )
}

export function attachHostRunObservation(message: ChatMessage, observation: HostRunObservation) {
  const row = toRaw(message)
  observations.set(row, observation)
  if (observation.control) controls.add(row)
  else controls.delete(row)
}

export function hostRunObservation(message: ChatMessage): HostRunObservation | undefined {
  return observations.get(toRaw(message))
}

export function nodeCommandOutput(message: ChatMessage): string | undefined {
  const live = hostRunObservation(message)?.output ?? message.hostCommandOutput
  if (live || !isNodeCommandDisplay(message) || !message.toolResult) return live
  try {
    const receipt = JSON.parse(message.toolResult) as {
      chunks?: { text?: unknown }[]
      stdout?: unknown
      stderr?: unknown
    } | null
    if (Array.isArray(receipt?.chunks)) {
      const ordered = receipt.chunks
        .map((chunk) => (typeof chunk?.text === 'string' ? chunk.text : ''))
        .join('')
      if (ordered) return ordered
    }
    const output = [receipt?.stdout, receipt?.stderr]
      .filter((stream): stream is string => typeof stream === 'string' && stream.length > 0)
      .join('\n')
    return output || undefined
  } catch {
    return undefined
  }
}

export function attachHostRunControl(message: ChatMessage, control: HostRunControl): void {
  attachHostRunObservation(message, { control })
}

export function hostRunControl(message: ChatMessage): HostRunControl | undefined {
  return hostRunObservation(message)?.control
}

export function hostRunOffline(message: ChatMessage): boolean {
  const observation = hostRunObservation(message)
  return !!(observation?.offline || observation?.control?.offline)
}

export function hostRunLabel(message: ChatMessage) {
  const observation = hostRunObservation(message)
  const state = observation?.state ?? message.hostOperation?.terminal?.state
  if (state === 'cancelled') return 'chat.stopped'
  if (hostRunControl(message) && !hostRunOffline(message)) return 'streamB.runSummary.run.running'
  if (message.hostOperation?.kind === 'run' && !message.hostOperation.runId && !state)
    return 'streamB.runSummary.start.running'
  return 'streamB.runSummary.run.done'
}

export function interruptedHostResult(
  message: ChatMessage,
  run: Pick<import('@abele/node-protocol').HostRun, 'state' | 'exit_code'> &
    Partial<Pick<import('@abele/node-protocol').HostRun, 'stdout' | 'stderr' | 'chunks'>>,
  finishedAt: number
): ChatMessage {
  if (message.hostOperation?.kind !== 'run' || run.state === 'running') return message
  const row: ChatMessage = {
    ...message,
    toolStatus: 'approved',
    toolExecution: undefined,
    toolResult: JSON.stringify(run),
    hostOperation: {
      ...message.hostOperation,
      terminal: { state: run.state, exitCode: run.exit_code, finishedAt },
    },
  }
  const observation = hostRunObservation(message)
  if (observation) attachHostRunObservation(row, observation)
  return row
}
