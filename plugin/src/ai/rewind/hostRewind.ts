import type { HostClient } from '@abele/node-client'

interface HostRewindConnection {
  client: Pick<HostClient, 'call'>
  check(): void
}

export async function prepareHostRestore(
  connection: HostRewindConnection,
  chatId: string,
  changeIds: string | readonly string[]
) {
  const newestFirst =
    typeof changeIds === 'string' ? [changeIds] : [...new Set(changeIds)].reverse()
  const [newest, ...older] = newestFirst
  if (!newest) throw new Error('Node rewind has no changes')
  const preview = await previewHostRewind(connection, chatId, newest)
  for (const changeId of older) {
    const after = await readHostSide(connection, chatId, changeId, 'after')
    if (after.path !== preview.path || after.text !== preview.before) {
      preview.canRestore = false
      break
    }
    const before = await readHostSide(connection, chatId, changeId, 'before')
    if (before.path !== preview.path) throw new Error('Node rewind path changed')
    preview.before = before.text
  }
  let submitted: Promise<void> | undefined
  return {
    ...preview,
    restore(this: void) {
      if (!preview.canRestore) return Promise.reject(new Error('Node file cannot be restored'))
      return (submitted ??= (async () => {
        let restored = 0
        try {
          for (const changeId of newestFirst) {
            connection.check()
            await connection.client.call('host.v1.restore', {
              chat_id: chatId,
              change_id: changeId,
              op_id: crypto.randomUUID(),
            })
            restored++
            connection.check()
          }
        } catch (error) {
          if (restored === 0) throw error
          throw new Error(
            `Node rewound ${restored} of ${newestFirst.length} edits before stopping`,
            {
              cause: error,
            }
          )
        }
      })())
    },
  }
}

export async function previewHostRewind(
  connection: HostRewindConnection,
  chatId: string,
  changeId: string
) {
  const before = await readHostSide(connection, chatId, changeId, 'before')
  const current = await readHostSide(connection, chatId, changeId, 'current')
  if (before.path !== current.path) throw new Error('Node rewind path changed')
  return {
    path: current.path,
    before: before.text,
    current: current.text,
    canRestore: before.canRestore && current.canRestore,
  }
}

async function readHostSide(
  connection: HostRewindConnection,
  chatId: string,
  changeId: string,
  side: 'before' | 'current' | 'after'
) {
  let offset = 1
  let path: string | undefined
  let canRestore = true
  const chunks: string[] = []
  let length = 0
  for (let count = 0; count < 128; count++) {
    connection.check()
    const page = await connection.client.call('host.v1.preview', {
      chat_id: chatId,
      change_id: changeId,
      side,
      offset,
    })
    connection.check()
    if ((path !== undefined && path !== page.path) || page.offset !== offset)
      throw new Error('Node rewind preview changed while paging')
    path = page.path
    canRestore &&= page.can_restore
    if (page.text === null) {
      if (offset !== 1 || page.next !== undefined) throw new Error('Invalid node rewind preview')
      return { path, text: null, canRestore }
    }
    length += page.text.length
    if (length > 2 * 1024 * 1024) throw new Error('Node rewind preview is too large')
    chunks.push(page.text)
    if (page.next === undefined) return { path, text: chunks.join(''), canRestore }
    if (page.next <= offset) throw new Error('Node rewind cursor did not advance')
    offset = page.next
  }
  throw new Error('Node rewind preview has too many pages')
}
