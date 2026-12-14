import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

// Whole-file leases predate declared gesture bounds. Give them a finite allowance;
// never let a stalled owner, or later arrivals, extend an admission indefinitely.
export const MAX_ADMISSION_MS = 1_800_000
const LEGACY_TURN_MS = 600_000
const MARGIN_MS = 30_000

function read(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    // Tickets disappear atomically on admission and cancellation.
    return undefined
  }
}

export function schedulerAdmission(root, pid, gestureMs) {
  if (!root) return { queue: [] }
  const queue = ['machine', 'native'].flatMap((lane) => {
    try {
      return readdirSync(join(root, 'queue', lane))
        .filter((name) => /^\d+\.json$/.test(name))
        .sort()
        .flatMap((ticket) => {
          const entry = read(join(root, 'queue', lane, ticket))
          return entry?.owner ? [{ lane, ticket, ...entry }] : []
        })
    } catch {
      return []
    }
  })
  const own = queue.find((entry) => entry.owner.pid === pid)
  const owner = read(join(root, 'native.json'))
  if (!own) return { owner, queue }
  const ahead = queue.filter((entry) => entry.ticket < own.ticket && entry.owner.pid !== pid)
  const owners = new Map()
  if (owner && owner.pid !== pid) owners.set(owner.pid, owner)
  for (const entry of ahead) owners.set(entry.owner.pid, entry.owner)
  const turnMs = (owner) => {
    const declared = Number(owner.max_seconds) * 1000
    return Number.isFinite(declared) && declared > 0
      ? Math.min(MAX_ADMISSION_MS, declared)
      : owner.scope === 'gesture'
        ? gestureMs
        : LEGACY_TURN_MS
  }
  const budgetMs = Math.min(
    MAX_ADMISSION_MS,
    MARGIN_MS + [...owners.values()].reduce((sum, owner) => sum + turnMs(owner), 0)
  )
  return { owner, queue: ahead, budgetMs, position: own.lane + '/' + own.ticket }
}
