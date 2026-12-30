import { toRaw } from 'vue'
import type { ChatMessage } from '../../types'

interface HostRunControl {
  startedAt: number
  offline?: boolean
  stop(): Promise<void>
}

// Controls belong to the live in-memory row, never to a reopened or imported transcript.
const controls = new WeakMap<ChatMessage, HostRunControl>()

export function attachHostRunControl(message: ChatMessage, control: HostRunControl): void {
  controls.set(toRaw(message), control)
}

export function hostRunControl(message: ChatMessage): HostRunControl | undefined {
  return controls.get(toRaw(message))
}
