import { GlobalStore } from '@/stores/GlobalStore'

/**
 * The tool calls this device has started, by the chat's own id and the call's.
 *
 * A chat can have two files: one that refused a save, and the separate one it went on in. The
 * first still shows the call as waiting, and only something kept outside both can say it ran.
 */
const KEY = 'abele-started-calls-v1'
const LIMIT = 500

const entry = (chat: string, call: string) => JSON.stringify([chat, call])

function read(): string[] {
  const saved: unknown = GlobalStore.getInstance().app.loadLocalStorage(KEY)
  return Array.isArray(saved) ? saved.filter((item) => typeof item === 'string') : []
}

export function callStarted(chat: string, call: string): boolean {
  return read().includes(entry(chat, call))
}

export function noteCallStarted(chat: string, call: string): void {
  const item = entry(chat, call)
  const kept = read().filter((other) => other !== item)
  GlobalStore.getInstance().app.saveLocalStorage(KEY, [...kept, item].slice(-LIMIT))
}
