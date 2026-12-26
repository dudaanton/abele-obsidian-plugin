import { AsyncLocalStorage } from 'node:async_hooks'
import { GlobalStore } from '@/stores/GlobalStore'
/**
 * Random lives of one or two chats: everything a person does in a chat, mixed with everything
 * that can go wrong with its file, and what must hold whatever the order.
 *
 * The session, the log and the storage are the real ones. Stand-ins are the model, the clock and
 * the disk: an in-memory vault whose every write can fail before, in the middle of or after its
 * bytes, not settle for a while, or be the last thing the app did before it was killed. A killed
 * app is one whose every further call to the disk never returns; the next one starts from the
 * bytes it left, with a vault, a storage and sessions of its own.
 *
 * A run is a list of steps, each with a number everything random in it comes from. A step means
 * the same whatever stands before it, so a failing run is made smaller by leaving steps out.
 */
import { IDBFactory } from 'fake-indexeddb'
import { vi } from 'vitest'
import { Notice, Platform, type TFile, type App } from 'obsidian'
import { ChatSession } from '@/ai/ChatSession'
import { ChatService } from '@/ai/ChatService'
import { ChatStorage } from '@/ai/ChatStorage'
import { ChatTranscript } from '@/ai/session/ChatTranscript'
import { CommentService } from '@/ai/CommentService'
import { AgentsService } from '@/agents/AgentsService'
import { chatCopyPath } from '@/ai/chatCopy'
import { encodeRewriteCopy } from '@/ai/chatRewriteIdentity'
import { ChatLogWriter, parseChat, serializeChat, type ChatSnapshot } from '@/ai/ChatLog'
import { ChatSummarizer } from '@/ai/ChatSummarizer'
import { AgentRegistry } from '@/ai/agents/AgentRegistry'
import { AbeleConfig } from '@/services/AbeleConfig'
import { DEFAULT_AI_SETTINGS, type ChatMessage, type ChatMetadata } from '@/ai/types'
import type { SessionOverrides } from '@/ai/agents/types'
import { chatSettingCases } from './chatSettingCases'
import { CHAT_SETTINGS } from '@/ai/session/joinChatSettings'
import { nodeScopeResourceKey } from '@/ai/nodeScope'
import { ChatMetadataIntent } from '@/ai/session/ChatMetadataIntent'
import type { AgentTool, Message, ToolCallContent } from '@/ai/client'
import { BoundedVaultIo } from '@/sync/boundedVaultIo'
import * as dialogs from '@/components/obsidian/dialogs'
import * as vaultPorts from '@/sync/vaultPathLinks'
import type { FakeApp } from './fakeVault'
import { useVault } from './testEnv'
import { model, phoneLimits, type ModelAnswer } from './chatChaosModel'

export type Step = [StepName, number]

export interface Run {
  steps: Step[]
  /** Characters the first message is padded with: a long chat is saved another way. */
  padding?: number
  turns?: number
  phone?: boolean
  deviceTabs?: number
  /** Whether the host offers the port a long chat is appended through. */
  native?: boolean
}

/** Repeatable numbers: the same seed, the same life. */
export function random(seed: number) {
  let state = (Math.imul(seed, 2654435761) >>> 0) + 1
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return {
    next,
    int: (n: number) => Math.floor(next() * n),
    chance: (p: number) => next() < p,
    pick: <T>(from: readonly T[]): T => from[Math.floor(next() * from.length)],
  }
}
type Random = ReturnType<typeof random>

const FIRST = 'Samples/Sample.abchat'
const OTHER = 'Samples/Another.abchat'
const COPIES = '.obsidian/plugins/abele/chat-backups'
const encoder = new TextEncoder()
const decoder = new TextDecoder()
const never = () => new Promise<never>(() => {})
const macrotask = () => new Promise<void>((resolve) => setImmediate(resolve))
const noop = () => {}

function join(a: Uint8Array, b: Uint8Array): Uint8Array {
  const whole = new Uint8Array(a.length + b.length)
  whole.set(a)
  whole.set(b, a.length)
  return whole
}

function startsWith(whole: Uint8Array, start: Uint8Array): boolean {
  return Buffer.compare(whole.subarray(0, start.length), start) === 0
}

/** What must not go missing of a message: its text, its result once it has one, its marks. */
interface Said {
  text: string
  result?: string
  marks: string[]
}
const saidIn = (message: ChatMessage): Said => ({
  text: message.content,
  result: message.toolResult,
  marks: (message.highlights ?? []).map(({ quote, start, color }) =>
    JSON.stringify([quote, start, color])
  ),
})
const covers = (saved: Said, found: Said | undefined) =>
  !!found &&
  saved.text === found.text &&
  (saved.result === undefined || saved.result === found.result) &&
  (saved.marks.every((mark) => found.marks.includes(mark)) || marksMayGo.has(found))

/** A row of the model's history, as it is told from every other one. */
function rowKey(row: Message): string {
  const text =
    typeof row.content === 'string'
      ? row.content
      : row.content
          .map((part) =>
            part.type === 'text' ? part.text : part.type === 'toolCall' ? `call ${part.id}` : ''
          )
          .join('')
  const call = row.role === 'toolResult' ? row.toolCallId : ''
  return JSON.stringify([row.chatMessageId ?? null, row.role, call, text])
}
const textIn = (row: Message): string =>
  typeof row.content === 'string'
    ? row.content
    : row.content.map((part) => (part.type === 'text' ? part.text : '')).join('')
const isPerson = (message: ChatMessage) => message.role === 'user'

/** The note about the surroundings is made for each request, not something anybody said. */
const told = (row: Message) =>
  !(typeof row.content === 'string' && row.content.startsWith('Current context snapshot'))

/** Nothing tells a version from before a mark from one where somebody else took it off. */
const marksMayGo = new WeakSet<Said>()

interface Known {
  messages: Map<string, Said>
  rows: Set<string>
}
const nothing = (): Known => ({ messages: new Map(), rows: new Set() })
const knownFrom = (messages: ChatMessage[], rows: Message[]): Known => ({
  messages: new Map(messages.filter((m) => !m.draft).map((m) => [m.id, saidIn(m)])),
  rows: new Set(rows.filter(told).map(rowKey)),
})

/** The ids of every whole message record of a text, both texts of a safety copy included. */
function idsIn(text: string): Set<string> {
  const ids = new Set<string>()
  for (const line of text.split('\n')) {
    const at = line.indexOf('{"k":"msg"')
    if (at < 0) continue
    try {
      ids.add((JSON.parse(line.slice(at)) as { id: string }).id)
    } catch {
      // Cut short: it says nothing.
    }
  }
  return ids
}

interface Fault {
  mode: 'before' | 'middle' | 'after' | 'slow'
  kill?: boolean
  /** Writes let through first, and how many are hit after them. */
  skip: number
  times: number
  /** How much of the write lands. */
  cut: number
  /** Only a new file is hit. */
  creating?: boolean
  then?: Fault
}

/** Another version of a chat put in place while this app is in the middle of a write of it. */
interface Swap {
  /** Right before an append reaches the file, or this many calls to the disk after a write did. */
  after: number | null
  counting?: string
  make: (text: string, path: string) => string | null
}

interface Tab {
  session: ChatSession
  tag: string
  /** What this tab last showed as saved. */
  saved: Known
  /** What the file had when it was opened: a phone keeps only a part of a long one in memory. */
  found: Set<string>
  running: Set<Promise<void>>
  /** Where it was when the app was closed. */
  path?: string
}

interface Entry {
  bytes: Uint8Array
  mtime: number
}

export class Broken extends Error {}

/** A message a person typed, and what became of it. */
interface Typed {
  tab: Tab
  /** When the row it is told to the model in was made: a second one is a second send. */
  sent: Set<number>
  /** Some file has had it, waiting or said: from then on it may not go missing. */
  kept: boolean
  /** The app was started again since: it knows only what the files say. */
  restarted?: boolean
}

const SAFE_ACTIONS: ReadonlySet<string> = new Set([
  'wait',
  'minute',
  'wake',
  'letGo',
  'crash',
  'older',
  'foreign',
  'truncated',
  'removed',
  'back',
  'leftover',
  'unread',
  'fail',
  'refuse',
  'slow',
  'killed',
  'longer',
  'same',
  'unended',
  'remade',
])

const deviceScope = new AsyncLocalStorage<ChatChaos>()

export class ChatChaos {
  app!: FakeApp
  tabs: Tab[] = []
  /** What each step did, for the message of a failure. */
  readonly story: string[] = []
  private readonly disk = new Map<string, Entry>()
  private readonly folders = new Set<string>(['', '.obsidian', '.obsidian/plugins'])
  private readonly ids = new Map<string, Set<string>>()
  private readonly local = new Map<string, unknown>()
  private readonly versions = new Map<string, Uint8Array[]>()
  private readonly removed = new Map<string, Uint8Array>()
  private readonly ran = new Map<string, number>()
  private readonly slow = new Set<() => void>()
  private readonly files = new Map<string, TFile>()
  private life = { dead: false }
  private fault: Fault | null = null
  private swap: Swap | null = null
  private killed = false
  private clock = 1_000
  private made = 0
  /** A file was written, or put back, by somebody else. */
  private foreign = false
  private writes = 0
  private broken: string | null = null
  private answers: ModelAnswer[] = []
  private readonly typed = new Map<string, Typed>()
  /** How many times yet the whole history of a chat shown as pages cannot be read. */
  private unread = 0
  private unreadMet = 0
  private readonly onUnhandled = (reason: unknown) => {
    this.broken ??= `nobody handled ${String((reason as Error)?.message ?? reason)}`
  }
  private readonly phone: boolean
  private readonly deviceServices = new Map<object, unknown>()

  private service<T>(ctor: { prototype: T }): T {
    if (!this.deviceServices.has(ctor))
      this.deviceServices.set(ctor, Reflect.construct(ctor as unknown as new () => T, []))
    return this.deviceServices.get(ctor) as T
  }

  constructor(private readonly run: Run) {
    this.phone = !!run.phone
  }

  // ── The disk ──

  private text(path: string): string {
    return decoder.decode(this.disk.get(path)?.bytes ?? new Uint8Array())
  }

  /** Bytes land. What the plugin itself writes may never take away the only copy of a message. */
  private put(path: string, bytes: Uint8Array, own: boolean): void {
    const before = this.ids.get(path)
    const text = decoder.decode(bytes)
    const ids = idsIn(text)
    // Somebody else's version may be from before a mark, and nothing in it says so.
    const watched = own && !this.foreign && path.startsWith('Samples/')
    if (watched && this.text(path).includes('"highlights"')) {
      const marks = this.marksIn(text)
      for (const mark of (marks && this.marksIn(this.text(path))) ?? [])
        if (ids.has(mark.split(' ')[0]) && !marks!.includes(mark))
          this.broken ??= `a write to ${path} took away the mark ${mark}`
    }
    this.disk.set(path, { bytes, mtime: ++this.clock })
    this.ids.set(path, ids)
    if (own && before) this.checkKept(before, path)
  }

  private drop(path: string): void {
    this.disk.delete(path)
    this.ids.delete(path)
  }

  private checkGoing(path: string): void {
    const ids = this.ids.get(path)
    if (!ids) return
    this.ids.delete(path)
    this.checkKept(ids, path)
    this.ids.set(path, ids)
  }

  private checkKept(ids: Set<string>, path: string): void {
    // An attempt that failed leaves nothing behind, and an open chat still has it and says so.
    const open = new Set(
      this.tabs.flatMap(({ session }) => session.allChatMessages.map((message) => message.id))
    )
    for (const id of ids)
      if (!open.has(id) && ![...this.ids.values()].some((held) => held.has(id)))
        this.broken ??= `a write to ${path} took away the only copy of ${id}`
  }

  /** The marks on the messages of a text, which nothing here ever takes off again. Only the same
   * words marked once more get another mark in its place. */
  private marksIn(text: string): string[] | null {
    const { torn, damaged, messages } = parseChat(text)
    // A write cut short is undone, and whoever marked something in it is told so.
    if (torn || damaged) return null
    return messages.flatMap(({ id, highlights }) =>
      (highlights ?? []).map((mark) => `${id} ${mark.start} ${mark.quote}`)
    )
  }

  /** The app hears of it as it does of any change, in its own time. */
  private async swapNow(path: string): Promise<void> {
    const make = this.swap?.make
    this.swap = null
    const next = make && this.disk.has(path) ? make(this.text(path), path) : null
    if (next === null) return
    this.story.push('(swapped)')
    this.foreign = true
    await this.outside(path, encoder.encode(next))
  }

  private takeFault(creating = false): Fault | null {
    const { fault } = this
    if (!fault || (fault.creating && !creating) || fault.skip-- > 0) return null
    if (--fault.times <= 0) this.fault = fault.then ?? null
    return fault
  }

  /** A new app over the same disk. */
  private async boot(): Promise<void> {
    const app = useVault([])
    const life = { dead: false }
    this.app = app
    this.life = life
    this.files.clear()
    const { vault } = app
    const { adapter } = vault
    const indexed = vault as unknown as {
      create(path: string, content: string): Promise<TFile>
      rename(file: TFile, to: string): Promise<void>
    }
    const addToIndex = indexed.create.bind(vault)
    const moveInIndex = indexed.rename.bind(vault)
    const dropFromIndex = adapter.remove.bind(adapter)
    const hidden = (path: string) => path.startsWith('.')
    const statOf = (entry: Entry) => ({
      ctime: 1,
      mtime: entry.mtime,
      size: entry.bytes.length,
    })
    /** Every call yields, and one made by a killed app never comes back. */
    const alive = async () => {
      await Promise.resolve()
      if (life.dead) await never()
      const { swap } = this
      if (swap?.counting && swap.after !== null && --swap.after < 0)
        await this.swapNow(swap.counting)
    }
    const has = (path: string) => this.disk.has(path) || this.folders.has(path)
    const entryAt = (path: string): Entry => {
      const entry = this.disk.get(path)
      if (!entry) throw new Error(`Sample missing file: ${path}`)
      return entry
    }

    /** The app learns of what is on the disk now; a phone sometimes only later. */
    const notice = async (path: string, late = false) => {
      if (hidden(path)) return
      const entry = this.disk.get(path)
      const file = this.files.get(path)
      if (!entry) {
        if (!file) return
        await dropFromIndex(path)
        this.files.delete(path)
        app.emit('vault', 'delete', file)
        return
      }
      if (file) {
        const tell = () => {
          if (life.dead || this.files.get(path) !== file || !this.disk.has(path)) return
          file.stat = statOf(this.disk.get(path)!)
          app.emit('vault', 'modify', file)
        }
        if (late) setImmediate(tell)
        else tell()
        return
      }
      const made = await addToIndex(path, '')
      made.stat = statOf(entry)
      this.files.set(path, made)
      app.emit('vault', 'create', made)
    }
    this.notice = notice

    const land = async (path: string, bytes: Uint8Array) => {
      this.put(path, bytes, true)
      if (this.swap?.after != null && path.startsWith('Samples/')) this.swap.counting ??= path
      await notice(path, this.phone && this.clock % 3 === 0)
    }
    /** One write to the disk, and what may go wrong with it. */
    const write = async (path: string, make: () => Uint8Array, creating = false) => {
      await alive()
      const parent = path.slice(0, Math.max(path.lastIndexOf('/'), 0))
      if (!this.folders.has(parent)) throw new Error(`Sample missing folder: ${parent}`)
      this.writes++
      const fault = this.takeFault(creating)
      if (fault?.mode === 'slow') {
        await new Promise<void>((resolve) => this.slow.add(resolve))
        await alive()
      }
      const before = this.disk.get(path)?.bytes ?? new Uint8Array()
      const after = make()
      if (fault && fault.mode !== 'slow') {
        const from = startsWith(after, before) ? before.length : 0
        if (fault.mode === 'middle')
          await land(path, after.slice(0, from + Math.floor((after.length - from) * fault.cut)))
        if (fault.mode === 'after') await land(path, after)
        await this.fail(fault, life)
      }
      await land(path, after)
      await alive()
    }
    /** Something that happens whole or not at all: a name changes, no bytes are written. */
    const change = async (act: () => Promise<void> | void) => {
      await alive()
      this.writes++
      const fault = this.takeFault()
      if (fault?.mode === 'slow') {
        await new Promise<void>((resolve) => this.slow.add(resolve))
        await alive()
      } else if (fault) {
        if (fault.mode === 'after') await act()
        await this.fail(fault, life)
      }
      await act()
      await alive()
    }
    let last: Promise<unknown> = Promise.resolve()
    const queue = <T>(work: () => Promise<T>): Promise<T> => {
      const next = last.catch(noop).then(work)
      last = next
      return next
    }
    const copyOf = (bytes: Uint8Array) => bytes.slice().buffer as ArrayBuffer
    const move = async (from: string, to: string) => {
      const entry = entryAt(from)
      if (this.disk.has(to)) throw new Error('Destination file already exists!')
      this.disk.set(to, entry)
      this.ids.set(to, this.ids.get(from)!)
      this.disk.delete(from)
      this.ids.delete(from)
      const file = this.files.get(from)
      if (!file) return
      await moveInIndex(file, to)
      this.files.delete(from)
      this.files.set(to, file)
      app.emit('vault', 'rename', file, from)
    }

    app.loadLocalStorage = (key: string) => this.local.get(key) ?? null
    app.saveLocalStorage = (key: string, value: unknown) => {
      if (!life.dead) this.local.set(key, structuredClone(value))
    }
    Object.assign(app.workspace, { iterateAllLeaves: noop, getLeavesOfType: () => [] })
    const read = async (file: TFile) => {
      await alive()
      entryAt(file.path)
      return this.text(file.path)
    }
    Object.assign(vault, {
      read,
      cachedRead: read,
      readBinary: async (file: TFile) => (await alive(), copyOf(entryAt(file.path).bytes)),
      create: (path: string, content: string) =>
        queue(async () => {
          await alive()
          if (this.disk.has(path)) throw new Error('File already exists.')
          await write(path, () => encoder.encode(content), true)
          return this.files.get(path)!
        }),
      modify: (file: TFile, content: string) =>
        queue(() => write(file.path, () => (entryAt(file.path), encoder.encode(content)))),
      append: (file: TFile, data: string) =>
        queue(async () => {
          if (this.swap?.after === null) await this.swapNow(file.path)
          await write(file.path, () => join(entryAt(file.path).bytes, encoder.encode(data)))
        }),
      process: (file: TFile, update: (data: string) => string) =>
        queue(async () => {
          let next = ''
          await write(file.path, () => {
            entryAt(file.path)
            next = update(this.text(file.path))
            return encoder.encode(next)
          })
          return next
        }),
      rename: (file: TFile, to: string) => queue(() => change(() => move(file.path, to))),
      createFolder: async (path: string) => {
        await alive()
        this.folders.add(path)
      },
    })
    Object.assign(app.fileManager, {
      renameFile: (file: TFile, to: string) =>
        (vault as unknown as { rename(file: TFile, to: string): Promise<void> }).rename(file, to),
    })
    const appendTo = (path: string, data: Uint8Array) =>
      write(path, () => join(this.disk.get(path)?.bytes ?? new Uint8Array(), data))
    Object.assign(adapter, {
      queue,
      reconcileInternalFile: alive,
      exists: async (path: string) => (await alive(), has(path)),
      stat: async (path: string) => {
        await alive()
        const entry = this.disk.get(path)
        if (entry) return { type: 'file', ...statOf(entry) }
        return this.folders.has(path) ? { type: 'folder', ctime: 0, mtime: 0, size: 0 } : null
      },
      list: async (path: string) => {
        await alive()
        const inside = (at: string) => at.slice(0, Math.max(at.lastIndexOf('/'), 0)) === path
        return {
          files: [...this.disk.keys()].filter(inside),
          folders: [...this.folders].filter((at) => at && inside(at)),
        }
      },
      readBinary: async (path: string) => (await alive(), copyOf(entryAt(path).bytes)),
      read: async (path: string) => (await alive(), entryAt(path), this.text(path)),
      write: (path: string, data: string) => write(path, () => encoder.encode(data)),
      writeBinary: (path: string, data: ArrayBuffer) =>
        write(path, () => new Uint8Array(data.slice(0))),
      append: (path: string, data: string) => appendTo(path, encoder.encode(data)),
      appendBinary: (path: string, data: ArrayBuffer) =>
        appendTo(path, new Uint8Array(data.slice(0))),
      rename: (path: string, to: string) => change(() => move(path, to)),
      remove: (path: string) => {
        // What was there when it was asked for: a slow disk may get to it after other changes.
        if (!life.dead) this.checkGoing(path)
        return change(async () => {
          entryAt(path)
          this.drop(path)
          await notice(path)
        })
      },
      mkdir: (path: string) => change(() => void this.folders.add(path)),
    })
    this.port = (path: string) => ({
      read: async (into: Uint8Array, offset: number, length: number, at: number) => {
        await alive()
        const part = entryAt(path).bytes.subarray(at, at + length)
        into.set(part, offset)
        return { bytesRead: part.length }
      },
      stat: async () => {
        await alive()
        const entry = entryAt(path)
        const changed = BigInt(entry.mtime)
        return {
          dev: 1n,
          ino: 1n,
          mtimeNs: changed,
          ctimeNs: changed,
          size: BigInt(entry.bytes.length),
        }
      },
      close: async () => {},
      write: async (added: Uint8Array) => {
        // Nothing comes between the check of an open file and this: a slow disk is slow before.
        if (this.fault?.mode === 'slow') this.fault = null
        await appendTo(path, added.slice())
        return { bytesWritten: added.length }
      },
    })
    for (const path of this.disk.keys()) await notice(path)
  }
  private notice!: (path: string, late?: boolean) => Promise<void>
  private port!: (path: string) => unknown

  private async fail(fault: Fault, life: { dead: boolean }): Promise<never> {
    if (fault.kill) {
      life.dead = true
      this.killed = true
      await never()
    }
    throw new Error(`Sample interruption (${fault.mode})`)
  }

  // ── The app around the chats ──

  async start(): Promise<void> {
    vi.stubGlobal('indexedDB', new IDBFactory())
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
      now: Date.UTC(2020, 0, 1),
    })
    Object.assign(Platform, { isPhone: this.phone, isMobile: this.phone })
    Object.assign(phoneLimits, {
      phone: this.phone,
      defer: this.phone ? 48 * 1024 : 4 * 1024 * 1024,
      page: this.phone ? 96 * 1024 : 16 * 1024 * 1024,
    })
    for (const name of ['debug', 'warn', 'error', 'log'] as const)
      if (!process.env.ABELE_CHAT_CHAOS_LOG) vi.spyOn(console, name).mockImplementation(noop)
    AgentRegistry.destroy()
    AbeleConfig.getInstance().ai = {
      ...DEFAULT_AI_SETTINGS,
      providers: [
        {
          id: 'p1',
          name: 'Sample',
          baseUrl: 'https://sample.invalid/v1',
          apiKeyId: '',
          models: [
            {
              id: 'm1',
              name: 'M1',
              contextWindow: 9_999_999,
              maxTokens: 100,
              supportsReasoning: false,
            },
          ],
        },
      ],
      agents: [],
      defaultAgentId: '',
      chatFolder: 'Samples/{{name}}',
      chatHistory: [],
    }
    vi.spyOn(AbeleConfig.getInstance(), 'saveSettings').mockResolvedValue(undefined)
    AgentRegistry.getInstance().setDefault(
      AgentRegistry.getInstance().create({ name: 'Sample', providerId: 'p1', modelId: 'm1' }).id
    )
    vi.spyOn(ChatService.prototype, 'saveTabs').mockReturnValue(undefined)
    vi.spyOn(ChatService.prototype, 'getSystemPrompt').mockImplementation(
      async (session) => `tab ${session!.id}`
    )
    process.on('unhandledRejection', this.onUnhandled)
    const whole = ChatTranscript.prototype.ensureCompleteHistory
    const refuseUnreadHistory = () => {
      if (this.unread <= 0) return
      this.unread--
      this.unreadMet++
      throw new Error('Sample unread history')
    }
    vi.spyOn(ChatTranscript.prototype, 'ensureCompleteHistory').mockImplementation(async function (
      this: ChatTranscript
    ) {
      if (this.displayPages) refuseUnreadHistory()
      return whole.call(this)
    })
    for (const key of [
      'generateTitle',
      'generateSummary',
      'generateRecap',
      'autoCompactIfNeeded',
    ] as const)
      vi.spyOn(ChatSummarizer.prototype, key).mockResolvedValue(undefined)
    vi.spyOn(dialogs, 'confirmDialog').mockResolvedValue(true)
    const tools = ['sample_read', 'sample_ask'].map((name) => this.tool(name))
    vi.spyOn(
      ChatSession.prototype as unknown as { getTools(): AgentTool[] },
      'getTools'
    ).mockReturnValue(tools)
    vi.spyOn(
      ChatSession.prototype as unknown as { getToolMode(name: string): string },
      'getToolMode'
    ).mockImplementation((name) => (name === 'sample_ask' ? 'ask' : 'auto'))
    vi.spyOn(vaultPorts, 'nativeChunkPort').mockImplementation(
      () =>
        (this.run.native && !this.phone
          ? {
              fullPath: (path: string) => path,
              available: true,
              open: async (path: string) => this.port(path),
            }
          : { available: false }) as never
    )
    vi.spyOn(BoundedVaultIo.prototype, 'openRead').mockImplementation(async (path) => {
      const disk = (deviceScope.getStore() ?? this).disk
      const entry = disk.get(path)
      if (!entry) throw new Error('Sample missing file')
      const stamp = { size: entry.bytes.length, mtime: entry.mtime, generation: `${entry.mtime}` }
      return {
        size: entry.bytes.length,
        stamp,
        read: async (offset: number, length: number) => {
          await Promise.resolve()
          return entry.bytes.slice(offset, offset + length)
        },
        assertUnchanged: async () => {
          if (disk.get(path) !== entry) throw new Error('Sample file changed')
        },
        close: async () => {},
      } as never
    })
    // Another tab may ask first: what is meant for one chat is never said in the other.
    model.answer = (tag) => {
      const at = this.answers.findIndex(({ text, calls }) => {
        const meant = text?.[0]?.[0] ?? (calls?.[0]?.arguments as { tag?: string })?.tag
        return !meant || meant === tag
      })
      return at < 0 ? { text: ['fallback'] } : this.answers.splice(at, 1)[0]
    }
    model.asked = (system, messages) => this.asked(system.slice('tab '.length), messages)
    model.summary = (tag) => `${tag}|summary ${++this.made}`
    this.folders.add('Samples')
    this.disk.set(FIRST, { bytes: this.beginning('A', this.run.padding ?? 0), mtime: 1 })
    this.disk.set(OTHER, { bytes: this.beginning('B', 0), mtime: 2 })
    for (const path of [FIRST, OTHER]) this.ids.set(path, idsIn(this.text(path)))
    await this.boot()
    await this.open(FIRST, 'A')
  }

  static async independentQueueStory(seed: number, sampleCrash = false): Promise<void> {
    const writes = await this.independentQueueRun(seed)
    if (sampleCrash && writes) {
      await this.independentQueueRun(seed, (seed - 1) % writes)
      return
    }
    for (let write = 0; write < writes; write++) await this.independentQueueRun(seed, write)
  }

  private static async independentQueueRun(seed: number, killWrite?: number): Promise<number> {
    const rng = random(seed)
    const devices = Array.from(
      { length: 2 + (seed % 2) },
      () => new ChatChaos({ steps: [], deviceTabs: 1 + rng.int(2) })
    )
    const [main] = devices
    const inDevice = <T>(device: ChatChaos, work: () => T) => deviceScope.run(device, work)
    const revisions: Uint8Array[][] = devices.map(() => [])
    const results = new Map<string, { owner: string; text: string }>()
    const deliveredWithdrawal = new Set<string>()
    const requestedWithdrawals = new Set<string>()
    const dispatched = new Map<string, string>()
    const replacements = new Map<string, string>()
    const stopped = new Set<string>()
    const trace: string[] = []
    let actionWrites = 0
    let killedAtSelectedWrite = false
    const mode = (['before', 'middle', 'after'] as const)[Math.floor(seed / 2) % 3]
    const cut = rng.next()
    const checkpoint = async (device: ChatChaos, act: () => void, fail = false) => {
      const before = device.writes
      const interrupt = killWrite !== undefined && !killedAtSelectedWrite
      if (interrupt) {
        const skip = killWrite - actionWrites
        const fatal = { mode, skip, times: 1, cut, kill: true }
        device.fault =
          fail && skip > 0
            ? { mode: 'before', skip: 0, times: 1, cut, then: { ...fatal, skip: skip - 1 } }
            : fatal
      } else if (fail) device.fault = { mode: 'before', skip: 0, times: 1, cut }
      act()
      await device.settle()
      const killed = interrupt && !device.fault
      if (killed) killedAtSelectedWrite = true
      device.fault = null
      actionWrites += device.writes - before
      return killed
    }
    let dispatchFailure: string | undefined
    const note = (step: string) => {
      trace.push(step)
      if (process.env.ABELE_CHAT_CHAOS_LOG)
        process.stderr.write(`seed ${seed}, write ${killWrite ?? 'baseline'}: ${step}\n`)
    }
    const app = Object.getOwnPropertyDescriptor(GlobalStore.prototype, 'app')!.get!
    vi.spyOn(GlobalStore.prototype, 'app', 'get').mockImplementation(function (this: GlobalStore) {
      return (deviceScope.getStore()?.app as unknown as App) ?? app.call(this)
    })
    const route = <T>(service: { prototype: T; getInstance(): T }) => {
      const original = service.getInstance.bind(service)
      vi.spyOn(service, 'getInstance').mockImplementation(
        () => deviceScope.getStore()?.service(service) ?? original()
      )
    }
    route(AgentsService)
    route(CommentService)
    route(ChatService)
    route(ChatStorage)
    function remember(device: ChatChaos) {
      const bytes = device.disk.get(FIRST)?.bytes
      if (bytes) {
        const list = revisions[devices.indexOf(device)]
        if (list.at(-1) !== bytes) list.push(bytes)
      }
    }
    const deliver = async (target: ChatChaos, bytes: Uint8Array, conflict = false) => {
      note(`deliver to ${devices.indexOf(target)}${conflict ? ' conflict' : ''}`)
      await inDevice(target, async () => {
        const old = target.tabs.map(({ session }) => session.queuedMessages.value.slice())
        target.tick()
        target.foreign = true
        await target.outside(conflict ? 'Samples/Sample (conflict).abchat' : FIRST, bytes)
        await target.settle()
        for (const { session } of target.tabs) await session.persistence.checkQueueOnDisk()
        const parsed = parseChat(decoder.decode(bytes))
        const withdrawals = new Set(
          conflict || parsed.torn || parsed.damaged
            ? []
            : parsed.metadata?.withdrawnQueue?.map(({ id }) => id)
        )
        const bubbles = new Set(conflict ? [] : parsed.messages.map(({ id }) => id))
        for (const [index, { session }] of target.tabs.entries()) {
          for (const q of old[index]) {
            if (
              !withdrawals.has(q.id) &&
              !bubbles.has(q.id) &&
              !session.queuedMessages.value.some(
                ({ id, content }) => id === q.id && content === q.content
              )
            )
              throw new Broken('delivery removed text without withdrawal or bubble evidence')
          }
        }
        const owner = target.tabs[0].session.queueDeviceId
        for (const id of withdrawals) {
          if (
            requestedWithdrawals.has(id) &&
            results.get(id)?.owner === owner &&
            !dispatched.has(id)
          )
            deliveredWithdrawal.add(id)
        }
        // Run the pending checkpoints without advancing other installations' timers.
        for (const tab of target.tabs) target.act(tab, () => tab.session.flush())
        await target.settle()
      })
      for (const device of devices) await inDevice(device, () => device.settle())
    }
    const parked = () => {
      for (const device of devices)
        for (const tab of device.tabs) tab.session.isStreaming.value = true
    }
    const check = () => {
      if (dispatchFailure) throw new Broken(dispatchFailure)
      const held = new Set<string>()
      for (const device of devices)
        inDevice(device, () => {
          for (const { session } of device.tabs) {
            for (const { id, delivered } of session.queueWithdrawals)
              if (
                !delivered &&
                requestedWithdrawals.has(id) &&
                results.get(id)?.owner === session.queueDeviceId &&
                !dispatched.has(id)
              )
                deliveredWithdrawal.add(id)
            for (const q of session.queuedMessages.value) {
              const original = results.get(q.id)
              if (original && (original.text !== q.content || original.owner !== q.ownerDeviceId))
                throw new Broken('queue ownership or text changed')
              if (deliveredWithdrawal.has(q.id) && q.ownerDeviceId === session.queueDeviceId)
                throw new Broken('withdrawn entry still waits on its owner')
              if (q.ownerDeviceId === session.queueDeviceId) held.add(q.id)
            }
            for (const { id } of session.allChatMessages) held.add(id)
          }
          for (const q of parseChat(device.text(FIRST)).metadata?.queuedMessages ?? [])
            if (q.ownerDeviceId === device.tabs[0].session.queueDeviceId) held.add(q.id)
        })
      for (const [id, entry] of results)
        if (
          !held.has(id) &&
          !dispatched.has(id) &&
          !deliveredWithdrawal.has(id) &&
          !stopped.has(id)
        )
          throw new Broken(
            `a saved queue message disappeared: ${entry.text}, ${replacements.has(id) ? 'replacement' : 'original'} of device ${devices.findIndex((device) => inDevice(device, () => device.tabs[0].session.queueDeviceId) === entry.owner)}`
          )
    }
    try {
      note('boot')
      await inDevice(main, () => main.start())
      const timer = window.setTimeout.bind(window)
      vi.spyOn(window, 'setTimeout').mockImplementation((handler, delay, ...args) =>
        timer(
          typeof handler === 'function' ? AsyncLocalStorage.bind(handler) : handler,
          delay,
          ...args
        )
      )
      note('boot peers')
      for (const device of devices.slice(1))
        await inDevice(device, async () => {
          const bytes = main.disk.get(FIRST)!.bytes.slice()
          device.folders.add('Samples')
          device.put(FIRST, bytes, false)
          await device.boot()
          await device.open(FIRST, 'A')
        })
      model.asked = (_system, messages) => {
        const device = deviceScope.getStore()!
        const current = device.tabs[0].session.queueDeviceId
        const latestAnswer = messages.findLastIndex(({ role }) => role === 'assistant')
        for (const row of messages.slice(latestAnswer + 1)) {
          const id = row.chatMessageId
          if (row.role !== 'user' || !id) continue
          const original = results.get(id)
          if (!original) continue
          const logical = replacements.get(id) ?? id
          if ([...dispatched.keys()].some((sent) => (replacements.get(sent) ?? sent) === logical))
            dispatchFailure = 'a logical message was sent twice'
          if (original.owner !== current || deliveredWithdrawal.has(id) || stopped.has(id))
            dispatchFailure = 'a foreign or withdrawn queue entry was sent'
          if (textIn(row) !== original.text) dispatchFailure = 'dispatched text changed'
          dispatched.set(id, current)
        }
      }
      for (const device of devices)
        await inDevice(device, async () => {
          if (device.run.deviceTabs === 2) await device.open(FIRST, 'A')
          remember(device)
          const tab = device.tabs.at(-1)!
          note(`type on ${devices.indexOf(device)}`)
          tab.session.isStreaming.value = true
          const text = `Sample follow-up ${devices.indexOf(device)}`
          const killed = await checkpoint(device, () =>
            device.act(tab, () => tab.session.sendMessage(text))
          )
          const q = parseChat(device.text(FIRST)).metadata?.queuedMessages?.find(
            ({ content }) => content === text
          )
          if (!q && !killed) throw new Broken('the typed message was not saved')
          if (q) {
            if (!q.ownerDeviceId || q.ownerDeviceId !== device.tabs[0].session.queueDeviceId)
              throw new Broken('the typed message has no local owner')
            results.set(q.id, { owner: q.ownerDeviceId, text: q.content })
          }
          remember(device)
          check()
        })
      // At least one other installation has seen each committed entry before a later
      // revision overwrites a local file and its process is killed.
      for (const index of devices.keys()) {
        const target = devices[(index + 1) % devices.length]
        await deliver(target, revisions[index].at(-1)!)
        check()
      }
      parked()
      const owner = rng.pick(
        devices.filter(
          (_, index) =>
            parseChat(decoder.decode(revisions[index].at(-1)!)).metadata?.queuedMessages?.length
        )
      )
      const peer = rng.pick(devices.filter((device) => device !== owner))
      const ownerBytes = revisions[devices.indexOf(owner)].at(-1)!
      await deliver(peer, ownerBytes)
      check()
      const cancelled = parseChat(decoder.decode(ownerBytes)).metadata!.queuedMessages![0]
      requestedWithdrawals.add(cancelled.id)
      await inDevice(peer, async () => {
        const tab = peer.tabs[0]
        const { session } = tab
        const sendHere = seed % 4 >= 2
        note(sendHere ? 'send from peer' : 'withdraw on peer')
        session.isStreaming.value = true
        await checkpoint(
          peer,
          () => {
            if (sendHere) peer.act(tab, () => session.sendQueuedFromHere(cancelled.id))
            else session.removeQueuedMessage(cancelled.id)
          },
          seed % 9 === 0 && sendHere
        )
        parked()
        for (const tab of peer.tabs) peer.act(tab, () => tab.session.flush())
        await peer.settle()
        const disk = parseChat(peer.text(FIRST))
        if (sendHere && disk.metadata?.withdrawnQueue?.some(({ id }) => id === cancelled.id)) {
          const copy = disk.metadata.queuedMessages?.find(
            ({ replacesQueueId, content }) =>
              replacesQueueId === cancelled.id && content === cancelled.content
          )
          if (!copy || copy.ownerDeviceId !== peer.tabs[0].session.queueDeviceId)
            throw new Broken('takeover committed without the replacement message')
          results.set(copy.id, { owner: copy.ownerDeviceId, text: copy.content })
          replacements.set(copy.id, cancelled.id)
          if (killWrite === undefined && seed % 50 === 2) {
            note('reopen the replacement after 31 days')
            vi.setSystemTime(Date.now() + 31 * 86400000)
            await peer.restart('replacement aged')
            parked()
          }
        }
        remember(peer)
      })
      check()
      const peerBytes = revisions[devices.indexOf(peer)].at(-1)!
      const parsed = parseChat(decoder.decode(peerBytes))
      if (parsed.metadata?.withdrawnQueue?.some(({ id }) => id === cancelled.id)) {
        await deliver(owner, peerBytes, true)
        check()
        if (
          !owner.tabs.some(({ session }) =>
            session.queuedMessages.value.some(({ id }) => id === cancelled.id)
          )
        )
          throw new Broken('a conflict copy withdrew a message')
        await deliver(owner, peerBytes)
        check()
      }
      for (let step = 0; step < 5; step++) {
        const target = rng.pick(devices)
        const source = rng.pick(devices.filter((device) => device !== target))
        await deliver(target, rng.pick(revisions[devices.indexOf(source)]), rng.chance(0.25))
        check()
      }
      const circulated = new Set<Uint8Array>()
      const complete = (bytes: Uint8Array) => {
        const parsed = parseChat(decoder.decode(bytes))
        return !!parsed.metadata && !parsed.damaged && !parsed.torn
      }
      for (let round = 0; round < 8; round++) {
        // Deliver complete revisions after the earlier torn deliveries. Retain the
        // latest complete revision in flight if a local write was interrupted.
        const batch = devices.flatMap((device, index) => {
          const current = device.disk.get(FIRST)!.bytes
          const bytes = complete(current) ? current : revisions[index].findLast(complete)
          return bytes && !circulated.has(bytes) ? [bytes] : []
        })
        if (!batch.length) break
        for (const bytes of batch) {
          circulated.add(bytes)
          for (const target of devices) {
            if (target.disk.get(FIRST)?.bytes !== bytes) await deliver(target, bytes)
            check()
          }
        }
        if (round === 7) throw new Broken('writers did not quiesce after exchanging their changes')
      }
      for (const device of devices)
        await inDevice(device, async () => {
          if (seed % 7 === 0) {
            note('idle replacement and close')
            for (const tab of device.tabs) {
              tab.path = tab.session.currentChatFile.value?.path
              tab.session.destroy()
            }
            await device.settle()
            await device.restart('closed without editing')
            check()
          } else if (seed % 7 === 1) {
            note('stop and save')
            for (const { session } of device.tabs) {
              for (const { id } of session.takeQueuedMessages()) stopped.add(id)
              session.abort()
              await session.flush()
            }
            remember(device)
            check()
          }
          note(`drain on ${devices.indexOf(device)}`)
          if (seed % 7 === 2 || seed % 7 === 3) {
            const read = device.app.vault.read.bind(device.app.vault)
            const fault = vi.spyOn(device.app.vault, 'read').mockImplementation(async (target) => {
              if (seed % 7 === 2) throw new Error('Sample read failure')
              const body = await read(target)
              const entry = device.disk.get(FIRST)!
              device.put(FIRST, entry.bytes, false)
              target.stat.mtime = device.disk.get(FIRST)!.mtime
              return body
            })
            const sentBefore = dispatched.size
            try {
              await device.outside(FIRST, device.disk.get(FIRST)!.bytes)
              for (const tab of device.tabs) {
                tab.session.isStreaming.value = false
                device.act(tab, () => tab.session.drainQueue())
              }
              await device.settle()
              if (dispatched.size !== sentBefore)
                throw new Broken('dispatched despite an inconclusive read')
            } finally {
              fault.mockRestore()
            }
          }
          for (const tab of device.tabs) tab.session.isStreaming.value = false
          for (const tab of device.tabs) {
            if (await checkpoint(device, () => device.act(tab, () => tab.session.drainQueue())))
              break
            check()
          }
          if (device.broken) throw new Broken(device.broken)
          check()
        })
      if (killWrite === undefined)
        for (const id of results.keys())
          if (!dispatched.has(id) && !deliveredWithdrawal.has(id) && !stopped.has(id))
            throw new Broken('a message remained unsettled after draining')
      if (killWrite === undefined && seed % 100 === 0) {
        note('stop a large queue and replay it to a peer')
        const peer = devices[1]
        const { ids, beforeStop } = await inDevice(main, async () => {
          const session = main.tabs[0].session
          session.isStreaming.value = true
          session.wakes.resumeDelegationWake()
          session.wakes.wakeDelegationResult('sample-delegation', 'Sample wake')
          await main.settle()
          await session.save()
          const wake = parseChat(main.text(FIRST)).metadata?.queuedMessages?.find(
            (q) => q.delegationWake
          )
          if (!wake) throw new Broken('the delegation wake was not persisted')
          await deliver(peer, main.disk.get(FIRST)!.bytes)
          await inDevice(peer, async () => {
            await peer.restart('open a chat with another device’s live wake')
            await peer.tabs[0].session.save()
            const metadata = parseChat(peer.text(FIRST)).metadata
            if (
              !metadata?.queuedMessages?.some((q) => q.id === wake.id) ||
              metadata.withdrawnQueue?.some((entry) => entry.id === wake.id)
            )
              throw new Broken('a peer fenced a live wake from another device')
          })
          if (seed % 200 === 0) await session.sending.takeQueued()
          else {
            session.wakes.delegationStopEpoch++
            session.sending.currentQueuedMessages()
          }
          await session.save()
          const consumed = parseChat(main.text(FIRST)).metadata
          if (
            consumed?.queuedMessages?.some((q) => q.id === wake.id) ||
            !consumed?.withdrawnQueue?.some((entry) => entry.id === wake.id)
          )
            throw new Broken('a consumed or fenced wake survived or lost its evidence')
          const entries = Array.from({ length: 201 + rng.int(5) }, (_, index) => ({
            id: 'sample-stopped-' + index,
            content: 'Sample batch ' + index,
            ownerDeviceId: session.queueDeviceId,
          }))
          session.queuedMessages.value.push(...entries)
          await session.save()
          const beforeStop = main.disk.get(FIRST)!.bytes
          await deliver(peer, beforeStop)
          session.takeQueuedMessages()
          session.abort()
          await session.flush()
          return { ids: [...entries.map(({ id }) => id), wake.id], beforeStop }
        })
        await deliver(peer, main.disk.get(FIRST)!.bytes)
        await deliver(peer, beforeStop)
        await inDevice(peer, async () => {
          const session = peer.tabs[0].session
          await session.save()
          const metadata = parseChat(peer.text(FIRST)).metadata
          const evidence = new Set(metadata?.withdrawnQueue?.map(({ id }) => id))
          if (
            ids.some((id) => !evidence.has(id)) ||
            metadata?.queuedMessages?.some((q) => ids.includes(q.id))
          )
            throw new Broken('a stopped entry survived or lost its evidence on a peer')
        })
        await deliver(main, peer.disk.get(FIRST)!.bytes)
        await inDevice(main, async () => {
          await main.restart('reopen after a peer replayed the stopped queue')
          if (
            main.tabs.some(({ session }) =>
              session.queuedMessages.value.some((q) => ids.includes(q.id))
            )
          )
            throw new Broken('a stopped entry returned after restart')
        })
      }
    } catch (error) {
      throw new Broken(
        `seed ${seed}, write ${killWrite ?? 'baseline'}, ${trace.join('; ')}: ${String(error)}`
      )
    } finally {
      for (const device of devices.slice(1))
        inDevice(device, () => {
          device.life.dead = true
          device.closeAll()
        })
      await inDevice(main, () => main.end())
    }
    if (killWrite !== undefined && !killedAtSelectedWrite)
      throw new Broken(`seed ${seed}: selected write ${killWrite} was never reached`)
    return actionWrites
  }

  async metadataStory(seed: number): Promise<void> {
    const rng = random(seed)
    const local = this.tabs[0].session
    local.reasoningEffort.value = 'low'
    await local.save()
    const peer = (await this.open(FIRST, 'P'))!.session
    const titleAtRequest = local.chatTitle.value
    const title = `Sample peer title ${seed}`
    await peer.applyAutomaticTitle(title)
    const path = peer.currentChatFile.value!.path
    const branch = rng.pick(['A-a1', 'A-u2'])
    await peer.ensureCompleteHistory()
    if (!peer.switchBranch(branch, false)) throw new Broken('peer could not choose a branch')
    const localPermission = local.permissionMode.value
    peer.permissionMode.value = 'allow-all'
    const summary = `Sample peer summary ${seed}`
    peer.setGeneratedSummary(summary)
    const peerComment = { id: `sample-peer-${seed}`, message: 'A-a1' }
    const localComment = { id: `sample-local-${seed}`, message: 'A-a2' }
    await peer.addMessageComment(peerComment)
    local.clearOverride('reasoningEffort')
    await local.addMessageComment(localComment)
    await local.applyAutomaticTitle(`Sample delayed title ${seed}`, titleAtRequest)
    await local.save()
    const saved = parseChat(this.text(local.currentChatFile.value?.path ?? path)).metadata
    if (
      saved?.title !== title ||
      saved.activeLeafId !== branch ||
      saved.overrides?.permissionMode !== 'allow-all' ||
      saved.overrides.reasoningEffort !== undefined ||
      saved.summary !== summary ||
      saved.comments
        ?.map(({ id }) => id)
        .sort()
        .join() !== [peerComment.id, localComment.id].sort().join()
    )
      throw new Broken(`metadata diverged at seed ${seed}: ${JSON.stringify(saved)}`)

    if (local.permissionMode.value !== localPermission)
      throw new Broken('joining adopted peer permissions in the running session')

    if (rng.chance(0.5)) {
      await this.type(this.tabs[0], 'continued after recovery')
      await this.settle()
      await local.flush()
      const current = parseChat(this.text(local.currentChatFile.value!.path))
      const leaf = current.messages.find(({ id }) => id === current.metadata?.activeLeafId)
      const question = current.messages.find(({ id }) => id === leaf?.parentId)
      if (leaf?.role !== 'assistant' || question?.parentId !== branch)
        throw new Broken(`the recovered reply did not advance the selected branch at seed ${seed}`)
    }

    const agents = [
      local.agentId.value,
      AgentRegistry.getInstance().create({ name: 'Sample peer' }).id,
    ]
    const sessions = [local, peer]
    const sharedPath = local.currentChatFile.value!.path
    const accessOf = (session: ChatSession) => ({
      agentId: session.agentId.value,
      fullVaultAccess: session.overrides.value.fullVaultAccess,
      scope: session.overrides.value.scope,
    })
    let savedAccess = accessOf(local)
    for (let step = 0; step < 8; step++) {
      const beforeSave = savedAccess
      const index = rng.int(sessions.length)
      const session = sessions[index]
      const prior = accessOf(session)
      const choice = rng.int(4)
      if (choice === 0) {
        const agentId = agents.find((id) => id !== prior.agentId)!
        session.switchAgent(agentId)
        savedAccess = { agentId, fullVaultAccess: undefined, scope: undefined }
      } else if (choice < 3) {
        const fullVaultAccess = choice === 1 ? true : undefined
        const scope = choice === 1 ? [{ type: 'pattern' as const, path: 'Sample/**' }] : undefined
        session.editOverrides({ ...session.overrides.value, scope, fullVaultAccess })
        const changed = JSON.stringify(prior.scope) !== JSON.stringify(scope)
        if (changed && prior.agentId === savedAccess.agentId)
          savedAccess = { agentId: prior.agentId, fullVaultAccess, scope }
      }
      const before = sessions.map(accessOf)
      await session.addMessageComment({ id: `sample-access-${step}`, message: 'A-a1' })
      await this.settle()
      await session.flush()
      const metadata = parseChat(this.text(sharedPath)).metadata
      const actual = {
        agentId: metadata?.agentId,
        fullVaultAccess: metadata?.overrides?.fullVaultAccess,
        scope: metadata?.overrides?.scope,
      }
      const live = sessions.map(accessOf)
      const effective = (access: typeof actual) => ({
        ...access,
        fullVaultAccess: access.fullVaultAccess ?? false,
        scope: access.scope ?? [],
      })
      if (JSON.stringify(effective(actual)) !== JSON.stringify(effective(savedAccess)))
        throw new Broken(
          `saved access diverged at seed ${seed}, step ${step}: ${JSON.stringify({
            actual,
            expected: savedAccess,
            beforeSave,
            prior,
            choice,
            index,
            path: sharedPath,
            current: session.currentChatFile.value?.path,
          })}`
        )
      for (const [tab, after] of live.entries()) {
        const old = before[tab]
        const incoming = tab === index ? beforeSave : savedAccess
        if (after.agentId !== old.agentId)
          throw new Broken(`running binding changed at seed ${seed}, step ${step}, tab ${tab}`)
        const check = (entry: string, level: (access: typeof old) => boolean) => {
          const peer = incoming.agentId === old.agentId ? incoming : old
          const saved = savedAccess.agentId === old.agentId ? savedAccess : old
          if (level(after) ? !level(old) : level(old) && (level(peer) || level(saved)))
            throw new Broken(
              `running access diverged at seed ${seed}, step ${step}, tab ${tab}, ${entry}`
            )
        }
        check('fullVaultAccess', (access) => access.fullVaultAccess === true)
        const key = ({ type, path }: NonNullable<SessionOverrides['scope']>[number]) =>
          JSON.stringify([type, path])
        for (const entry of new Set(
          [old, after, incoming, savedAccess].flatMap((access) => access.scope?.map(key) ?? [])
        ))
          check(
            entry,
            (access) =>
              (!after.fullVaultAccess && access.fullVaultAccess === true) ||
              (access.scope?.some((scope) => key(scope) === entry) ?? false)
          )
      }
    }
  }

  async accessIntentStory(seed: number): Promise<void> {
    for (let offset = 0; offset < chatSettingCases.length; offset++) {
      const { field, situation, base, local, file, expected } =
        chatSettingCases[(seed + offset) % chatSettingCases.length]
      const intent = new ChatMetadataIntent()
      const setup = CHAT_SETTINGS.find((key) => key === field)
      let actual: unknown
      if (setup) {
        const before = { [setup]: base } as ChatMetadata
        const edited = { [setup]: local } as ChatMetadata
        intent.noteSetting(setup, before[setup], edited[setup])
        actual = intent.applySettings({ type: 'abele-chat', [setup]: file })[setup]
      } else {
        const key = field as keyof SessionOverrides
        intent.noteOverrides({ [key]: base }, { [key]: local })
        actual = intent.applyOverrides({ [key]: file }, () => false)[key]
      }
      if (JSON.stringify(actual) !== JSON.stringify(expected))
        throw new Broken(`setting diverged at seed ${seed}: ${field}, ${situation}`)
    }
    const node = (project_id: string) => ({
      kind: 'project' as const,
      node_id: 'sample-node',
      project_id,
      access: 'read' as const,
    })
    const [first, removed, added] = ['sample-first', 'sample-removed', 'sample-added'].map(node)
    const nodeTarget = {
      node_id: first.node_id,
      project_id: first.project_id,
      target: { kind: 'worktree' as const, worktree_id: 'sample-worktree' },
    }
    const initial: SessionOverrides = {
      nodeScope: [first, removed],
      nodeAccessVersion: 1,
      toolModes: { fetch: 'auto', open: 'ask' },
      permissionMode: 'allow-all',
    }
    const peer: SessionOverrides = {
      nodeScope: [first],
      nodeAccessVersion: 1,
      toolModes: { open: 'ask' },
      permissionMode: 'allow-all',
    }
    const agentId = this.tabs[0].session.agentId.value
    AgentRegistry.getInstance().update(agentId, {
      permissionMode: 'allow-all',
      toolModes: { fetch: 'auto', open: 'ask' },
      nodeScope: [first, removed],
    })
    const cases: {
      before?: SessionOverrides
      peer: SessionOverrides
      edit: SessionOverrides
      expected: SessionOverrides
      undo?: boolean
      noop?: boolean
    }[] = [
      {
        before: initial,
        peer,
        edit: { nodeTarget, permissionMode: 'confirm-all' },
        expected: { ...peer, nodeTarget, permissionMode: 'confirm-all' },
      },
      {
        before: { toolModes: { fetch: 'ask' } },
        peer: { toolModes: { fetch: 'off' } },
        edit: { toolModes: { fetch: 'auto' } },
        expected: { toolModes: { fetch: 'off' } },
      },
      {
        before: { scope: [{ type: 'pattern', path: 'Sample/**' }], fullVaultAccess: false },
        peer: { scope: [{ type: 'pattern', path: 'Sample/**' }], fullVaultAccess: true },
        edit: { scope: [{ type: 'pattern', path: 'Other/**' }] },
        expected: { scope: [{ type: 'pattern', path: 'Other/**' }], fullVaultAccess: false },
      },
      {
        before: { scope: [{ type: 'pattern', path: 'Sample/**' }], fullVaultAccess: false },
        peer: { scope: [{ type: 'pattern', path: 'Other/**' }], fullVaultAccess: false },
        edit: { fullVaultAccess: true },
        expected: { scope: [{ type: 'pattern', path: 'Other/**' }], fullVaultAccess: false },
      },
      {
        before: { scope: [{ type: 'pattern', path: 'Sample/**' }], fullVaultAccess: false },
        peer: { scope: [], fullVaultAccess: false },
        edit: {
          scope: [
            { type: 'pattern', path: 'Sample/**' },
            { type: 'pattern', path: 'Other/**' },
          ],
        },
        expected: { scope: [{ type: 'pattern', path: 'Other/**' }], fullVaultAccess: false },
      },
      {
        before: initial,
        peer,
        edit: {
          nodeScope: [first, { ...removed, access: 'run' }, added],
          toolModes: { fetch: 'ask', open: 'off' },
        },
        expected: { ...peer, nodeScope: [first, added], toolModes: { open: 'off' } },
      },
      {
        peer,
        edit: {
          nodeScope: [first, removed, added],
          nodeAccessVersion: 1,
          toolModes: { fetch: 'auto', open: 'off' },
        },
        expected: { ...peer, nodeScope: [first, added], toolModes: { open: 'off' } },
      },
      {
        peer: { modelId: 'sample-peer-model' },
        edit: { permissionMode: 'confirm-all' },
        expected: { modelId: 'sample-peer-model', permissionMode: 'confirm-all' },
      },
      {
        before: { permissionMode: 'allow-all' },
        peer: { permissionMode: 'confirm-all' },
        edit: { permissionMode: 'allow-edit' },
        expected: { permissionMode: 'confirm-all' },
        undo: true,
      },
      {
        before: { permissionMode: 'allow-all' },
        peer: { permissionMode: 'allow-edit' },
        edit: { permissionMode: 'confirm-all' },
        expected: { permissionMode: 'allow-edit' },
        noop: true,
      },
    ]
    const start = parseChat(this.text(OTHER))
    for (let offset = 0; offset < cases.length; offset++) {
      const index = (seed + offset) % cases.length
      const scenario = cases[index]
      const publish = (overrides?: SessionOverrides) =>
        this.outside(
          OTHER,
          encoder.encode(
            serializeChat({
              ...start,
              metadata: {
                ...start.metadata!,
                agentId,
                overrides,
              },
            })
          )
        )
      await publish(scenario.before)
      const { session } = (await this.open(OTHER, 'P'))!
      if (scenario.undo) await session.save()
      if (scenario.noop) {
        await publish(scenario.edit)
        await session.addMessageComment({ id: 'sample-initial-join', message: 'B-a1' })
      }
      session.editOverrides({ ...session.overrides.value, ...scenario.edit })
      if (scenario.undo) {
        session.editOverrides(scenario.before!)
        if (seed % 2 === 0) await session.save()
      }
      if (scenario.noop) {
        const content = this.text(OTHER)
        await session.save()
        if (this.text(OTHER) !== content) throw new Broken('the intended no-op wrote to disk')
      }
      const local = JSON.parse(JSON.stringify(session.overrides.value)) as SessionOverrides
      await publish(scenario.peer)
      if (scenario.undo || scenario.noop)
        await session.addMessageComment({ id: 'sample-after-undo', message: 'B-a1' })
      else await session.save()
      const actual = parseChat(this.text(OTHER)).metadata?.overrides
      const ordered = (value?: SessionOverrides) =>
        JSON.stringify(Object.entries(value ?? {}).sort())
      if (ordered(actual) !== ordered(scenario.expected))
        throw new Broken(
          `access intent diverged at seed ${seed}, case ${index}: ${ordered(actual)}`
        )
      const live = session.overrides.value
      const defaults = session.agent.value!
      const check = (entry: string, before: number, peer: number, saved: number, after: number) => {
        // A live grant can shrink only if the peer restricted it and the save did
        // not preserve the person's grant through that restriction.
        if (after > before || after < Math.min(before, Math.max(peer, saved)))
          throw new Broken(
            `running access diverged at seed ${seed}, case ${index}, ${entry}: ${before} → ${after} (peer ${peer}, saved ${saved})`
          )
      }
      const versions = [local, scenario.peer, scenario.expected, live] as const
      const [before, incoming, saved, after] = versions.map((value) => ({
        permission: ['confirm-all', 'allow-edit', 'allow-all'].indexOf(
          value.permissionMode ?? defaults.permissionMode
        ),
        full: Number(value.fullVaultAccess ?? defaults.fullVaultAccess ?? false),
        scope: new Set(
          (value.scope ?? defaults.scope ?? []).map(({ type, path }) =>
            JSON.stringify([type, path])
          )
        ),
        tools: value.toolModes ?? defaults.toolModes,
        nodes: new Map(
          (value.nodeScope ?? defaults.nodeScope ?? []).map((entry) => [
            nodeScopeResourceKey(entry),
            ['read', 'edit', 'run'].indexOf(entry.access) + 1,
          ])
        ),
      }))
      check(
        'permissionMode',
        before.permission,
        incoming.permission,
        saved.permission,
        after.permission
      )
      check('fullVaultAccess', before.full, incoming.full, saved.full, after.full)

      for (const key of new Set(
        [before, incoming, saved, after].flatMap(({ tools }) => Object.keys(tools))
      )) {
        const mode = ({ tools }: typeof before) =>
          ['off', 'ask', 'auto'].indexOf(
            tools[key] ??
              (key === 'rename_chat'
                ? (defaults.toolModes.rename_chat ?? 'ask')
                : key === 'edit_selection'
                  ? 'ask'
                  : 'off')
          )
        check(`tool ${key}`, mode(before), mode(incoming), mode(saved), mode(after))
      }
      for (const key of new Set(
        [before, incoming, saved, after].flatMap(({ scope }) => [...scope])
      )) {
        // While dropping full access, a scoped grant can replace the prior unrestricted grant.
        const grant = (access: typeof before) =>
          Number((!after.full && access.full) || access.scope.has(key))
        check(`scope ${key}`, grant(before), grant(incoming), grant(saved), grant(after))
      }
      for (const key of new Set(
        [before, incoming, saved, after].flatMap(({ nodes }) => [...nodes.keys()])
      )) {
        const level = (access: typeof before) => access.nodes.get(key) ?? 0
        check(`node ${key}`, level(before), level(incoming), level(saved), level(after))
      }
      if (
        scenario.edit.nodeTarget &&
        ordered({ nodeTarget: live.nodeTarget }) !==
          ordered({ nodeTarget: scenario.edit.nodeTarget })
      )
        throw new Broken(`running node selection lost at seed ${seed}, case ${index}`)
    }

    for (const convert of [seed % 2 === 0, seed % 2 !== 0]) {
      const anchor = { note: 'Sample note.md', quote: 'Sample passage' }
      const reviewer = {
        id: 'sample-review',
        agentId,
        script: '',
        checks: 'message' as const,
        pattern: '',
        replyOnly: false,
        contextDepth: 0,
        enabled: true,
      }
      const publish = (overrides: SessionOverrides, peerReview = false) =>
        this.outside(
          OTHER,
          encoder.encode(
            serializeChat({
              ...start,
              metadata: {
                ...start.metadata!,
                agentId,
                title: 'Sample original',
                ...(convert
                  ? {
                      kind: 'comment' as const,
                      anchor,
                      commentId: 'sample-discussion',
                      commentLocation: OTHER,
                    }
                  : {}),
                overrides,
                ...(peerReview ? { interceptors: [reviewer] } : {}),
              },
            })
          )
        )
      await publish(initial)
      const { session } = (await this.open(OTHER, 'P'))!
      if (convert) {
        session.kind = 'chat'
        session.persistence.setTitle('Sample expanded title')
      } else {
        session.setPromptField('customSystemPrompt', 'Sample prompt')
        session.setPromptField('customSystemPromptNotePath', 'Sample prompt.md')
      }
      await publish(peer, !convert)
      if (convert) await session.saveForRelease()
      else await session.save()
      const saved = parseChat(this.text(OTHER)).metadata
      if (
        convert
          ? saved?.kind !== 'chat' ||
            saved.title !== 'Sample expanded title' ||
            saved.anchor?.note !== anchor.note
          : saved?.customSystemPrompt !== 'Sample prompt' ||
            saved.customSystemPromptNotePath !== 'Sample prompt.md' ||
            saved.interceptors?.[0]?.id !== reviewer.id
      )
        throw new Broken(
          `setup edit lost in join at seed ${seed}, conversion ${convert}: ${JSON.stringify({
            kind: saved?.kind,
            title: saved?.title,
            anchor: saved?.anchor,
            prompt: saved?.customSystemPrompt,
            promptNote: saved?.customSystemPromptNotePath,
          })}`
        )
    }
  }

  /** Drive the real recipient with revisions from simulated peer installations. */
  async queueOwnershipStory(seed: number): Promise<void> {
    const rng = random(seed)
    const first = this.tabs[0]
    if (rng.chance(0.5)) await this.open(FIRST, 'A')
    const { session } = first
    session.isStreaming.value = true
    await this.type(first, 'queued for withdrawal')
    const local = session.queuedMessages.value[0]
    if (!local?.ownerDeviceId) throw new Broken('a waiting message has no owner')
    const saved = parseChat(this.text(FIRST))
    if (!saved.metadata) throw new Broken('the local queue was not saved')
    const peers = Array.from({ length: 1 + (seed % 2) }, (_, index) => ({
      id: `sample-peer-message-${index}`,
      ownerDeviceId: `sample-peer-device-${index}`,
      content: `Sample peer message ${index}`,
    }))
    const revision = (withdrawn: boolean) =>
      encoder.encode(
        serializeChat({
          ...saved,
          metadata: {
            ...saved.metadata!,
            queuedMessages: [...peers, local],
            ...(withdrawn ? { withdrawnQueue: [{ id: local.id, at: Date.now() }] } : {}),
          },
        })
      )
    const delivered = new Set<string>()
    let cancelled = false
    for (const step of [0, ...Array.from({ length: 10 }, () => rng.int(4))]) {
      this.tick()
      if (step === 0) {
        await this.outside(FIRST, revision(false))
        for (const peer of peers) delivered.add(peer.id)
      } else if (step === 1) {
        await this.outside(
          FIRST,
          encoder.encode(
            serializeChat({ ...saved, metadata: { ...saved.metadata!, queuedMessages: [] } })
          )
        )
      } else if (step === 2) {
        await this.outside(FIRST, revision(true))
        cancelled = true
      } else {
        const path = 'Samples/Sample (conflict).abchat'
        await this.outside(path, revision(true))
      }
      await this.settle()
      await session.persistence.checkQueueOnDisk()
      for (const tab of this.tabs) {
        const queue = tab.session.queuedMessages.value
        for (const peer of peers) {
          if (
            delivered.has(peer.id) &&
            !queue.some((q) => q.id === peer.id && q.content === peer.content)
          )
            throw new Broken('a peer queue entry disappeared without evidence')
        }
        if (queue.some((q) => q.id === local.id && q.content === local.content) === cancelled)
          throw new Broken('the local queue did not follow explicit withdrawal evidence')
        if (tab.session.allChatMessages.some(({ id }) => delivered.has(id) || id === local.id))
          throw new Broken('a waiting message was sent')
      }
    }
    if (!cancelled) {
      await this.outside(FIRST, revision(true))
      await session.persistence.checkQueueOnDisk()
    }
    session.isStreaming.value = false
    await session.drainQueue()
    if (session.allChatMessages.some(({ id }) => delivered.has(id) || id === local.id))
      throw new Broken('a foreign or withdrawn message was sent after draining')
  }

  private tool(name: string): AgentTool {
    return {
      name,
      label: 'Sample',
      description: 'A sample tool.',
      parameters: {},
      execute: async (id: string, params: unknown) => {
        this.ran.set(id, (this.ran.get(id) ?? 0) + 1)
        const { size, tag } = params as { size: number; tag: string }
        const text = `${tag}|result ${id} ${'r'.repeat(size)}`
        return { content: [{ type: 'text' as const, text }] }
      },
    } as AgentTool
  }

  /** A few turns saved before the run began. */
  private beginning(tag: string, padding: number): Uint8Array {
    const messages: ChatMessage[] = []
    for (let n = 1; n <= (this.run.turns ?? 2); n++) {
      messages.push({
        id: `${tag}-u${n}`,
        parentId: n > 1 ? `${tag}-a${n - 1}` : undefined,
        role: 'user',
        content: `${tag}|question ${n}` + (n === 1 ? 'x'.repeat(padding) : ''),
        timestamp: n * 2 - 1,
      })
      messages.push({
        id: `${tag}-a${n}`,
        parentId: `${tag}-u${n}`,
        role: 'assistant',
        content: `${tag}|answer ${n}`,
        timestamp: n * 2,
      })
    }
    const snapshot: ChatSnapshot = {
      metadata: {
        type: 'abele-chat',
        chatId: `sample-chat-${tag}`,
        title: tag === 'A' ? 'Sample' : 'Another',
        activeLeafId: messages.at(-1)!.id,
      },
      messages,
      internalMessages: messages.map((message) => this.row(message)),
    }
    return encoder.encode(serializeChat(snapshot))
  }

  private row(message: ChatMessage): Message {
    return (
      message.role === 'user'
        ? { role: 'user', content: message.content, timestamp: 1, chatMessageId: message.id }
        : {
            role: 'assistant',
            content: [{ type: 'text', text: message.content }],
            timestamp: 1,
            chatMessageId: message.id,
          }
    ) as Message
  }

  private async open(path: string, tag: string): Promise<Tab | null> {
    const file = this.files.get(path)
    if (!file) return null
    const session = new ChatSession(ChatService.getInstance())
    const tab: Tab = {
      session,
      tag,
      saved: nothing(),
      found: new Set(this.ids.get(path)),
      running: new Set(),
    }
    this.tabs.push(tab)
    this.act(tab, () => session.load(file))
    await this.settle()
    return tab
  }

  /** A person's message, which waits when the chat is busy. */
  private type(tab: Tab, what = 'sent'): Promise<void> {
    const text = this.say(tab.tag, what)
    this.typed.set(text, { tab, sent: new Set(), kept: false })
    this.tick()
    const sending = tab.session.sendMessage(text)
    this.act(tab, () => sending)
    return sending
  }

  /** No two rows are made at the same moment, so that one is told from another by it. */
  private tick(): void {
    vi.setSystemTime(Date.now() + 1)
  }

  /** What the provider is asked: each message once, by the tab it was typed in while that lives. */
  private asked(id: string, messages: Message[]): void {
    if (this.life.dead) return
    for (const row of messages) {
      const typed = row.role === 'user' && this.typed.get(textIn(row))
      if (!typed) continue
      if (!typed.sent.size && this.tabs.includes(typed.tab) && typed.tab.session.id !== id)
        this.broken ??= `"${textIn(row)}" was sent by another tab than the one it was typed in`
      typed.sent.add(row.timestamp!)
      if (typed.sent.size > 1) this.broken ??= `"${textIn(row)}" was sent ${typed.sent.size} times`
    }
    this.tick()
  }

  /** The texts every file has as messages, and those it says are waiting. */
  private written(): { said: Set<string>; waiting: Set<string> } {
    const said = new Set<string>()
    const waiting = new Set<string>()
    for (const path of this.disk.keys()) {
      if (!path.startsWith('Samples/')) continue
      const { messages, metadata } = parseChat(this.text(path))
      for (const { content } of messages) said.add(content)
      for (const { content } of metadata?.queuedMessages ?? []) waiting.add(content)
    }
    return { said, waiting }
  }

  /** What was typed is waiting, or said, or back in the field of the one who typed it. */
  private checkTyped(when: string): void {
    if (!this.typed.size) return
    const { said, waiting } = this.written()
    const held = new Set<string>()
    for (const { session } of this.tabs) {
      const queue = session.queuedMessages.value.map(({ content }) => content)
      const shown = new Set(session.allChatMessages.map(({ content }) => content))
      for (const text of queue)
        if (shown.has(text) || queue.indexOf(text) !== queue.lastIndexOf(text))
          throw new Broken(`"${text}" is shown twice ${when}`)
      for (const text of [...queue, ...shown]) held.add(text)
      for (const text of this.typed.keys())
        if (session.draft.value.text.includes(text)) this.typed.delete(text)
    }
    for (const [text, typed] of this.typed) {
      if (said.has(text) || waiting.has(text)) typed.kept = true
      else if (typed.kept && !held.has(text)) throw new Broken(`"${text}" is lost ${when}`)
    }
  }

  /** Something a person does: it goes on by itself, and a refusal is only a refusal. */
  private act(tab: Tab, work: () => Promise<unknown> | unknown): void {
    const { life } = this
    const done = (async () => work())().then(noop, (error: unknown) => {
      if (!life.dead) this.story.push(`(${String((error as Error)?.message ?? error)})`)
    })
    tab.running.add(done)
    void done.then(() => tab.running.delete(done))
  }

  /** Lets everything go on until it is done or waits for something only a later step gives. */
  private async settle(): Promise<void> {
    const idle = (this.run.padding ?? 0) > 1_000_000 ? 60 : 12
    let quiet = 0
    let seen = this.writes
    const startingWrites = seen
    while (quiet < idle && !this.killed) {
      await macrotask()
      if (this.run.deviceTabs && this.writes - startingWrites > 64)
        throw new Broken('device kept writing without a new delivery or action')
      const working = this.tabs.some(
        (tab) => tab.running.size > 0 || tab.session.persistence.writing !== null
      )
      if (this.writes !== seen) quiet = 0
      else quiet += working && !this.slow.size && !model.held.size ? 0.02 : 1
      seen = this.writes
    }
    if (this.killed) await this.restart('killed')
  }

  private async pass(ms: number): Promise<void> {
    vi.advanceTimersByTime(ms)
    await this.settle()
  }

  /** The app goes away with whatever it was doing, and a new one opens the same tabs. */
  private async restart(how: string): Promise<void> {
    this.life.dead = true
    this.killed = false
    this.fault = null
    this.swap = null
    this.slow.clear()
    model.held.clear()
    this.answers = []
    for (let i = 0; i < 20; i++) await macrotask()
    const { said, waiting } = this.written()
    for (const [text, typed] of this.typed) {
      typed.restarted = true
      if (said.has(text)) typed.kept = true
      // Said only in the memory of the app that went away: what is left is that it waits.
      else typed.sent.clear()
      if (!said.has(text) && !waiting.has(text)) this.typed.delete(text)
    }
    const tabs = this.tabs
      .map(({ tag, path, session }) => ({ tag, path: path ?? session.currentChatFile.value?.path }))
      .filter(
        (tab, at, all) =>
          this.run.deviceTabs || all.findIndex(({ path }) => path === tab.path) === at
      )
    const kept = this.tabs.map(({ saved, path, session }) => ({
      saved,
      path: path ?? session.currentChatFile.value?.path,
    }))
    this.closeAll()
    for (let i = 0; i < 20; i++) await macrotask()
    if (!this.run.deviceTabs) vi.clearAllTimers()
    this.tabs = []
    await this.boot()
    for (const { tag, path } of tabs) if (path) await this.open(path, tag)
    if (this.killed) return
    // A phone leaves a long file cut short, and the copy that has all of it, to a computer.
    for (const { saved, path } of kept)
      if (
        path &&
        this.disk.has(path) &&
        !(this.phone && this.disk.has(chatCopyPath(this.app as unknown as App, path)))
      )
        this.checkHolds(saved, path, `after the app was ${how}`)
  }

  private closeAll(): void {
    for (const { session } of this.tabs) session.destroy()
    if (this.run.deviceTabs) {
      for (const service of this.deviceServices.values()) {
        const instance = service as { destroy?: () => void }
        instance.destroy?.()
      }
      this.deviceServices.clear()
    } else {
      AgentsService.destroyCurrent()
      CommentService.getInstance().destroy()
      ChatService.getInstance().destroy()
      ChatStorage.destroy()
    }
  }

  async end(): Promise<void> {
    this.life.dead = true
    this.closeAll()
    for (let i = 0; i < 5; i++) await macrotask()
    process.off('unhandledRejection', this.onUnhandled)
    model.asked = noop
    vi.clearAllTimers()
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    Object.assign(Platform, { isPhone: false, isMobile: false })
    Object.assign(phoneLimits, { phone: false, defer: 4 * 1024 * 1024, page: 16 * 1024 * 1024 })
    Notice.shown.length = 0
  }

  // ── What must hold ──

  private known(path: string): Known {
    const parsed = parseChat(this.text(path))
    const known = knownFrom(parsed.messages, parsed.internalMessages)
    if (this.foreign) for (const said of known.messages.values()) marksMayGo.add(said)
    return known
  }

  private held({ session, found }: Tab): Known {
    const { allChatMessages, allInternalMessages } = session
    const paged = !!session.displayPages?.phone
    const ours = (id: string | undefined) => !paged || (!!id && !found.has(id))
    return knownFrom(
      allChatMessages.filter(({ id }) => ours(id)),
      allInternalMessages.filter((row) => ours(row.chatMessageId))
    )
  }

  private checkHolds(what: Known, path: string, when: string): void {
    const there = this.known(path)
    for (const [id, said] of what.messages)
      if (!covers(said, there.messages.get(id)))
        throw new Broken(`${path} does not hold ${id} (${said.text.slice(0, 40)}) ${when}`)
    for (const row of what.rows)
      if (!there.rows.has(row)) throw new Broken(`${path} lost a row ${row.slice(0, 90)} ${when}`)
  }

  /** Everything that must be true whenever nothing is being written. */
  private check(when: string): void {
    if (this.broken) throw new Broken(this.broken)
    for (const [id, times] of this.ran)
      if (times > 1) throw new Broken(`the call ${id} ran ${times} times ${when}`)
    for (const path of this.disk.keys()) if (path.startsWith('Samples/')) this.checkFile(path, when)
    this.checkTyped(when)
    if (this.slow.size) return
    for (const tab of this.tabs) {
      const { session } = tab
      const file = session.currentChatFile.value
      if (!file || session.persistence.writing || tab.running.size || session.isBusy) continue
      const { unsaved } = session
      if (!unsaved.value) {
        // A file deleted under an open chat is not made again until something is said in it.
        if (!this.disk.has(file.path)) {
          tab.saved = nothing()
          continue
        }
        // Another tab has just written it: this one looks at it in a moment.
        if ((session.persistence as unknown as { fileCheck: number | null }).fileCheck !== null)
          continue
        tab.saved = this.held(tab)
        this.checkHolds(tab.saved, file.path, `though it shows as saved, ${when}`)
      } else if (unsaved.value.copy)
        this.checkHolds(this.held(tab), unsaved.value.copy, `though it is named, ${when}`)
    }
  }

  /** Nothing twice, nothing before what it answers, nothing of another chat. */
  private checkFile(path: string, when: string): void {
    const parsed = parseChat(this.text(path))
    const at = new Map<string, number>()
    const tags = new Set<string>()
    const fail = (what: string): never => {
      throw new Broken(`${path}: ${what} ${when}`)
    }
    for (const [index, message] of parsed.messages.entries()) {
      if (at.has(message.id)) fail(`${message.id} is there twice`)
      at.set(message.id, index)
      const tag = /^([A-Z])\|/.exec(message.content)?.[1]
      if (tag) tags.add(tag)
    }
    if (tags.size > 1) fail('messages of two chats')
    const parent = new Map(parsed.messages.map((message) => [message.id, message.parentId]))
    const depth = new Map<string, number>()
    const depthOf = (id: string): number => {
      const chain: string[] = []
      let current: string | undefined = id
      while (current && !depth.has(current)) {
        if (chain.includes(current)) fail(`${current} answers itself`)
        chain.push(current)
        current = parent.get(current) ?? undefined
      }
      let below = current ? depth.get(current)! : 0
      for (const one of chain.reverse()) depth.set(one, ++below)
      return depth.get(id)!
    }
    const isAbove = (above: string, below: string): boolean => {
      if (depthOf(above) >= depthOf(below)) return false
      let current: string | undefined = below
      while (current && current !== above) current = parent.get(current) ?? undefined
      return current === above
    }
    // Two people's texts never repeat, so a repeated one on a single path is a doubled message.
    const leaves = new Set(at.keys())
    for (const above of parent.values()) if (above) leaves.delete(above)
    for (const leaf of leaves) {
      const texts = new Set<string>()
      let current: string | undefined = leaf
      while (current) {
        const message: ChatMessage | undefined = parsed.messages[at.get(current) ?? -1]
        if (!message) break
        if (/^[A-Z]\|/.test(message.content)) {
          if (texts.has(message.content)) fail(`"${message.content.slice(0, 40)}" is said twice`)
          texts.add(message.content)
        }
        current = message.parentId
      }
    }
    const rows = parsed.internalMessages.filter(told)
    const seen = new Set<string>()
    let before: string | undefined
    for (const row of rows) {
      const key = rowKey(row)
      if (seen.has(key)) fail(`the row ${key.slice(0, 90)} is there twice`)
      seen.add(key)
      // A call nobody answered is settled by whatever ends it, however much later.
      if (row.role === 'toolResult') continue
      const id = row.chatMessageId
      if (id && before && at.has(id) && at.has(before) && isAbove(id, before))
        fail(`the row of ${id} comes after the one of ${before}`)
      if (id) before = id
    }
  }

  /** Everything on the disk, for the eyes of whoever looks into a failure. */
  dump(): string {
    return [...this.disk.keys()]
      .map((path) => {
        const { messages, internalMessages, metadata } = parseChat(this.text(path))
        const brief = (text: string) => text.slice(0, 30).replace(/x{5,}|r{5,}/g, '…')
        return [
          `${path} ${metadata?.title}, leaf ${metadata?.activeLeafId}, ${this.disk.get(path)!.bytes.length} bytes`,
          ...messages
            .slice(-12)
            .map(
              (m) =>
                `   ${m.id} < ${m.parentId} ${m.role} ${brief(m.content)} ${m.toolCallId ?? ''} ${m.toolStatus ?? ''} ${brief(m.toolResult ?? '')}`
            ),
          ...internalMessages.slice(-12).map((row) => `   | ${rowKey(row).slice(0, 110)}`),
        ].join('\n')
      })
      .join('\n')
  }

  // ── The steps ──

  /** Everything the run is made of, and at the end what must come right by itself. */
  async live(): Promise<void> {
    await this.start()
    try {
      this.check('at the start')
      for (const [at, [name, seed]] of this.run.steps.entries()) {
        const rng = random(seed)
        const tab = this.tabs.length ? rng.pick(this.tabs) : null
        // Nobody can do anything in a tab that is still being opened.
        const ready = !!tab && (!!tab.session.currentChatFile.value || !tab.running.size)
        if (!ready && !SAFE_ACTIONS.has(name) && name !== 'open') continue
        this.story.push(`${at}:${name}`)
        for (const [path, { bytes }] of this.disk)
          if (path.startsWith('Samples/')) {
            const known = this.versions.get(path) ?? []
            if (known.at(-1) !== bytes) this.versions.set(path, [...known, bytes].slice(-12))
          }
        await STEPS[name].call(this, rng, tab as Tab)
        await this.settle()
        // The next thing may happen before this one is written down.
        if (rng.chance(0.3)) continue
        await this.pass(400)
        // A file changed by somebody else is looked at once it has been left alone for a moment.
        // Giving back what is gone is a change too, for the other tabs of the chat to look at.
        for (let n = 0; n < 3; n++) await this.pass(2_500)
        this.check(`after ${at}:${name}`)
      }
      await this.recover()
    } finally {
      await this.end()
    }
  }

  private async recover(): Promise<void> {
    this.story.push('recover')
    this.fault = null
    this.unread = 0
    this.swap = null
    this.wake()
    model.letGo()
    await this.settle()
    for (const ms of [400, 20_000, 60_000, 600_000, 600_000, 400]) await this.pass(ms)
    this.check('once the trouble was over')
    for (const { session } of this.tabs) {
      // A phone that cannot load the whole file goes on in the one beside it, and says so.
      const file = session.currentChatFile.value
      const part =
        !!session.displayPages?.phone ||
        (this.phone && !!file && file.stat.size > phoneLimits.defer)
      if (part && !session.losesUnsaved) continue
      if (session.unsaved.value) throw new Broken('a chat stays unsaved after the trouble is over')
    }
    await this.restart('closed at the end')
    await this.pass(400)
    this.check('at the end')
  }

  private wake(): void {
    for (const go of [...this.slow]) go()
    this.slow.clear()
  }

  /** What somebody else does to a file, the app being told of it as it is of any change. */
  private async outside(path: string, bytes: Uint8Array | null): Promise<void> {
    // Somebody else may take away what only that file had.
    this.typed.forEach((typed) => (typed.kept = false))
    // An older version that lists a message as waiting, after the conversation went on in another
    // file and the app was started again: nothing in it, nor in a tab of it, says it was sent.
    for (const { content } of bytes
      ? (parseChat(decoder.decode(bytes)).metadata?.queuedMessages ?? [])
      : []) {
      const here = this.tabs.filter(({ session }) => session.currentChatFile.value?.path === path)
      const known = here.some(({ session }) =>
        session.allChatMessages.some((message) => message.content === content)
      )
      const typed = this.typed.get(content)
      if (typed?.restarted && !known) typed.sent.clear()
    }
    if (bytes) this.put(path, bytes, false)
    else this.drop(path)
    // Nobody can be asked for what no file has any more and no open chat remembers.
    for (const tab of this.tabs)
      if (tab.session.currentChatFile.value?.path === path) {
        const left = this.disk.has(path) ? this.known(path) : nothing()
        tab.saved = {
          messages: new Map(
            [...tab.saved.messages].filter(([id, said]) => covers(said, left.messages.get(id)))
          ),
          rows: new Set([...tab.saved.rows].filter((row) => left.rows.has(row))),
        }
      }
    await this.notice(path)
  }

  private anyPath(rng: Random, tab: Tab | null): string | null {
    const path = tab?.session.currentChatFile.value?.path
    if (path && this.disk.has(path)) return path
    const there = [...this.disk.keys()].filter((at) => at.startsWith('Samples/'))
    return there.length ? rng.pick(there) : null
  }

  /** The same chat gone on with on another device, from this version of it. */
  private elsewhere(rng: Random, text: string, rewritten: boolean): string | null {
    const parsed = parseChat(text)
    if (!parsed.metadata || parsed.damaged || parsed.torn) return null
    const tag = /^([A-Z])\|/.exec(parsed.messages[0]?.content ?? '')?.[1]
    const from = parsed.messages.filter(
      (message) => message.role === 'assistant' && message.content && !message.toolCallId
    )
    if (!tag || !from.length) return null
    const n = ++this.made
    const above = rng.chance(0.6) ? from.at(-1)! : rng.pick(from)
    const added: ChatMessage[] = [
      {
        id: `f${n}-u`,
        parentId: above.id,
        role: 'user',
        content: `${tag}|foreign ${n}`,
        timestamp: n,
      },
      {
        id: `f${n}-a`,
        parentId: `f${n}-u`,
        role: 'assistant',
        content: `${tag}|foreign answer ${n}`,
        timestamp: n,
      },
    ]
    const next: ChatSnapshot = {
      metadata: {
        ...parsed.metadata,
        ...(rng.chance(0.5) ? { activeLeafId: `f${n}-a` } : {}),
        ...(rng.chance(0.3) ? { title: `Sample title ${n}` } : {}),
      },
      messages: [...parsed.messages, ...added],
      internalMessages: [...parsed.internalMessages, ...added.map((one) => this.row(one))],
    }
    if (rewritten) return serializeChat(next)
    const log = new ChatLogWriter()
    log.adopt(parsed)
    const plan = log.plan(next)
    return plan.kind === 'append' ? text + plan.data : serializeChat(next)
  }

  /**
   * One message of another device put into an older version of a file, drawn out to a length of
   * bytes. Null when that version is too long for it.
   */
  private stretched(text: string, size: number): string | null {
    const parsed = parseChat(text)
    const tag = /^([A-Z])\|/.exec(parsed.messages[0]?.content ?? '')?.[1]
    if (!parsed.metadata || parsed.damaged || !tag || parsed.version !== 2) return null
    const n = ++this.made
    const row = (padding: number) =>
      JSON.stringify({
        k: 'msg',
        id: `s${n}-u`,
        parentId: parsed.messages.findLast(({ role }) => role === 'assistant')?.id,
        role: 'user',
        content: `${tag}|stretched ${n} ${'z'.repeat(padding)}`,
        timestamp: n,
      }) + '\n'
    const start = parsed.torn ? text + '\n' : text
    const left = size - encoder.encode(start + row(0)).length
    return left < 0 ? null : start + row(left)
  }

  private readonly say = (tag: string, what: string) => `${tag}|${what} ${++this.made}`
  private call(tag: string, name: string, size: number): ToolCallContent {
    return {
      type: 'toolCall',
      id: `call-${++this.made}`,
      name,
      arguments: { size, tag },
    } as ToolCallContent
  }

  static readonly steps = {
    async send(this: ChatChaos, rng: Random, tab: Tab) {
      this.answers = [{ text: [this.say(tab.tag, 'reply')] }]
      this.type(tab)
    },
    async tool(this: ChatChaos, rng: Random, tab: Tab) {
      const size = rng.pick([10, 2_000, 30_000, 90_000])
      const calls = [this.call(tab.tag, 'sample_read', size)]
      if (rng.chance(0.3)) calls.push(this.call(tab.tag, 'sample_read', 10))
      this.answers = [
        { text: [this.say(tab.tag, 'looking')], calls },
        { text: [this.say(tab.tag, 'found')] },
      ]
      this.type(tab)
    },
    async ask(this: ChatChaos, rng: Random, tab: Tab) {
      const calls = [this.call(tab.tag, 'sample_ask', rng.pick([10, 40_000]))]
      if (rng.chance(0.3)) calls.push(this.call(tab.tag, 'sample_ask', 10))
      this.answers = [{ text: rng.chance(0.5) ? [this.say(tab.tag, 'asking')] : [], calls }]
      this.type(tab)
    },
    async decide(this: ChatChaos, rng: Random, tab: Tab) {
      const { session } = tab
      if (!session.pendingToolCalls.value.length) return
      this.answers = [{ text: [this.say(tab.tag, 'decided')] }]
      const how = rng.pick(['yes', 'yes', 'yes', 'no', 'stop'])
      this.act(tab, () =>
        how === 'yes'
          ? session.approveToolCall()
          : how === 'no'
            ? session.rejectToolCall()
            : session.stopFromApproval()
      )
    },
    async cut(this: ChatChaos, rng: Random, tab: Tab) {
      const text = [this.say(tab.tag, 'cut'), ' second', ' third', ' last']
      this.answers = [{ text, holdAfter: rng.int(text.length + 1) }]
      this.type(tab)
      await this.settle()
      this.act(tab, () => {
        if (!rng.chance(0.5)) return tab.session.stopReplyForClose()
        // Stop gives what waits back to the field it was typed in.
        const back = tab.session.takeQueuedMessages().map(({ content }) => content)
        tab.session.draft.value.text = [tab.session.draft.value.text, ...back].join('\n')
        tab.session.abort()
      })
    },
    /** An answer still being written while other things happen. */
    async hold(this: ChatChaos, rng: Random, tab: Tab) {
      const text = [this.say(tab.tag, 'held'), ' second']
      this.answers = [{ text, holdAfter: rng.int(3) }]
      this.type(tab)
    },
    /** Typed while the chat is answering. */
    async queue(this: ChatChaos, rng: Random, tab: Tab) {
      if (!tab.session.isBusy) {
        this.answers = [{ text: [this.say(tab.tag, 'held'), ' second'], holdAfter: rng.int(3) }]
        this.type(tab)
        await this.settle()
      }
      for (let n = 1 + rng.int(2); n > 0; n--) this.type(tab, 'waits')
    },
    /** Taken back from the queue, in whichever tab shows it. */
    async unqueue(this: ChatChaos, rng: Random, tab: Tab) {
      const peer = this.tabs.find(
        (other) =>
          other.session.currentChatFile.value?.path === tab.session.currentChatFile.value?.path &&
          other.session.queuedMessages.value.some(
            ({ content }) => this.typed.get(content)?.tab !== other
          )
      )
      const owner = peer ?? tab
      const { queuedMessages } = owner.session
      if (!queuedMessages.value.length) return
      const fromOther = queuedMessages.value.filter(
        ({ content }) => this.typed.get(content)?.tab !== owner
      )
      const { id, content } = rng.pick(fromOther.length ? fromOther : queuedMessages.value)
      owner.session.removeQueuedMessage(id)
      this.typed.delete(content)
    },
    async letGo(this: ChatChaos) {
      model.letGo()
    },
    async refused(this: ChatChaos, rng: Random, tab: Tab) {
      this.answers = [{ error: 'Sample 400 refusal' }]
      this.type(tab)
    },
    async again(this: ChatChaos, rng: Random, tab: Tab) {
      if (!tab.session.error.value) return
      this.answers = [{ text: [this.say(tab.tag, 'reply')] }]
      this.act(tab, () => tab.session.retryRequest())
    },
    async compact(this: ChatChaos, rng: Random, tab: Tab) {
      this.act(tab, () => tab.session.compact())
    },
    async edit(this: ChatChaos, rng: Random, tab: Tab) {
      const { session } = tab
      const mine = session.messages.value.filter((m) => m.role === 'user')
      if (session.isBusy || session.isMidTurn || !mine.length) return
      this.answers = [{ text: [this.say(tab.tag, 'reply')] }]
      this.act(tab, async () => {
        if (session.historyIsPaged && !(await session.readWholeHistory())) return
        session.createBranch(rng.pick(mine).parentId ?? null)
        await this.type(tab, 'edited')
      })
    },
    async retry(this: ChatChaos, rng: Random, tab: Tab) {
      const { session } = tab
      const answers = session.messages.value.filter((m) => m.role !== 'user')
      if (!answers.length || session.isBusy) return
      this.answers = [{ text: [this.say(tab.tag, 'reply')] }]
      const { id } = rng.pick(answers)
      const path = session.messages.value
      const asked = path
        .slice(
          0,
          path.findIndex((m) => m.id === id)
        )
        .findLast(isPerson)
      // The same words, asked for a second time.
      if (asked) this.typed.delete(asked.content)
      await this.unlessUnread(
        tab,
        async () => (await session.readWholeHistory()) && session.retryFromMessage(id)
      )
    },
    async branch(this: ChatChaos, rng: Random, tab: Tab) {
      const { session } = tab
      if (session.allMessages.value.length)
        await this.unlessUnread(tab, () =>
          session.switchBranch(rng.pick(session.allMessages.value).id)
        )
    },
    async mark(this: ChatChaos, rng: Random, tab: Tab) {
      const replies = tab.session.messages.value.filter(
        (m) => m.role === 'assistant' && /^[A-Z]\|/.test(m.content)
      )
      if (!replies.length) return
      const reply = rng.pick(replies)
      // Marked again, the same words have only the later colour.
      for (const { saved } of this.tabs) {
        const said = saved.messages.get(reply.id)
        if (said) saved.messages.set(reply.id, { ...said, marks: [] })
      }
      const color = rng.pick(['yellow', 'green'] as const)
      this.act(tab, () => tab.session.highlightReply(reply.id, reply.content.slice(2, 6), 2, color))
    },
    async rename(this: ChatChaos, rng: Random, tab: Tab) {
      const title = `Sample name ${++this.made}`
      this.act(tab, () =>
        rng.chance(0.5) ? tab.session.renameChat(title) : tab.session.applyAutomaticTitle(title)
      )
    },
    /** A tab closed as the sidebar closes one: it stays open when it cannot be saved. */
    async close(this: ChatChaos, rng: Random, tab: Tab) {
      const { session } = tab
      this.act(tab, async () => {
        await session.stopReplyForClose()
        try {
          await session.saveForRelease()
        } catch (error) {
          if (!session.unsaved.value || session.losesUnsaved) throw error
        }
        const path = session.currentChatFile.value?.path
        const held = this.held(tab)
        const copy = session.unsaved.value?.copy
        session.destroy()
        this.tabs = this.tabs.filter((one) => one !== tab)
        if (copy ?? (path && this.disk.has(path))) this.checkClosed(held, copy ?? path!)
      })
    },
    async open(this: ChatChaos, rng: Random) {
      if (this.tabs.length > 2) return
      const there = [...this.disk.keys()].filter((at) => at.startsWith('Samples/'))
      if (!there.length) return
      const path = this.disk.has(FIRST) && rng.chance(0.6) ? FIRST : rng.pick(there)
      const tag = /"content":"([A-Z])\|/.exec(this.text(path))?.[1]
      if (tag) await this.open(path, tag)
    },
    async wait(this: ChatChaos) {
      await this.pass(5_000)
    },
    async minute(this: ChatChaos) {
      await this.pass(60_000)
    },
    async fail(this: ChatChaos, rng: Random) {
      const mode = rng.pick(['before', 'middle', 'after'] as const)
      this.fault = { mode, skip: rng.int(5), times: 1, cut: rng.next() }
      this.story.push(`(${mode}, after ${this.fault.skip})`)
    },
    /** Nothing can be written for some time. */
    async refuse(this: ChatChaos, rng: Random) {
      const mode = rng.pick(['before', 'middle', 'after'] as const)
      this.fault = { mode, skip: rng.int(3), times: 2 + rng.int(20), cut: rng.next() }
      this.story.push(`(${mode}, ${this.fault.times} times)`)
    },
    async slow(this: ChatChaos, rng: Random) {
      this.fault = { mode: 'slow', skip: rng.int(4), times: 1, cut: 0 }
    },
    async wake(this: ChatChaos) {
      this.wake()
    },
    async killed(this: ChatChaos, rng: Random) {
      const mode = rng.pick(['before', 'middle', 'after'] as const)
      this.fault = { mode, kill: true, skip: rng.int(6), times: 1, cut: rng.next() }
      this.story.push(`(${mode}, after ${this.fault.skip})`)
    },
    async crash(this: ChatChaos) {
      await this.restart('killed')
    },
    /** The plugin turned off and on: what waits for its timer is written on the way out. */
    async reload(this: ChatChaos, rng: Random) {
      if (rng.chance(0.5)) for (const tab of this.tabs) this.act(tab, () => tab.session.flush())
      // The app does not wait for what this starts: it has to be under way already.
      else
        for (const tab of this.tabs) {
          tab.path = tab.session.currentChatFile.value?.path
          tab.session.destroy()
        }
      await this.settle()
      await this.restart('reloaded')
    },
    /** The whole of a long chat cannot be read for a moment. */
    async unread(this: ChatChaos, rng: Random) {
      this.unread = 1 + rng.int(3)
    },
    async older(this: ChatChaos, rng: Random, tab: Tab | null) {
      const path = this.anyPath(rng, tab)
      const known = path && this.versions.get(path)
      this.foreign = true
      if (path && known) await this.outside(path, rng.pick(known))
    },
    /**
     * As at cb6d1fb0e, replacements may change the saved queue without reconciling it into
     * an open tab. Only an observed matching bubble is evidence of a send elsewhere.
     */
    async olderQueue(this: ChatChaos, rng: Random, tab: Tab) {
      const path = tab.session.currentChatFile.value?.path
      if (!path || !this.disk.has(path)) return
      const parsed = parseChat(this.text(path))
      const waiting = parsed.metadata?.queuedMessages
      if (!parsed.metadata || !waiting?.length) return
      const gone = rng.pick(waiting)
      this.foreign = true
      await this.outside(
        path,
        encoder.encode(
          serializeChat({
            ...parsed,
            metadata: {
              ...parsed.metadata,
              queuedMessages: waiting.filter(({ id }) => id !== gone.id),
            },
          })
        )
      )
    },
    /** Another device sends a waiting message with the same public id. */
    async sentAway(this: ChatChaos, rng: Random, tab: Tab) {
      const path = tab.session.currentChatFile.value?.path
      if (!path || !this.disk.has(path)) return
      const parsed = parseChat(this.text(path))
      const pending = parsed.metadata?.queuedMessages?.filter(
        ({ id, content }) =>
          this.typed.get(content)?.sent.size === 0 &&
          tab.session.queuedMessages.value.some((entry) => entry.id === id) &&
          !parsed.messages.some((message) => message.id === id)
      )
      if (!parsed.metadata || !pending?.length) return
      const { id, content } = rng.pick(pending)
      const timestamp = Date.now()
      // The next request can include this remote row as history. Count that same row once.
      this.typed.get(content)?.sent.add(timestamp)
      this.tick()
      this.foreign = true
      await this.outside(
        path,
        encoder.encode(
          serializeChat({
            metadata: {
              ...parsed.metadata,
              activeLeafId: id,
              queuedMessages: parsed.metadata.queuedMessages?.filter((entry) => entry.id !== id),
            },
            messages: [
              ...parsed.messages,
              { id, content, parentId: parsed.metadata.activeLeafId, role: 'user', timestamp },
            ],
            internalMessages: [
              ...parsed.internalMessages,
              { role: 'user', content, chatMessageId: id, timestamp },
            ],
          })
        )
      )
    },
    async foreign(this: ChatChaos, rng: Random, tab: Tab | null) {
      const path = this.anyPath(rng, tab)
      if (!path) return
      const base = rng.chance(0.7)
        ? this.text(path)
        : decoder.decode(rng.pick(this.versions.get(path) ?? [this.disk.get(path)!.bytes]))
      const next = this.elsewhere(rng, base, rng.chance(0.4))
      this.foreign = true
      if (next) await this.outside(path, encoder.encode(next))
    },
    /** Gone on with elsewhere from an older version, and longer than this one all the same. */
    async longer(this: ChatChaos, rng: Random, tab: Tab | null) {
      const path = this.anyPath(rng, tab)
      if (!path) return
      const older = decoder.decode(
        rng.pick(this.versions.get(path) ?? [this.disk.get(path)!.bytes])
      )
      const { length } = this.disk.get(path)!.bytes
      const next = this.stretched(older, length + 1 + rng.int(4_000))
      this.foreign = true
      if (next) await this.outside(path, encoder.encode(next))
    },
    /** Another version as long as this one, right after a write of this app. */
    async same(this: ChatChaos, rng: Random) {
      const [after, which] = [rng.int(12), rng.next()]
      this.swap = {
        after,
        make: (now, path) => {
          const known = this.versions.get(path) ?? []
          const older = known[Math.floor(which * known.length)]
          return older ? this.stretched(decoder.decode(older), encoder.encode(now).length) : null
        },
      }
    },
    /** The last line of another device without its line break, at rest or under an append. */
    async unended(this: ChatChaos, rng: Random, tab: Tab | null) {
      const make = (text: string) =>
        this.elsewhere(rng, text, rng.chance(0.3))?.slice(0, -1) ?? null
      if (rng.chance(0.6)) {
        this.swap = { after: null, make }
        return
      }
      const path = this.anyPath(rng, tab)
      const next = path && make(this.text(path))
      this.foreign = true
      if (next) await this.outside(path, encoder.encode(next))
    },
    /** The file goes, and the one made in its place is there though it is said to have failed. */
    async remade(this: ChatChaos, rng: Random, tab: Tab | null) {
      const path = this.anyPath(rng, tab)
      if (!path) return
      this.removed.set(path, this.disk.get(path)!.bytes)
      await this.outside(path, null)
      const mode = rng.chance(0.8) ? 'after' : 'middle'
      this.fault = { mode, skip: 0, times: 1, cut: rng.next(), creating: true }
    },
    /** A mark whose write reaches the disk and is said to have failed. */
    async markFailed(this: ChatChaos, rng: Random, tab: Tab) {
      this.fault = { mode: 'after', skip: 1, times: 1, cut: 0 }
      await ChatChaos.steps.mark.call(this, rng, tab)
    },
    async truncated(this: ChatChaos, rng: Random, tab: Tab | null) {
      const path = this.anyPath(rng, tab)
      if (!path) return
      const { bytes } = this.disk.get(path)!
      // Another tab may give a message back as it knows it: from before a mark.
      if (this.tabs.length > 1) this.foreign = true
      await this.outside(path, bytes.slice(0, Math.floor(bytes.length * rng.next())))
    },
    async removed(this: ChatChaos, rng: Random, tab: Tab | null) {
      const path = this.anyPath(rng, tab)
      if (!path) return
      this.removed.set(path, this.disk.get(path)!.bytes)
      await this.outside(path, null)
    },
    async back(this: ChatChaos) {
      for (const [path, bytes] of this.removed)
        if (!this.disk.has(path)) await this.outside(path, bytes)
      this.removed.clear()
    },
    /** A safety copy an earlier app left behind. */
    async leftover(this: ChatChaos, rng: Random, tab: Tab | null) {
      const path = this.anyPath(rng, tab)
      // One left by an earlier app cannot appear in the middle of a write of this one.
      if (!path || this.slow.size) return
      const copy = chatCopyPath(this.app as unknown as App, path)
      if (this.disk.has(copy)) return
      const now = this.text(path)
      const older = decoder.decode(
        rng.pick(this.versions.get(path) ?? [this.disk.get(path)!.bytes])
      )
      const more = this.elsewhere(rng, now, false) ?? now
      const [original, target] = rng.pick([
        [older, now],
        [now, more],
        [older, more],
      ])
      const { raw } = await encodeRewriteCopy(rng.chance(0.8) ? path : OTHER, original, target)
      this.folders.add('.obsidian/plugins/abele').add(COPIES)
      this.put(copy, encoder.encode(rng.chance(0.8) ? raw : raw.slice(0, raw.length / 2)), false)
    },
  }

  /** A press that needs the whole history changes nothing when that cannot be read. */
  private async unlessUnread(tab: Tab, press: () => unknown): Promise<void> {
    const { session } = tab
    const before = session.branchLeafId
    const met = this.unreadMet
    const alone = !session.isBusy
    this.act(tab, press)
    await this.settle()
    if (alone && this.unreadMet > met && this.tabs.includes(tab) && session.branchLeafId !== before)
      this.broken ??= 'a press moved a chat whose history could not be read'
  }

  private checkClosed(held: Known, path: string): void {
    try {
      this.checkHolds(held, path, 'though it was closed as saved')
    } catch (error) {
      this.broken ??= (error as Error).message
    }
  }
}

const STEPS: Record<StepName, (this: ChatChaos, rng: Random, tab: Tab) => Promise<void>> =
  ChatChaos.steps
export type StepName = keyof typeof ChatChaos.steps

const PERSON: StepName[] = [
  ...(['send', 'send', 'send', 'send', 'tool', 'tool', 'ask', 'ask', 'decide', 'decide'] as const),
  ...(['cut', 'hold', 'letGo', 'refused', 'again', 'compact', 'edit', 'retry', 'branch'] as const),
  ...(['queue', 'queue', 'queue', 'unqueue'] as const),
  ...(['mark', 'rename', 'close', 'open', 'open', 'wait', 'minute', 'wake'] as const),
]
const TROUBLE: StepName[] = [
  ...(['fail', 'fail', 'refuse', 'slow', 'killed', 'killed', 'crash', 'reload'] as const),
  ...([
    'older',
    'foreign',
    'foreign',
    'truncated',
    'removed',
    'back',
    'leftover',
    'unread',
  ] as const),
  ...(['longer', 'same', 'unended', 'remade', 'markFailed'] as const),
  'olderQueue',
  'sentAway',
]

/** What a seed means. Every kind of chat gets its share of them. */
export function runOf(seed: number): Run {
  const rng = random(seed)
  const steps: Step[] = Array.from({ length: 6 + rng.int(18) }, () => [
    rng.pick(rng.chance(0.55) ? PERSON : TROUBLE),
    rng.int(1_000_000),
  ])
  const kind = rng.next()
  if (kind < 0.35) return { steps }
  if (kind < 0.55) return { steps, padding: 80_000 }
  if (kind < 0.75) return { steps, padding: 80_000, native: true }
  if (kind < 0.98) return { steps, phone: true, turns: 40, padding: rng.pick([0, 60_000, 120_000]) }
  return { steps: steps.slice(0, 8), padding: 4_600_000, native: rng.chance(0.5) }
}

export async function attempt(run: Run): Promise<string | null> {
  const chaos = new ChatChaos(run)
  try {
    await chaos.live()
    return null
  } catch (error) {
    const what = error instanceof Broken ? error.message : String((error as Error).stack)
    return `${what}\n  ${chaos.story.join(', ')}${process.env.ABELE_CHAT_CHAOS_DUMP ? `\n${chaos.dump()}` : ''}`
  }
}

/** The fewest steps that still go wrong in the same way. */
export async function smallest(run: Run): Promise<Run> {
  const kind = (failure: string | null) =>
    failure
      ?.split('\n')[0]
      .replace(/\S*(\d|\/)\S*/g, '')
      .replace(/ (after|at|once) .*$/, '')
      .slice(0, 60)
  const wanted = kind(await attempt(run))
  let { steps } = run
  for (let size = Math.ceil(steps.length / 2); size >= 1; ) {
    let smaller = false
    for (let at = 0; at < steps.length; ) {
      const without = [...steps.slice(0, at), ...steps.slice(at + size)]
      if (kind(await attempt({ ...run, steps: without })) === wanted) {
        steps = without
        smaller = true
      } else at += size
    }
    if (size === 1 && !smaller) break
    size = Math.max(1, Math.floor(size / 2))
  }
  return { ...run, steps }
}
