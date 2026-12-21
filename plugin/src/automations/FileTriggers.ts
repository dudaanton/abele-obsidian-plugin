export interface FileChange {
  kind: 'created' | 'modified' | 'deleted' | 'renamed'
  path: string
  oldPath?: string
}

export interface FileTrigger {
  id: string
  chat: string
  paths: string[]
  createdAt: number
  lastFired?: number
}

function matcher(path: string): RegExp {
  const pattern = path.endsWith('/') ? path + '**' : path
  const source = pattern
    .split(/(\*\*\/|\*\*|\*|\?)/)
    .map((part) => {
      switch (part) {
        case '**/':
          return '(?:.*/)?'
        case '**':
          return '.*'
        case '*':
          return '[^/]*'
        case '?':
          return '[^/]'
        default:
          return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      }
    })
    .join('')
  return new RegExp('^' + source + '$')
}

interface PendingWake {
  chat: string
  changes: Map<string, { event: FileChange; triggers: Set<string> }>
  timer?: number
  running: boolean
  started: number
}

export class FileTriggers {
  private entries: FileTrigger[]
  private readonly patterns = new Map<string, RegExp[]>()
  private readonly pending = new Map<string, PendingWake>()
  private stopped = false

  constructor(
    restored: FileTrigger[],
    private readonly persist: (entries: FileTrigger[]) => void,
    private readonly wake: (chat: string, changes: FileChange[]) => Promise<boolean | undefined>
  ) {
    this.entries = restored
    for (const trigger of restored) this.patterns.set(trigger.id, trigger.paths.map(matcher))
  }

  list(chat: string): FileTrigger[] {
    return this.entries.filter((trigger) => trigger.chat === chat)
  }

  add(chat: string, paths: string[]): FileTrigger {
    if (
      !paths.length ||
      paths.some(
        (path) =>
          !path.trim() ||
          path.startsWith('/') ||
          path.includes('\\') ||
          path.split('/').includes('..')
      )
    )
      throw new Error('Provide vault-relative file paths, folders ending in /, or globs')
    const trigger = {
      id: crypto.randomUUID(),
      chat,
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
    if (!this.entries.some((trigger) => trigger.chat === from)) return
    this.update(
      this.entries.map((trigger) => (trigger.chat === from ? { ...trigger, chat: to } : trigger))
    )
    const pending = this.pending.get(from)
    if (pending) {
      this.pending.delete(from)
      pending.chat = to
      this.pending.set(to, pending)
    }
  }

  forgetChat(chat: string): void {
    for (const trigger of this.list(chat)) this.remove(chat, trigger.id)
  }

  receive(event: FileChange, writers: readonly string[] = []): void {
    for (const trigger of this.entries) {
      if (writers.includes(trigger.chat)) continue
      if (
        !this.patterns
          .get(trigger.id)
          ?.some(
            (pattern) =>
              pattern.test(event.path) ||
              (event.oldPath !== undefined && pattern.test(event.oldPath))
          )
      )
        continue
      const pending: PendingWake = this.pending.get(trigger.chat) ?? {
        chat: trigger.chat,
        changes: new Map(),
        running: false,
        started: Date.now(),
      }
      this.pending.set(trigger.chat, pending)
      const key = JSON.stringify([event.kind, event.path, event.oldPath])
      const change = pending.changes.get(key) ?? { event, triggers: new Set<string>() }
      change.triggers.add(trigger.id)
      pending.changes.set(key, change)
      if (!pending.running) {
        window.clearTimeout(pending.timer)
        this.schedule(pending, Math.max(0, Math.min(500, pending.started + 2000 - Date.now())))
      }
    }
  }

  private schedule(pending: PendingWake, delay: number): void {
    pending.timer = window.setTimeout(() => {
      void this.flush(pending).catch((error) =>
        console.error('[Abele] File trigger wake failed', error)
      )
    }, delay)
  }

  private async flush(pending: PendingWake): Promise<void> {
    pending.running = true
    const changes = pending.changes
    pending.changes = new Map()
    const active = [...changes.values()].filter((change) =>
      [...change.triggers].some((id) => this.patterns.has(id))
    )
    try {
      if (!active.length) return
      const chat = pending.chat
      const accepted = await this.wake(
        chat,
        active.map(({ event }) => event)
      )
      if (accepted === false || (!accepted && chat !== pending.chat)) {
        for (const [key, change] of pending.changes) {
          const previous = changes.get(key)
          if (previous) for (const id of change.triggers) previous.triggers.add(id)
          else changes.set(key, change)
        }
        pending.changes = changes
        return
      }
      if (!accepted || this.stopped) return
      const fired = new Set(active.flatMap((change) => [...change.triggers]))
      this.update(
        this.entries.map((trigger) =>
          fired.has(trigger.id) ? { ...trigger, lastFired: Date.now() } : trigger
        )
      )
    } finally {
      pending.running = false
      if (!this.stopped && pending.changes.size) {
        pending.started = Date.now()
        this.schedule(pending, 500)
      } else this.pending.delete(pending.chat)
    }
  }

  private update(entries: FileTrigger[]): void {
    this.persist(entries)
    this.entries = entries
  }

  stop(): void {
    this.stopped = true
    for (const pending of this.pending.values()) window.clearTimeout(pending.timer)
    this.pending.clear()
  }
}
