import { shallowRef } from 'vue'
import type { V2EngineClient } from '@abele/sync-sdk/core'
import type { SyncState } from './status'
import { tokenUi } from './tokenUi'

/** What a record says when its sync gets through, or is getting through. */
const MOVING = ['idle', 'syncing', 'joining']

/** Shared selection for native history/trash; its identity remains local to this device. */
export const historyConnection = shallowRef<string | null>(null)
export function tokenHistory() {
  const ui = tokenUi.value
  // The running records behind a connection: a set's items sync apart, some with no row.
  const liveOf = (one: string) =>
    ui
      ? ui.connectionRecords(one).flatMap((record) => {
          const live = ui.runtimes.get(record)
          return live?.historyClient ? [live] : []
        })
      : []
  // What was chosen may have been disconnected since; one that only is not running stays chosen.
  const chosen = historyConnection.value
  const present =
    chosen !== null &&
    (ui?.runtimes.has(chosen) || ui?.registry.records().some((one) => one.id === chosen))
  const id = present ? chosen : ui?.rows.value.find((one) => liveOf(one.id).length > 0)?.id
  const live = id ? liveOf(id) : []
  const runtime = live[0]
  const isAsked = (one: (typeof live)[number], clients?: readonly V2EngineClient[]) =>
    !clients || (!!one.historyClient && clients.includes(one.historyClient))
  return {
    client: () => runtime?.historyClient ?? null,
    /** One for each running item: together they reach everything the connection syncs. */
    clients: () => live.flatMap((one) => (one.historyClient ? [one.historyClient] : [])),
    entryFor: async (path: string) => runtime?.entryFor?.(path) ?? null,
    /** Sync the items these clients belong to, or all of them. */
    syncNow: async (clients?: readonly V2EngineClient[]) => {
      for (const one of live) if (isAsked(one, clients)) await one.sync()
    },
    /**
     * How the items these clients belong to stand. The visible row cannot say it: it is idle
     * while one item is, though the item asked about is paused and its sync did nothing.
     */
    stateOf: (clients: readonly V2EngineClient[]): SyncState => {
      const asked = ui
        ? ui.registry.records().filter((record) => {
            const running = ui.runtimes.get(record.id)
            return !!running && live.includes(running) && isAsked(running, clients)
          })
        : []
      // A pause can leave an earlier status on the record; nothing arrives before the resume.
      if (asked.some((one) => one.paused || one.status === 'paused')) return 'paused'
      if (asked.some((one) => one.status === 'offline')) return 'offline'
      return asked.length && asked.every((one) => MOVING.includes(one.status)) ? 'idle' : 'error'
    },
    note: (_text: string) => {},
    status: {
      value: {
        get state() {
          if (!id) return 'disconnected'
          const own = (one: { id: string }) => one.id === id
          return (ui?.rows.value.find(own) ?? ui?.registry.records().find(own))?.status ?? 'error'
        },
      },
    },
    connection: { value: { vaultId: id ?? 'disconnected' } },
  }
}
