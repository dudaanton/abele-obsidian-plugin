import { t } from '@/i18n'
import {
  isTaskKind,
  type AutomationEvent,
  type AutomationRule,
  type Frontmatter,
  type NoteChange,
} from './types'

/**
 * Which rule runs for which change, and how often.
 *
 * Everything that keeps automations safe is here, away from Obsidian so it can be tested:
 * a rule never answers its own write, a chain of rules setting each other off stops after
 * three, one note is not run for more often than its rule allows, and a burst of runs that can
 * be a loop pauses its rule.
 */

/** A rule set off by a rule set off by a rule is as deep as it goes. */
export const MAX_CHAIN = 3
const MAX_PER_NOTE = 30
const MAX_PER_RULE = 5000
const CONCURRENCY = 4
const SLOT_LEASE_MS = 10_000

export interface EngineDeps {
  rules(): AutomationRule[]
  /** False while automations must not run at all — the settings failed to load, say. */
  canRun(): boolean
  /** Runs the rule's script. `chain` is to be carried by whatever the script writes. */
  run(rule: AutomationRule, event: AutomationEvent, chain: string[]): Promise<void>
  notify(message: string): void
}

/** Whether a vault path sits under a folder, at any depth. `Films` does not hold `Filmsy/`. */
function isInside(path: string, folder: string): boolean {
  const prefix = folder.trim().replace(/^\/+|\/+$/g, '')
  return prefix !== '' && path.startsWith(prefix + '/')
}

const text = (value: unknown): string => {
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return value == null ? '' : JSON.stringify(value)
}

function propertyHolds(fm: Frontmatter | null, property: string, value: string): boolean {
  const actual = fm?.[property.trim()]
  const values = Array.isArray(actual) ? actual : [actual]
  const wanted = value.trim().toLowerCase()
  if (!wanted) return values.some((v) => text(v) !== '')
  return values.some((v) => text(v).toLowerCase() === wanted)
}

/** Whether this rule is about this change, before any question of how often. */
export function ruleMatches(rule: AutomationRule, change: NoteChange): boolean {
  if (!rule.enabled || !rule.scriptName) return false
  if (!change.kinds.includes(rule.event)) return false
  if (change.origin === 'external' && !rule.includeExternal) return false

  if (!isTaskKind(rule.event) && rule.noteTypes.length) {
    const type = change.type.trim().toLowerCase()
    if (!rule.noteTypes.some((t) => t.trim().toLowerCase() === type)) return false
  }
  if (rule.folders.length && !rule.folders.some((folder) => isInside(change.path, folder))) {
    return false
  }
  if (rule.property.trim()) {
    const fm = change.after ?? change.before
    if (!propertyHolds(fm, rule.property, rule.value)) return false
  }
  return true
}

interface RuleRuns {
  entries: { at: number; path: string }[]
  byPath: Map<string, number>
}

/** Several changes waited out as one: from the first one's before to the last one's after. */
function fold(first: NoteChange, next: NoteChange): NoteChange {
  return {
    ...next,
    kinds: [...new Set([...first.kinds, ...next.kinds])],
    before: first.before,
    changed: [...new Set([...first.changed, ...next.changed])],
    bodyChanged: first.bodyChanged || next.bodyChanged,
  }
}

export class AutomationEngine {
  private cooldown = new Map<string, number>()
  private running = new Set<string>()
  private ruleVersions = new Map<string, string>()
  private recent = new Map<string, RuleRuns>()
  private paused = new Set<string>()
  private queue = new Map<string, { rule: AutomationRule; change: NoteChange }>()
  private leases = new Set<number>()

  get pendingRuns(): number {
    return this.queue.size
  }
  private active = 0

  constructor(private readonly deps: EngineDeps) {}

  handle(change: NoteChange): void {
    if (!this.deps.canRun()) return
    if (change.chain.length >= MAX_CHAIN) {
      console.debug('[Abele] automation chain cut', change.chain, change.path)
      return
    }
    for (const rule of this.deps.rules()) {
      if (this.paused.has(rule.id) || change.chain.includes(rule.id)) continue
      if (!ruleMatches(rule, change)) continue
      const key = this.key(rule, change)
      const queued = this.queue.get(key)
      this.queue.set(key, { rule, change: queued ? fold(queued.change, change) : change })
    }
    this.drain()
  }

  refreshRules(): void {
    const next = new Map(
      this.deps
        .rules()
        .filter((rule) => rule.enabled && rule.scriptName)
        .map((rule) => [rule.id, JSON.stringify(rule)])
    )
    const changed = (id: string) => !next.has(id) || this.ruleVersions.get(id) !== next.get(id)
    for (const [key, { rule }] of this.queue) if (changed(rule.id)) this.queue.delete(key)
    for (const id of this.ruleVersions.keys()) {
      if (!changed(id)) continue
      this.recent.delete(id)
      this.paused.delete(id)
      for (const [key, timer] of this.cooldown) {
        if (!key.startsWith(id + '\u0000')) continue
        window.clearTimeout(timer)
        this.cooldown.delete(key)
      }
    }
    this.ruleVersions = next
    this.drain()
  }

  reset(): void {
    this.queue.clear()
    this.paused.clear()
    this.recent.clear()
    for (const timer of this.cooldown.values()) window.clearTimeout(timer)
    this.cooldown.clear()
  }

  dispose(): void {
    this.reset()
    for (const timer of this.leases) window.clearTimeout(timer)
  }

  private key(rule: AutomationRule, change: NoteChange): string {
    return rule.id + '\u0000' + change.path
  }

  private drain(): void {
    if (!this.deps.canRun()) return
    for (const [key, { rule, change }] of this.queue) {
      if (this.active >= CONCURRENCY) break
      if (this.running.has(key) || this.cooldown.has(key)) continue
      this.queue.delete(key)
      if (this.paused.has(rule.id) || !this.admit(rule, change.path)) continue
      this.start(key, rule, change)
    }
  }

  private start(key: string, rule: AutomationRule, change: NoteChange): void {
    if (rule.throttleSeconds > 0) {
      this.cooldown.set(
        key,
        window.setTimeout(() => {
          this.cooldown.delete(key)
          this.drain()
        }, rule.throttleSeconds * 1000)
      )
    }
    this.running.add(key)
    this.active++
    const release = () => {
      if (!this.leases.delete(timer)) return
      window.clearTimeout(timer)
      this.active--
      this.drain()
    }
    const timer = window.setTimeout(release, SLOT_LEASE_MS)
    this.leases.add(timer)
    void this.run(rule, change).finally(() => {
      this.running.delete(key)
      release()
      this.drain()
    })
  }

  private admit(rule: AutomationRule, path: string): boolean {
    const now = Date.now()
    let recent = this.recent.get(rule.id)
    if (!recent) {
      recent = { entries: [], byPath: new Map() }
      this.recent.set(rule.id, recent)
    }
    while (recent.entries.length && recent.entries[0].at <= now - 60_000) {
      const expired = recent.entries.shift().path
      const count = recent.byPath.get(expired)
      if (count === 1) recent.byPath.delete(expired)
      else recent.byPath.set(expired, count - 1)
    }
    const count = recent.byPath.get(path) ?? 0
    if (count >= MAX_PER_NOTE || recent.entries.length >= MAX_PER_RULE) {
      this.paused.add(rule.id)
      this.recent.delete(rule.id)
      this.deps.notify(
        t('screens.automation.paused', {
          name: rule.name || rule.scriptName,
          path,
        })
      )
      return false
    }
    recent.entries.push({ at: now, path })
    recent.byPath.set(path, count + 1)
    return true
  }

  private async run(rule: AutomationRule, change: NoteChange): Promise<void> {
    const { chain, ...rest } = change
    const event: AutomationEvent = {
      ...rest,
      kind: rule.event,
      rule: { id: rule.id, name: rule.name },
    }
    try {
      await this.deps.run(rule, event, [...chain, rule.id])
    } catch (err) {
      console.error(`[Abele] automation "${rule.name}" failed`, err)
    }
  }
}
