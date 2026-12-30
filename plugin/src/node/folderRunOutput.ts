import type { HostRun } from '@abele/node-protocol'

/** Follow the node sequence while retaining only the visible output tail. */
export function createFolderRunOutput(
  runId: string,
  read: (cursor: number) => Promise<Pick<HostRun, 'run_id' | 'chunks' | 'next'>>
) {
  let cursor = 0
  let output = ''
  return async () => {
    const page = await read(cursor)
    if (page.run_id !== runId || page.next < cursor)
      throw new Error('Node command output no longer matches the run')
    if (page.next > cursor) {
      cursor = page.next
      output = (output + page.chunks.map(({ text }) => text).join('')).slice(-16_384)
    }
    return output
  }
}
