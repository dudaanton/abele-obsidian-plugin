import { toRaw } from 'vue'
import type { ChatMessage } from '../../types'

export const HOST_APPROVAL_KEY = 'node:host-review'

interface HostApproval {
  text: string
  proposedText?: string
  file?: { path: string; cwd: string; old: string; new: string; node?: string }
  answer(allowed: boolean): void
}

const reviews = new WeakMap<ChatMessage, HostApproval>()

export function hostFileLabel(path: string, cwd?: string) {
  const normalized = path.replace(/\\/g, '/')
  const slash = normalized.lastIndexOf('/')
  const name = normalized.slice(slash + 1)
  let folder = normalized.slice(0, slash)
  const base = cwd?.replace(/\\/g, '/').replace(/\/$/, '')
  if (base && (folder === base || folder.startsWith(base + '/')))
    folder = folder.slice(base.length).replace(/^\//, '')
  else folder = folder.replace(/^(?:\/Users|\/home|[a-z]:\/Users)\/[^/]+(?=\/|$)/i, '~')
  if (folder.length > 35) folder = folder.slice(0, 15) + '…' + folder.slice(-19)
  return { name, folder }
}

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
  proposedText?: string,
  file?: HostApproval['file']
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
      if (!publish({ text, answer, proposedText, file })) throw new Error('approval_required')
    } catch (error) {
      signal.removeEventListener('abort', abort)
      reject(error instanceof Error ? error : new Error(String(error)))
    }
  })
}
