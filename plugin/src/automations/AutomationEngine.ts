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

interface Slot {
  pending: NoteChange | null
  timer: number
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
  private slots = new Map<string, Slot>()
  private recent = new Map<string, RuleRuns>()
  private paused = new Set<string>()
  private queue: { rule: AutomationRule; change: NoteChange }[] = []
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
      this.throttle(rule, change)
    }
  }

  /** Lifts a pause and forgets the per-note waits: the rules were just changed. */
  reset(): void {
    this.queue = []
    this.paused.clear()
    this.recent.clear()
    for (const slot of this.slots.values()) if (slot.timer) window.clearTimeout(slot.timer)
    this.slots.clear()
  }

  dispose(): void {
    this.reset()
  }

  private throttle(rule: AutomationRule, change: NoteChange): void {
    const ms = rule.throttleSeconds * 1000
    if (ms > 0) {
      const key = `${rule.id}\u0000${change.path}`
      const existing = this.slots.get(key)
      if (existing) {
        existing.pending = existing.pending ? fold(existing.pending, change) : change
        return
      }
      const slot: Slot = {
        pending: null,
        timer: window.setTimeout(() => {
          this.slots.delete(key)
          const current = this.deps.rules().find((candidate) => candidate.id === rule.id)
          if (
            slot.pending &&
            current &&
            !this.paused.has(rule.id) &&
            this.deps.canRun() &&
            ruleMatches(current, slot.pending)
          ) {
            this.throttle(current, slot.pending)
          }
        }, ms),
      }
      this.slots.set(key, slot)
    }
    this.queue.push({ rule, change })
    this.drain()
  }

  private drain(): void {
    while (this.active < CONCURRENCY && this.queue.length && this.deps.canRun()) {
      const { rule, change } = this.queue.shift()
      if (this.paused.has(rule.id) || !this.admit(rule, change.path)) continue
      this.active++
      void this.run(rule, change).finally(() => {
        this.active--
        this.drain()
      })
    }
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
