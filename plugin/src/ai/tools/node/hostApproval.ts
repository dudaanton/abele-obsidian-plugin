import { toRaw } from 'vue'
import type { ChatMessage } from '../../types'

export const HOST_APPROVAL_KEY = 'node:host-review'

interface HostApproval {
  text: string
  proposedText?: string
  answer(allowed: boolean): void
}

const reviews = new WeakMap<ChatMessage, HostApproval>()

export function attachHostApproval(message: ChatMessage, review: HostApproval): void {
  reviews.set(toRaw(message), review)
}

export function hostApproval(message: ChatMessage): HostApproval | undefined {
  return reviews.get(toRaw(message))
}

export async function requestHostApproval(
  text: string,
  signal: AbortSignal,
  publish: (review: HostApproval) => boolean,
  proposedText?: string
): Promise<boolean> {
  if (signal.aborted) return false
  return new Promise((resolve, reject) => {
    const answer = (allowed: boolean) => {
      signal.removeEventListener('abort', abort)
      resolve(allowed && !signal.aborted)
    }
    const abort = () => answer(false)
    signal.addEventListener('abort', abort, { once: true })
    try {
      if (!publish({ text, answer, proposedText })) throw new Error('approval_required')
    } catch (error) {
      signal.removeEventListener('abort', abort)
      reject(error instanceof Error ? error : new Error(String(error)))
    }
  })
}
