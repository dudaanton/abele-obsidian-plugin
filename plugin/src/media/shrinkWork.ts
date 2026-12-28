import { NATIVE_READ_DEADLINE_MS } from '@/sync/nativeReadDeadline'
import type { Vault } from 'obsidian'
import { ref, type Ref } from 'vue'

const operation = Symbol.for('abele.shrink-picture-work')
const unfinished = Symbol.for('abele.unfinished-picture-write')
type PendingWrite = { active: boolean; views: Set<Ref<boolean>> }
type VaultWithWork = Vault & { [operation]?: Promise<unknown>; [unfinished]?: PendingWrite }
const views = new WeakMap<Vault, Ref<boolean>>()

export function unfinishedPictureWrite(vault: Vault): boolean {
  const pending = pendingState(vault)
  let view = views.get(vault)
  if (!view) {
    view = ref(pending.active)
    views.set(vault, view)
  }
  // A reloaded bundle has its own Vue runtime. Wake its view when the old writer settles.
  if (pending.active) pending.views.add(view)
  return view.value
}

function pendingState(vault: Vault) {
  return ((vault as VaultWithWork)[unfinished] ??= { active: false, views: new Set() })
}

function setPending(vault: Vault, active: boolean) {
  const pending = pendingState(vault)
  pending.active = active
  const local = views.get(vault)
  if (local) local.value = active
  if (!active) {
    for (const view of pending.views) view.value = false
    pending.views.clear()
  }
}

export class PictureWriteUnsettled extends Error {}

/** End the presentation separately from the real, leased operation. */
export function pictureWriteWatchdog(vault: Vault, stop?: AbortSignal) {
  let rejectVisible!: (error: Error) => void
  const expired = new Promise<never>((_resolve, reject) => {
    rejectVisible = reject
  })
  let deadline: ReturnType<typeof setTimeout> | undefined
  let stopDeadline: ReturnType<typeof setTimeout> | undefined
  let abandoned = false
  const expire = () => {
    if (abandoned) return
    abandoned = true
    rejectVisible(new PictureWriteUnsettled('Picture storage has not settled'))
  }
  const stopping = () => {
    stopDeadline ??= setTimeout(expire, NATIVE_READ_DEADLINE_MS)
  }
  return {
    assertActive() {
      if (abandoned) throw new PictureWriteUnsettled('Picture storage settled after its deadline')
    },
    wait<T>(work: () => Promise<T>): Promise<T> {
      setPending(vault, true)
      deadline = setTimeout(expire, 120_000)
      stop?.addEventListener('abort', stopping, { once: true })
      if (stop?.aborted) stopping()
      const task = Promise.resolve()
        .then(work)
        .finally(() => {
          clearTimeout(deadline)
          clearTimeout(stopDeadline)
          stop?.removeEventListener('abort', stopping)
          setPending(vault, false)
        })
      return Promise.race([expired, task])
    },
  }
}

/** Keep the vault's picture operations in order even when their dialog has closed. */
export async function withPictureWork<T>(vault: Vault, work: () => Promise<T>): Promise<T> {
  const host = vault as VaultWithWork
  if (unfinishedPictureWrite(vault))
    throw new PictureWriteUnsettled('Picture write has not settled')
  const prior = host[operation]
  const task = (prior ?? Promise.resolve())
    .catch((): void => {})
    .then(() => {
      if (unfinishedPictureWrite(vault))
        throw new PictureWriteUnsettled('Picture write has not settled')
      return work()
    })
  host[operation] = task
  try {
    return await task
  } finally {
    if (host[operation] === task) delete host[operation]
  }
}
