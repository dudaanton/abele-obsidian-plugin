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
}
const observations = shallowReactive(new WeakMap<ChatMessage, HostRunObservation>())

export function isNodeCommandDisplay(message: ChatMessage) {
  return /^(?:(?:node|host)_command_run|node_git_(?:commit|integrate))$/.test(
    message.toolName ?? ''
  )
}

export function attachHostRunObservation(message: ChatMessage, observation: HostRunObservation) {
  observations.set(toRaw(message), observation)
}

export function hostRunObservation(message: ChatMessage): HostRunObservation | undefined {
  return observations.get(toRaw(message))
}

export function attachHostRunControl(message: ChatMessage, control: HostRunControl): void {
  attachHostRunObservation(message, { control })
}

export function hostRunControl(message: ChatMessage): HostRunControl | undefined {
  return hostRunObservation(message)?.control
}
