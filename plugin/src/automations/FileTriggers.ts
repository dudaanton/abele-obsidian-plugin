import { watch } from 'vue'

export interface FileChange {
  kind: 'created' | 'modified' | 'deleted' | 'renamed'
  path: string
  oldPath?: string
}

export interface FileWake {
  changes: FileChange[]
  additional?: Partial<Record<FileChange['kind'], number>>
}

export interface FileTrigger {
  id: string
  chat: string
  ownerId?: string
  paths: string[]
  createdAt: number
  lastFired?: number
  paused?: boolean
  recentFires?: number[]
}

const maxPatternLength = 1024

// A bounded automaton scans the path once without trying wildcard decompositions.
function matcher(path: string): (input: string) => boolean {
  const pattern = path.endsWith('/') ? path + '**' : path
  if (pattern.length > maxPatternLength) return () => false
  if (!pattern.includes('*') && !pattern.includes('?')) return (input) => input === pattern
  const tokens = pattern.match(/\*\*\/|\*\*|[\s\S]/g) ?? []
  return (input) => {
    let states = new Uint8Array(tokens.length + 1)
    let next = new Uint8Array(states.length)
    states[0] = 1
    for (let offset = 0; offset <= input.length; offset++) {
      const character = input[offset]
      next.fill(0)
      for (let index = 0; index < tokens.length; index++) {
        const token = tokens[index]
        if (token === '**/') {
          if (states[index] & 1) states[index + 1] |= 1
          if (states[index] && character !== undefined) {
            next[index] |= 2
            if (character === '/') next[index + 1] |= 1
          }
        } else if (states[index]) {
          if (token === '*' || token === '**') {
            states[index + 1] |= 1
            if (character !== undefined && (token === '**' || character !== '/')) next[index] |= 1
          } else if (
            character === token ||
            (token === '?' && character !== undefined && character !== '/')
          ) {
            next[index + 1] |= 1
          }
        }
      }
      if (character === undefined) return Boolean(states[tokens.length])
      const previous = states
      states = next
      next = previous
    }
    return false
  }
}

export interface QueuedFileChange {
  chat: string
  event: FileChange
  triggers: string[]
  chain: string[]
}

export interface FileWakeBatch {
  current(): QueuedFileChange[]
  retryWhen?(available: () => boolean): void
}

interface PendingWake {
  chat: string
  changes: Map<string, QueuedFileChange>
  timer?: number
  running: boolean
  started: number
  failures: number
  stopWaiting?: () => void
  refusals?: number
}

export class FileTriggers {
  private entries: FileTrigger[]
  private readonly patterns = new Map<string, ReturnType<typeof matcher>[]>()
  private readonly pending = new Map<string, PendingWake>()
  private stopped = false
  private persistenceQueued = false
  private unsaved = false
  private saveTimer?: number

  constructor(
    restored: FileTrigger[],
    private readonly persist: (entries: FileTrigger[]) => void,
    private readonly wake: (
      chat: string,
      changes: FileChange[],
      batch: FileWakeBatch
    ) => Promise<FileChange[] | false | undefined>,
    pending: QueuedFileChange[] = [],
    private readonly persistPending: (pending: QueuedFileChange[]) => void = () => {}
  ) {
    this.entries = restored
    for (const trigger of restored) this.patterns.set(trigger.id, trigger.paths.map(matcher))
    for (const change of pending) this.enqueue(change)
  }

  list(chat: string): FileTrigger[] {
    return this.entries.filter((trigger) => trigger.chat === chat)
  }

  add(chat: string, paths: string[], ownerId?: string): FileTrigger {
    if (
      !paths.length ||
      paths.some(
        (path) =>
          !path.trim() ||
          path.length >= maxPatternLength ||
          path.startsWith('/') ||
          path.includes('\\') ||
          path.split('/').includes('..')
      )
    )
      throw new Error('Provide vault-relative file paths, folders ending in /, or globs')
    const trigger = {
      id: crypto.randomUUID(),
      chat,
      ownerId,
      paths: [...new Set(paths)],
      createdAt: Date.now(),
    }
    this.update([...this.entries, trigger])
    this.patterns.set(trigger.id, trigger.paths.map(matcher))
    return trigger
  }

  remove(chat: string, id: string): boolean {
    if (!this.entries.some((trigger) => trigger.chat === chat && trigger.id === id)) return false
    this.update(this.entries.filter((trigger) => trigger.id !== id))
    this.patterns.delete(id)
    return true
  }

  moveChat(from: string, to: string): void {
    const owners = this.list(from)
    if (!owners.length) return
    this.replacePendingCause(from, owners.find((entry) => entry.ownerId)?.ownerId ?? to)
    this.update(
      this.entries.map((trigger) => (trigger.chat === from ? { ...trigger, chat: to } : trigger))
    )
    const pending = this.pending.get(from)
    if (pending) {
      this.pending.delete(from)
      pending.chat = to
      this.pending.set(to, pending)
      this.savePending()
    }
  }

  forgetChat(chat: string): void {
    for (const trigger of this.list(chat)) this.remove(chat, trigger.id)
  }

  private replacePendingCause(from: string, to: string): void {
    for (const pending of this.pending.values()) {
      for (const change of pending.changes.values()) {
        if (change.chain.includes(from)) {
          change.chain = [...new Set(change.chain.map((cause) => (cause === from ? to : cause)))]
          this.savePending()
        }
      }
    }
  }

  identifyChat(chat: string, ownerId: string): void {
    if (!this.entries.some((entry) => entry.chat === chat && entry.ownerId !== ownerId)) return
    this.replacePendingCause(chat, ownerId)
    this.update(this.entries.map((entry) => (entry.chat === chat ? { ...entry, ownerId } : entry)))
  }

  pauseChat(chat: string): void {
    if (this.entries.some((entry) => entry.chat === chat && !entry.paused))
      this.update(
        this.entries.map((entry) => (entry.chat === chat ? { ...entry, paused: true } : entry))
      )
    this.savePendingNow()
  }

  resume(chat: string, id: string): void {
    this.update(
      this.entries.map((entry) =>
        entry.chat === chat && entry.id === id
          ? { ...entry, paused: false, recentFires: [] }
          : entry
      )
    )
    const pending = this.pending.get(chat)
    if (pending && !pending.running && pending.timer === undefined) this.schedule(pending, 500)
  }

  userMessage(chat: string): void {
    if (this.entries.some((entry) => entry.chat === chat && entry.recentFires?.length))
      this.update(
        this.entries.map((entry) => (entry.chat === chat ? { ...entry, recentFires: [] } : entry))
      )
  }

  receive(event: FileChange, writers: readonly string[] = []): void {
    for (const trigger of this.entries) {
      if (trigger.paused || writers.includes(trigger.ownerId ?? trigger.chat)) continue
      if (
        !this.patterns
          .get(trigger.id)
          ?.some(
            (match) => match(event.path) || (event.oldPath !== undefined && match(event.oldPath))
          )
      )
        continue
      this.enqueue({ chat: trigger.chat, event, triggers: [trigger.id], chain: [...writers] })
    }
  }

  private enqueue(change: QueuedFileChange): void {
    const { chat, event } = change
    const pending: PendingWake = this.pending.get(chat) ?? {
      chat,
      changes: new Map(),
      running: false,
      started: Date.now(),
      failures: 0,
    }
    this.pending.set(chat, pending)
    const key = JSON.stringify([event.kind, event.path, event.oldPath])
    const previous = pending.changes.get(key)
    pending.changes.set(
      key,
      previous
        ? {
            ...change,
            triggers: [...new Set([...previous.triggers, ...change.triggers])],
            chain: [...new Set([...previous.chain, ...change.chain])],
          }
        : change
    )
    if (
      !pending.running &&
      ((!pending.failures && !pending.refusals) || pending.timer === undefined)
    ) {
      pending.failures = 0
      window.clearTimeout(pending.timer)
      this.schedule(pending, Math.max(0, Math.min(500, pending.started + 2000 - Date.now())))
    }
    this.savePending()
  }

  /** The first change is written at once and the rest of its burst together, half a second on. */
  private savePending(): void {
    this.unsaved = true
    if (this.persistenceQueued || this.saveTimer !== undefined) return
    this.persistenceQueued = true
    queueMicrotask(() => {
      this.persistenceQueued = false
      this.savePendingNow()
    })
  }

  /** Writes what a burst still holds back: the app may be closing. */
  savePendingNow(): void {
    if (this.stopped || !this.unsaved) return
    this.unsaved = false
    window.clearTimeout(this.saveTimer)
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = undefined
      this.savePendingNow()
    }, 500)
    this.writePending()
  }

  private writePending(): void {
    this.persistPending(
      [...this.pending.values()].flatMap((pending) =>
        [...pending.changes.values()].map((change) => ({ ...change, chat: pending.chat }))
      )
    )
  }

  private schedule(pending: PendingWake, delay: number): void {
    pending.timer = window.setTimeout(() => {
      pending.timer = undefined
      void this.flush(pending).catch((error) =>
        console.error('[Abele] File trigger wake failed', error)
      )
    }, delay)
  }

  private async flush(pending: PendingWake): Promise<void> {
    pending.stopWaiting?.()
    pending.stopWaiting = undefined
    pending.running = true
    const snapshot = new Map(pending.changes)
    const chat = pending.chat
    let available: (() => boolean) | undefined
    const batch: FileWakeBatch = {
      retryWhen: (condition) => {
        available = condition
      },
      current: () => {
        if (this.stopped || chat !== pending.chat) return []
        const ids = new Set(
          this.entries.filter((entry) => entry.chat === chat && !entry.paused).map(({ id }) => id)
        )
        return [...snapshot.values()].flatMap((change) => {
          const triggers = change.triggers.filter((id) => ids.has(id))
          return triggers.length ? [{ ...change, triggers }] : []
        })
      },
    }
    const current = batch.current()
    const attempted = new Map(current.map(({ event, triggers }) => [event, new Set(triggers)]))
    let retry = false
    let delay = 500
    try {
      if (!current.length) {
        delay = 0
        return
      }
      const delivered = await this.wake(
        chat,
        current.map(({ event }) => event),
        batch
      ).catch((error: unknown) => {
        pending.refusals = 0
        pending.failures++
        delay = pending.failures <= 5 ? 1000 * 2 ** (pending.failures - 1) : 0
        console.debug(
          '[Abele] File trigger wake rejected',
          { chat, attempt: pending.failures, retryInMs: delay || undefined },
          error
        )
        return false as const
      })
      if (delay === 500) {
        pending.failures = 0
        if (delivered === false) {
          pending.refusals = (pending.refusals ?? 0) + 1
          delay = Math.min(60_000, 1000 * 2 ** Math.min(6, pending.refusals - 1))
        } else pending.refusals = 0
      }
      retry = delivered === false || (!delivered && chat !== pending.chat)
      if (!delivered || this.stopped) return
      const events = new Set(delivered)
      const fired = new Set(
        current.flatMap((change) => (events.has(change.event) ? change.triggers : []))
      )
      if (!fired.size) return
      const now = Date.now()
      this.update(
        this.entries.map((entry) => {
          if (!fired.has(entry.id)) return entry
          const recentFires = [...(entry.recentFires ?? []).filter((at) => at > now - 600000), now]
          const paused = recentFires.length > 20
          if (paused)
            console.debug(
              '[Abele] File trigger paused after more than 20 wakes in 10 minutes',
              entry.id
            )
          return { ...entry, lastFired: now, recentFires, paused }
        })
      )
    } finally {
      pending.running = false
      if (!this.stopped) {
        const paused = new Set(
          this.entries.filter((entry) => entry.chat === chat && entry.paused).map(({ id }) => id)
        )
        if (!retry)
          for (const [key, change] of snapshot) {
            if (pending.changes.get(key) !== change) continue
            const triggers = change.triggers.filter(
              (id) => paused.has(id) && !attempted.get(change.event)?.has(id)
            )
            if (triggers.length) pending.changes.set(key, { ...change, triggers })
            else pending.changes.delete(key)
          }
        if (pending.changes.size) {
          pending.started = Date.now()
          if (delay) this.schedule(pending, delay)
          if (retry && available) {
            pending.stopWaiting = watch(
              available,
              (ready) => {
                if (!ready || this.stopped) return
                window.clearTimeout(pending.timer)
                this.schedule(pending, 0)
              },
              { immediate: true }
            )
          }
        } else this.pending.delete(pending.chat)
        // Asking a busy chat again changes nothing. What was delivered is taken off at once, or
        // a restart would have the chat told of it twice.
        if (!retry) {
          this.unsaved = true
          this.savePendingNow()
        }
      }
    }
  }

  private update(entries: FileTrigger[]): void {
    this.persist(entries)
    this.entries = entries
  }

  stop(): void {
    this.writePending()
    this.stopped = true
    window.clearTimeout(this.saveTimer)
    for (const pending of this.pending.values()) {
      window.clearTimeout(pending.timer)
      pending.stopWaiting?.()
    }
    this.pending.clear()
  }
}
