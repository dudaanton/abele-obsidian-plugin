import { z } from 'zod'

const record = z.strictObject({
  id: z.uuid(),
  node: z.string(),
  operation: z.enum(['write', 'edit', 'run']),
})

interface HostOperationStorage {
  loadLocalStorage(key: string): unknown
  saveLocalStorage(key: string, value: unknown): void
}
const keyOf = (chat: string, call: string) => `abele.host-operation:${JSON.stringify([chat, call])}`
const confirmedKey = 'abele.host-operation-confirmed'
const confirmedEntry = z.object({ key: z.string(), id: z.uuid(), at: z.number() })
const retentionMs = 7 * 86400000
const confirmedLimit = 256

export function confirmHostOperation(
  storage: HostOperationStorage,
  chat: string,
  call: string,
  id: string,
  now = Date.now()
): void {
  const key = keyOf(chat, call)
  const stored = record.safeParse(storage.loadLocalStorage(key))
  if (!stored.success || stored.data.id !== id) return
  const index = confirmedEntry.array().parse(storage.loadLocalStorage(confirmedKey) ?? [])
  if (!index.some((entry) => entry.key === key && entry.id === id)) index.push({ key, id, at: now })
  const keep = index.filter((entry) => now - entry.at < retentionMs).slice(-confirmedLimit)
  const retained = new Set(keep)
  for (const entry of index) {
    if (retained.has(entry)) continue
    const saved = record.safeParse(storage.loadLocalStorage(entry.key))
    if (saved.success && saved.data.id === entry.id) storage.saveLocalStorage(entry.key, null)
  }
  storage.saveLocalStorage(confirmedKey, keep)
}

export function findHostOperation(
  storage: HostOperationStorage,
  chat: string,
  call: string,
  node: string,
  operation: z.infer<typeof record>['operation']
) {
  const saved = storage.loadLocalStorage(keyOf(chat, call))
  if (saved == null) return undefined
  const previous = record.parse(saved)
  if (previous.node !== node || previous.operation !== operation)
    throw new Error('Node operation identity changed')
  return previous.id
}

export function reserveHostOperation(
  storage: HostOperationStorage,
  chat: string,
  call: string,
  node: string,
  operation: z.infer<typeof record>['operation']
) {
  const prior = findHostOperation(storage, chat, call, node, operation)
  if (prior) return { id: prior, repeated: true }
  const key = keyOf(chat, call)
  const id = crypto.randomUUID()
  storage.saveLocalStorage(key, { id, node, operation })
  if (record.parse(storage.loadLocalStorage(key)).id !== id)
    throw new Error('Could not retain the node operation')
  return { id, repeated: false }
}
