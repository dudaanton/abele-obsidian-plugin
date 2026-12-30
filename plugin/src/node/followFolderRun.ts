import type { HostClient } from '@abele/node-client'
import { createFolderRunOutput } from './folderRunOutput'

/** Observe a known node run while its original operation owns the result. */
export async function followFolderRun<T>(
  pending: Promise<T>,
  client: Pick<HostClient, 'call'>,
  chatId: string,
  runId: string,
  guard: () => void,
  publish: (output: string, stop?: () => Promise<void>) => void
): Promise<T> {
  let finished = false
  let state = 'running'
  let advanced = false
  let timer: number | undefined
  let wake: (() => void) | undefined
  const stop = async () => {
    guard()
    await client.call('host.v1.cancel', { chat_id: chatId, run_id: runId })
  }
  let lastOutput: string | undefined
  let lastStop: typeof stop | undefined
  const read = createFolderRunOutput(runId, async (cursor) => {
    const page = await client.call('host.v1.status', {
      chat_id: chatId,
      run_id: runId,
      cursor,
      wait_ms: finished || state !== 'running' ? 0 : 1000,
    })
    state = page.state
    advanced = page.next > cursor
    return page
  })
  const observe = async (draining = false) => {
    for (;;) {
      guard()
      try {
        const output = await read()
        guard()
        const control = !finished && state === 'running' ? stop : undefined
        if (output !== lastOutput || control !== lastStop) {
          lastOutput = output
          lastStop = control
          publish(output, control)
        }
        if (draining ? !advanced : finished || (state !== 'running' && !advanced)) return
      } catch (error) {
        const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined
        if (code !== 'not_found') throw error
        if (finished) return
        await new Promise<void>((resolve) => {
          wake = resolve
          timer = window.setTimeout(resolve, 250)
        })
      }
    }
  }
  const logFailure = (error: unknown) =>
    console.debug('[Abele node] Folder command output unavailable', error)
  const observation = observe().catch(logFailure)
  try {
    return await pending
  } finally {
    finished = true
    window.clearTimeout(timer)
    wake?.()
    await observation
    await observe(true).catch(logFailure)
  }
}
