import { responseSchema } from '@abele/channel-protocol'
import type { NodeClient } from '@abele/node-client'
import { NodeEventSchema } from '@abele/node-protocol'
import type { BackgroundTasks, TaskRecord } from '@/automations/BackgroundTasks'

export interface CommandStream {
  node: string
  stream: string
  run: string
}

export interface CommandCheckpoint {
  cursor: number
  stdout: string
  stderr: string
  fragmentOrder?: ('stdout' | 'stderr')[]
}

interface CommandEvent {
  node_id: string
  stream_id: string
  seq: number
  type: string
  data: Record<string, unknown>
}

const terminalStates = new Set([
  'exited',
  'failed',
  'cancelled',
  'timed_out',
  'denied',
  'outcome_unknown',
])

/** Validate the whole stream before interpreting any matching command events. */
export function decodeCommandPage(
  identity: CommandStream,
  previous: CommandCheckpoint,
  events: readonly CommandEvent[]
): { checkpoint: CommandCheckpoint; records: TaskRecord[] } {
  const fragmentOrder = [
    ...(previous.fragmentOrder ??
      (['stdout', 'stderr'] as const).filter((stream) => previous[stream])),
  ]
  const checkpoint = { ...previous, fragmentOrder }
  const records: TaskRecord[] = []
  for (const [index, event] of events.entries()) {
    if (event.node_id !== identity.node || event.stream_id !== identity.stream)
      throw new Error('Command journal identity mismatch')
    if (event.seq !== previous.cursor + index + 1) throw new Error('Command journal gap')
  }
  for (const event of events) {
    checkpoint.cursor = event.seq
    const { run_id, stream, text, state, exit_code } = event.data
    if (run_id !== identity.run) continue
    if (
      event.type === 'command.output' &&
      (stream === 'stdout' || stream === 'stderr') &&
      typeof text === 'string'
    ) {
      const lines = (checkpoint[stream] + text).split('\n')
      checkpoint[stream] = lines.pop() ?? ''
      if (lines.length || !checkpoint[stream]) {
        const previousIndex = fragmentOrder.indexOf(stream)
        if (previousIndex >= 0) fragmentOrder.splice(previousIndex, 1)
      }
      if (checkpoint[stream] && !fragmentOrder.includes(stream)) fragmentOrder.push(stream)
      for (const line of lines) records.push({ kind: stream, text: line.replace(/\r$/, '') })
    }
    if (
      event.type === 'command.updated' &&
      typeof state === 'string' &&
      terminalStates.has(state)
    ) {
      for (const kind of fragmentOrder) {
        if (checkpoint[kind]) records.push({ kind, text: checkpoint[kind] })
        checkpoint[kind] = ''
      }
      fragmentOrder.length = 0
      records.push({ kind: 'exit', code: typeof exit_code === 'number' ? exit_code : null })
      break
    }
  }
  return { checkpoint, records }
}

export interface CommandJournal {
  head(stream: string): Promise<number>
  read(stream: string, after: number, limit: number): Promise<readonly CommandEvent[]>
}

/** Pull from the persisted cursor, independent of the UI subscription. */
export async function drainCommandJournal(
  journal: CommandJournal,
  identity: CommandStream,
  start: CommandCheckpoint,
  commit: (checkpoint: CommandCheckpoint, records: readonly TaskRecord[]) => Promise<void>
): Promise<void> {
  const head = await journal.head(identity.stream)
  if (head < start.cursor) throw new Error('Command journal head moved backwards')
  let checkpoint = start
  while (checkpoint.cursor < head) {
    const limit = Math.min(256, head - checkpoint.cursor)
    const page = await journal.read(identity.stream, checkpoint.cursor, limit)
    if (!page.length || page.length > limit) throw new Error('Command journal gap')
    const decoded = decodeCommandPage(identity, checkpoint, page)
    await commit(decoded.checkpoint, decoded.records)
    checkpoint = decoded.checkpoint
    if (decoded.records.some((record) => record.kind === 'exit')) return
  }
}

export function commandJournal(client: NodeClient): CommandJournal {
  return {
    head: (stream) => client.head(stream),
    async read(stream, after, limit) {
      const raw = await client.request('stream.read', {
        stream_id: stream,
        after_seq: after,
        limit,
      })
      if (!Array.isArray(raw)) throw new Error('Invalid command journal page')
      return raw.map((entry) => {
        const event = responseSchema(NodeEventSchema).parse(entry)
        const data = event.data
        return {
          ...event,
          data: data && typeof data === 'object' ? (data as Record<string, unknown>) : {},
        }
      })
    },
  }
}

export async function collectBackgroundCommand(
  tasks: BackgroundTasks,
  taskId: string,
  identity: CommandStream,
  journal: CommandJournal,
  current = () => true
): Promise<void> {
  const start = await tasks.checkpoint(taskId)
  if (!start || !current()) return
  let after = start.cursor
  await drainCommandJournal(journal, identity, start, async (checkpoint, records) => {
    if (!current()) throw new Error('Background command reader closed')
    await tasks.ingest(taskId, after, checkpoint.cursor, records, checkpoint)
    after = checkpoint.cursor
  })
}
