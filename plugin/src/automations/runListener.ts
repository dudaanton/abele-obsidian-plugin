import type { BackgroundTasks, ListenerPage } from './BackgroundTasks'
import { pause, retryAfter } from './httpRetry'

export interface ListenerCall {
  op: 'poll' | 'ack'
  uuid: string
  device: string
  params: Record<string, unknown>
  cursor?: string
  interactive: boolean
}

export class ListenerHttpError extends Error {
  constructor(
    readonly status: number,
    readonly delay?: string
  ) {
    super('Listener request failed: ' + status)
  }
}

export async function runListener(
  tasks: BackgroundTasks,
  id: string,
  signal: AbortSignal,
  interactive: boolean,
  execute: (call: ListenerCall) => Promise<unknown>,
  wait = pause
) {
  let failures = 0
  while (!signal.aborted) {
    const task = (await tasks.commands()).find((t) => t.id === id)
    if (!task?.listener || task.command?.stopRequested || signal.aborted) return
    const { device, params, received } = task.listener
    const call = (op: ListenerCall['op'], cursor?: string) => {
      signal.throwIfAborted()
      const prompt = interactive && op === 'poll'
      if (op === 'poll') interactive = false
      return execute({
        op,
        uuid: id,
        device,
        params: structuredClone(params),
        cursor,
        interactive: prompt,
      })
    }
    try {
      const cursor = await tasks.nextConfirmation(id)
      if (cursor !== undefined) {
        const result = await call('ack', cursor)
        signal.throwIfAborted()
        if (result !== true && result !== undefined) throw new Error('Invalid acknowledgement')
        await tasks.confirmPage(id, cursor)
        failures = 0
        continue
      }
      const page = (await call('poll', received)) as ListenerPage
      signal.throwIfAborted()
      await tasks.receivePage(id, received, page)
      await tasks.observeCommand(id, 'running')
      failures = 0
      if (!page.more && !page.items.length) await wait(1000, signal)
    } catch (error) {
      if (signal.aborted) return
      const status = error instanceof ListenerHttpError ? error.status : undefined
      const full = error instanceof Error && error.message === 'Listener queue full'
      const retry =
        full ||
        status === 0 ||
        status === 408 ||
        status === 409 ||
        status === 429 ||
        (status !== undefined && status >= 500)
      await tasks.observeCommand(
        id,
        full
          ? 'listener_full'
          : status === 409
            ? 'listener_conflict'
            : retry
              ? 'listener_offline'
              : 'listener_attention',
        false,
        status
      )
      if (!retry) return
      const hint = error instanceof ListenerHttpError ? retryAfter(error.delay) : 0
      const delay = Math.min(60000, 1000 * 2 ** failures++ * (1 + Math.random() / 4))
      await wait(Math.max(delay, hint), signal).catch((err) => {
        if (!signal.aborted) throw err
      })
    }
  }
}
