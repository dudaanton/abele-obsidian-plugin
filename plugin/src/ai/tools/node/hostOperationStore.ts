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
