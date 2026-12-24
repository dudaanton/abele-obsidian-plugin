// The saved requests of one project on one node: what the Requests view and a request's tab draw,
// and the moves they make. No Obsidian here: keys, scripts, the recording and remembered choices
// come in through ports, so sending is tested without the key store, a script or a debugger.
//
// A send goes the same way from a person and from an agent: the environment's values are put in,
// the script before runs on the request with keys still by name, the keys go in last, the node
// sends and is followed until the answer is in, then the script after reads the answer and the
// checks are read. Secrets of the environment (a token from an answer) live only in memory here.
import { reactive } from 'vue'
import { agentText } from '@/i18n/streamBText'
import { credential, SECRET_NAME, scrubSecrets, literalSecretParts } from './importers/shared'
import { canonicalJson } from '@/helpers/canonicalJson'
import { FileCollections, type FileEnvironmentBase } from './FileCollections'
import type { HttpOutcome, HttpSend } from '@/components/debugger/http/types'
import {
  addressOf,
  carries,
  evaluateChecks,
  missingVars,
  outgoing,
  sentAsForm,
  varsOf,
  whyBlocked,
  type Outgoing,
} from './resolve'
import {
  collectionOf,
  followSend,
  freeName,
  isConflict,
  isMissing,
  isUnanswered,
  originOf,
  outcomeOf,
  reasonOf,
  requestIdFor,
  sentAtWords,
} from './shapes'
import type { RequestsPorts, SendOptions } from './ports'
import { HeldSecrets } from './secrets'
import { answerOf, wholeBody } from './history'
import { untilAborted } from './lifetime'
export { forgetRequestSecrets, outcomeOf, requestIdFor, sentAtWords } from './shapes'
export type { RequestScriptInput, RequestScriptResult, RequestsPorts, SendOptions } from './ports'
import type {
  EnvironmentDoc,
  HttpRpc,
  RequestDoc,
  RequestList,
  SendSummary,
  WireResponse,
} from './wire'

export interface RequestEntry {
  doc?: RequestDoc
  /** What `doc` was read or last written as, where the node says so. */
  revision?: string
  error?: string
  /** `doc` was typed here and the node did not take it: nothing read later goes over it, until it
   * is saved or the person chooses the node's version. */
  unsaved?: boolean
  history: HttpSend[]
  /** The answer shown: the latest, or the one of `shown`. */
  outcome?: HttpOutcome
  shown?: string
  /** Most recently started send, whose answer is shown unless one of the history is. */
  latestSend?: string
  compare?: HttpSend
  /** Sends that went into a recording: their run and step. */
  runs: Map<string, { runId: string; step?: string }>
}

/** An environment and its values as one send takes them. */
interface InUse {
  name?: string
  env?: EnvironmentDoc
}

/** One send of a request, from the press of Send until every send beside it is done. */
interface Going {
  /** What it goes out with, once it is ready to; until then the tab does not show it. */
  doc?: RequestDoc
  sendId?: string
  outcome?: HttpOutcome
  response?: WireResponse
  done?: boolean
}

/** The send the tab shows: of those that went out, the one started last. */
const shownOf = (sends: Going[] = []) => sends.findLast((going) => going.doc)

/** Forgets the sends of a request once none is on its way any more. */
function settle(sends: Map<string, Going[]>, id: string, left = sends.get(id) ?? []) {
  if (left.every((going) => going.done)) sends.delete(id)
  else sends.set(id, left)
}

/** Shows a send in the tab with what is known of it so far. The only place that does, so an earlier
 * answer still being read for the tab never comes in over it. */
function showGoing(
  id: string,
  entry: RequestEntry,
  going: Going,
  answerReads: Map<string, symbol>
) {
  answerReads.set(id, Symbol())
  entry.latestSend = going.sendId
  entry.outcome = !going.outcome
    ? { kind: 'sending' }
    : JSON.stringify(entry.doc) === JSON.stringify(going.doc)
      ? going.outcome
      : undefined
  // An earlier answer opened while this one was out gives way to it, by name too.
  entry.shown = undefined
  entry.compare = undefined
}

const SAVE_AFTER_MS = 400
export class RequestsModel {
  readonly files?: FileCollections
  private stopFiles?: () => void
  private fileFollowers = 0
  private fileWatchEpoch = 0
  readonly state = reactive<{
    loading: boolean
    error: string
    folder: string
    collections: RequestList['collections']
    environments: string[]
    environment?: string
    env?: EnvironmentDoc
    /** Requests being sent now. */
    sending: string[]
    /** Sends go into the recording while one goes on. */
    intoRecording: boolean
    timeouts: Record<string, number>
    entries: Record<string, RequestEntry>
  }>({
    loading: false,
    error: '',
    folder: '',
    collections: [],
    environments: [],
    sending: [],
    intoRecording: true,
    timeouts: {},
    entries: {},
  })
  private readonly saves = new Map<string, { timer: number; work?: Promise<void> }>()
  /** How often a request was typed in or written here: a read begun before that is behind it. */
  private readonly touched = new Map<string, number>()
  /** The write of a saved request on its way to the node. */
  private readonly writing = new Map<string, Promise<unknown>>()
  /** All that was sent to be saved with no answer since the last save confirmed: any of it may
   * be what the node has now. */
  private readonly unanswered = new Map<string, Set<string>>()
  /** The write of an environment on its way: each is based on what the one before wrote. */
  private environmentTurn?: Promise<unknown>
  /** A new send or answer selection supersedes reads already in flight. */
  private readonly answerReads = new Map<string, symbol>()
  /** The sends of a request side by side, in the order Send was pressed. The tab shows the last of
   * them that went out, whichever was ready or is answered first. */
  private readonly going = new Map<string, Going[]>()
  /** The comparison asked for last, while its body is read. */
  private readonly comparisons = new Map<string, symbol>()
  private readonly listFollowers = new Set<() => boolean>()
  private stopListPolling?: () => void
  private readonly wait: (ms: number) => Promise<void>
  private readonly held: HeldSecrets
  /** Whether the last load got the saved requests and their environment, whatever came after. */
  private listed = false
  /** The environment being read; the one shown stays whole until its values are in. */
  private switching?: { name: string | undefined; work: Promise<void> }

  constructor(
    readonly rpc: HttpRpc,
    readonly projectId: string,
    private readonly ports: RequestsPorts
  ) {
    this.wait = ports.wait ?? ((ms) => new Promise((r) => window.setTimeout(r, ms)))
    this.held = new HeldSecrets(projectId)
    if (ports.files) this.files = new FileCollections(ports.files)
  }

  entry(id: string): RequestEntry {
    return (this.state.entries[id] ??= { history: [], runs: new Map() })
  }

  /** Invocation-local cancellation; the view and concurrent tools keep their own lifetimes. */
  forAgent(signal: AbortSignal, guard: () => void, onSend?: (id: string) => void): RequestsModel {
    const check = () => {
      signal.throwIfAborted()
      guard()
    }
    const rpc = new Proxy(this.rpc, {
      get(target, key) {
        const value: unknown = Reflect.get(target, key)
        if (typeof value !== 'function') return value
        return (...args: unknown[]) => {
          check()
          return untilAborted(Promise.resolve(value.apply(target, args)), signal).then(
            (result: unknown) => {
              if (
                key === 'send' &&
                result &&
                typeof result === 'object' &&
                'send_id' in result &&
                typeof result.send_id === 'string'
              )
                onSend?.(result.send_id)
              return result
            }
          )
        }
      },
    })
    const wait = this.wait
    return new Proxy(this, {
      get(target, key, receiver) {
        if (key === 'rpc') return rpc
        if (key === 'wait') return (ms: number) => untilAborted(wait(ms), signal)
        const value: unknown = Reflect.get(target, key, receiver)
        if (typeof value !== 'function') return value
        return (...args: unknown[]) => {
          check()
          return value.apply(receiver, args)
        }
      },
    })
  }

  timeout(id: string): number {
    const stored = this.state.timeouts[id] ?? Number(this.ports.prefs.get(`timeout:${id}`))
    return Number.isInteger(stored) && stored >= 1000 && stored <= 300000 ? stored : 300000
  }

  setTimeout(id: string, ms: number) {
    if (!Number.isInteger(ms) || ms < 1000 || ms > 300000)
      throw new Error('Choose a wait between 1 and 300 seconds')
    this.state.timeouts[id] = ms
    this.ports.prefs.set(`timeout:${id}`, String(ms))
  }

  // ── The list and the environment ──

  /** Enough to open, make or import a saved request: files of the project that cannot be listed
   * are said over the list, and are no reason to stop. */
  async loadSaved() {
    try {
      await this.load()
    } catch (e) {
      if (!this.listed) throw e
    }
  }

  async load() {
    this.state.loading = true
    this.listed = false
    try {
      // Saved collections do not depend on walking project request files. Restore them and
      // their environment first, even while the file index is slow after reconnecting.
      const list = await this.rpc.list(this.projectId)
      this.state.folder = list.folder
      this.state.collections = this.collectionsWithEdits(list.collections)
      this.state.environments = [
        ...list.environments,
        ...(this.files?.environments.map((e) => e.id) ?? []),
      ]
      this.state.error = ''
      const remembered = this.ports.prefs.get('environment')
      const chosen = this.chosenEnvironment()
      const pick =
        chosen && this.state.environments.includes(chosen)
          ? chosen
          : remembered && this.state.environments.includes(remembered)
            ? remembered
            : this.state.environments[0]
      if (pick !== chosen || (!this.state.env && !this.switching)) await this.readEnvironment(pick)
      this.listed = true
      await this.refreshFiles()
      // File environments are known only after that inventory. Keep a person's selection
      // made while it ran; otherwise restore the remembered file environment as well.
      const kept = this.ports.prefs.get('environment')
      const filePick =
        kept && this.state.environments.includes(kept)
          ? kept
          : (this.state.environment ?? this.state.environments[0])
      if (
        !this.switching &&
        this.state.environment === pick &&
        (filePick !== pick || !this.state.env)
      )
        await this.readEnvironment(filePick)
    } catch (e) {
      console.debug('[requests] List unavailable', e)
      this.state.error = reasonOf(e)
      throw e
    } finally {
      this.state.loading = false
    }
  }

  /** The environment asked for last, its values read or still on their way. */
  private chosenEnvironment() {
    return this.switching ? this.switching.name : this.state.environment
  }

  /** The name and its values change together, or not at all; the latest choice wins. */
  private readEnvironment(name: string | undefined): Promise<void> {
    const turn = { name, work: Promise.resolve() }
    this.switching = turn
    turn.work = (async () => {
      try {
        const env = name ? await this.environmentDoc(name) : undefined
        if (this.switching !== turn) return
        this.state.environment = name
        this.state.env = env
      } catch (e) {
        if (this.switching === turn) throw e
      } finally {
        if (this.switching === turn) this.switching = undefined
      }
    })()
    return turn.work
  }

  private async environmentDoc(name: string): Promise<EnvironmentDoc> {
    return (
      this.files?.environments.find((e) => e.id === name)?.doc ??
      (await this.rpc.environment(this.projectId, name))
    )
  }

  /** The environment shown, whole. */
  private inUse(): InUse {
    return { name: this.state.environment, env: this.state.env }
  }

  /** What a send goes in: the environment it names, read for it alone, or else the one picked
   * last, once its values are in. */
  private async environmentToSend(name?: string): Promise<InUse> {
    if (name !== undefined && name !== this.state.environment)
      return { name, env: await this.environmentDoc(name) }
    if (name === undefined) while (this.switching) await this.switching.work
    return this.inUse()
  }

  async selectEnvironment(name: string) {
    await this.readEnvironment(name)
    if (this.state.environment === name) this.ports.prefs.set('environment', name)
  }

  async createEnvironment(name: string, base?: string) {
    const env = await this.rpc.saveEnvironment(this.projectId, {
      name,
      vars: base ? [{ key: 'base', value: base }] : [],
    })
    this.state.environments = [...new Set([...this.state.environments, env.name])].sort()
    await this.selectEnvironment(env.name)
  }

  /** `base` is the project file as it was when the environment was opened for editing. */
  saveEnvironment(env: EnvironmentDoc, base?: FileEnvironmentBase) {
    return this.environmentInTurn(async () => {
      try {
        return await this.writeEnvironment(env, base)
      } catch (error) {
        if (!isConflict(error)) throw error
        // Opened again, it shows what the other device wrote.
        if (env.name === this.chosenEnvironment())
          await this.readEnvironment(env.name).catch((e) =>
            console.debug('[requests] Changed environment not read', e)
          )
        throw Object.assign(new Error(reasonOf(error)), { code: 'http_conflict' })
      }
    })
  }

  /** An environment as it is where it is kept, and what a save of it is based on. */
  async environmentNow(name: string): Promise<{ env: EnvironmentDoc; base?: FileEnvironmentBase }> {
    if (!this.files?.wasEnvironment(name))
      return { env: await this.rpc.environment(this.projectId, name) }
    await this.refreshFiles()
    const env = this.files.environments.find((e) => e.id === name)?.doc
    if (!env) throw new Error('The environment file is gone')
    return { env, base: this.files.environmentBase(name) }
  }

  private async environmentInTurn<T>(work: () => Promise<T>): Promise<T> {
    const turn = this.environmentTurn ? this.environmentTurn.catch(() => {}).then(work) : work()
    this.environmentTurn = turn
    try {
      return await turn
    } finally {
      if (this.environmentTurn === turn) this.environmentTurn = undefined
    }
  }

  private async writeEnvironment(env: EnvironmentDoc, base?: FileEnvironmentBase) {
    if (this.files?.wasEnvironment(env.name)) {
      const saved = await this.files.saveEnvironment(env, base)
      if (env.name === this.state.environment) this.state.env = saved
      return saved
    }
    // A secret's value never leaves memory: what was typed for it is kept here, not written.
    this.held.remember(env)
    const saved = await this.rpc.saveEnvironment(this.projectId, {
      ...env,
      vars: env.vars.map(({ value, ...v }) => (v.secret ? v : { ...v, value: value ?? '' })),
    })
    if (env.name === this.state.environment) this.state.env = saved
    if (!this.state.environments.includes(env.name)) this.state.environments.push(env.name)
    return saved
  }

  async removeEnvironment(name: string) {
    await this.rpc.removeEnvironment(this.projectId, name)
    this.held.forget(name)
    this.state.environments = this.state.environments.filter((e) => e !== name)
    const chosen = this.chosenEnvironment()
    if (this.state.environment === name) {
      this.state.environment = undefined
      this.state.env = undefined
    }
    if (chosen === name) await this.readEnvironment(this.state.environments[0])
  }

  /** The secret values of the environment in use, held in memory. */
  secrets(): Record<string, string> {
    return this.state.environment ? this.held.values(this.state.environment) : {}
  }
  /** Holds a secret for the environment in use; with an origin, it goes only there. */
  setSecret(key: string, value: string, origin?: string) {
    if (this.state.environment) this.held.set(this.state.environment, key, value, origin)
  }

  private idOf(doc: RequestDoc) {
    return Object.keys(this.state.entries).find((id) => this.entry(id).doc === doc)
  }

  /** The values a request is filled with besides held secrets: its own file's before the
   * environment's, wherever the address and what is in it are worked out. */
  private plainVars(id?: string, use = this.inUse(), shown = false): Record<string, string> {
    const env = varsOf(use.env, {})
    return { ...env, ...(id ? this.files?.values(id, env, shown) : undefined) }
  }

  /** The values the environment in use puts into this request: a secret only for its origin,
   * see `HeldSecrets`. Without a request, none of the secrets. */
  vars(
    doc?: RequestDoc,
    person = false,
    id = doc ? this.idOf(doc) : undefined,
    use = this.inUse()
  ): Record<string, string> {
    const plain = this.plainVars(id, use)
    if (!doc || !use.name) return plain
    const to = originOf(addressOf(doc, plain))
    return {
      ...varsOf(use.env, this.held.forTarget(use.name, to, person)),
      ...plain,
    }
  }

  // ── A request ──

  async open(id: string) {
    const entry = this.entry(id)
    try {
      if (id.startsWith('file:')) {
        await this.refreshFiles()
        const file = this.files?.get(id)
        if (!file) throw new Error('The request file is gone')
        // An edit the file does not have yet stays, with why it is not saved.
        if (!this.saves.has(id) && !this.files?.isEditing(id)) {
          entry.doc = file.doc
          entry.error = undefined
        }
        const answer = this.ports.prefs.get(`answer:${id}`)
        if ((!entry.outcome || entry.outcome.kind === 'unknown') && answer)
          await this.showSend(id, answer).catch((e) =>
            console.debug('[requests] Retained file answer unavailable', e)
          )
        return
      }
      const seen = this.touched.get(id)
      const read = await this.rpc.read(this.projectId, id)
      // An edit waiting to be written, or written while this was read, is newer than the answer.
      if (
        !entry.unsaved &&
        !this.saves.has(id) &&
        !this.writing.has(id) &&
        this.touched.get(id) === seen
      ) {
        entry.doc = read.request
        entry.revision = read.revision
        entry.error = undefined
      }
      await this.readHistory(id)
    } catch (e) {
      if (!entry.unsaved) entry.error = reasonOf(e)
      throw e
    }
  }

  private async readHistory(id: string, restore = true) {
    const entry = this.entry(id)
    const selection = this.answerReads.get(id)
    const sends = await this.rpc.history(this.projectId, id)
    if (this.answerReads.get(id) !== selection) return
    // The list can lag a status reply. Keep rows already learned from a send;
    // otherwise a reread after late-answer recovery can erase its history again.
    const listed = new Set(sends.map((s) => s.id))
    entry.history = [
      ...entry.history.filter((s) => !listed.has(s.id)),
      ...sends.map((s) => this.sendView(id, s)),
    ]
    // A request opened later shows its last answer, as it was left.
    if (
      restore &&
      (!entry.outcome || entry.outcome.kind === 'unknown') &&
      (entry.shown || entry.latestSend || sends[0])
    )
      await this.showSend(id, entry.shown ?? entry.latestSend ?? sends[0].id).catch(() => {})
  }

  private sendView(id: string, s: SendSummary): HttpSend {
    if (s.run) this.entry(id).runs.set(s.id, { runId: s.run.run_id, step: s.run.step })
    return {
      id: s.id,
      at: sentAtWords(s.at),
      environment: s.environment ?? '',
      ...(s.status !== undefined ? { status: s.status } : {}),
      ...(s.failed || s.unknown ? { failed: true } : {}),
      ...(s.ms !== undefined ? { ms: s.ms } : {}),
      ...(s.bytes !== undefined ? { bytes: s.bytes } : {}),
      ...(s.run ? { intoRun: true } : {}),
    }
  }

  private touch(id: string) {
    this.touched.set(id, (this.touched.get(id) ?? 0) + 1)
  }

  /** Edits are written once typing settles; the tab shows them at once. */
  change(id: string, doc: RequestDoc) {
    const entry = this.entry(id)
    if (JSON.stringify(entry.doc) !== JSON.stringify(doc) && !this.awaited(id)) {
      this.answerReads.set(id, Symbol())
      entry.outcome = undefined
      entry.shown = undefined
      entry.compare = undefined
    }
    this.files?.beginEdit(id)
    this.touch(id)
    if (!entry.unsaved) entry.error = undefined
    entry.doc = doc
    this.showRow(id, doc)
    const pending = this.saves.get(id)
    if (pending) window.clearTimeout(pending.timer)
    const save = { timer: 0 } as { timer: number; work?: Promise<void> }
    save.timer = window.setTimeout(() => {
      save.work = this.saveDoc(id, doc)
        .catch((e) => {
          console.debug('[requests] Request not written', e)
          this.entry(id).error = `Not saved: ${reasonOf(e)}`
        })
        .finally(() => {
          if (this.saves.get(id) === save) this.saves.delete(id)
        })
    }, SAVE_AFTER_MS)
    this.saves.set(id, save)
  }

  private showRow(id: string, doc: RequestDoc) {
    for (const collection of this.state.collections) {
      const row = collection.requests.find((r) => r.id === id)
      if (row) Object.assign(row, { name: doc.name, method: doc.method, url: doc.url })
    }
  }

  /** Writes an edit still waiting, now; one the node did not take is tried once more. */
  async flush(id: string) {
    const pending = this.saves.get(id)
    if (!pending) {
      const entry = this.state.entries[id]
      if (id.startsWith('file:')) await this.flushFile(id)
      else if (entry?.unsaved && entry.doc) await this.saveDoc(id, entry.doc)
      return
    }
    if (pending.work === undefined) {
      window.clearTimeout(pending.timer)
      this.saves.delete(id)
      const doc = this.entry(id).doc
      if (doc) await this.saveDoc(id, doc)
      return
    }
    await pending.work
    const { error, unsaved } = this.entry(id)
    if ((id.startsWith('file:') || unsaved) && error) throw new Error(error)
  }

  /** Tries once more an edit its file did not take, unless it is in conflict and waits there to be
   * settled; one settled since is dropped for what the file says. */
  private async flushFile(id: string): Promise<void> {
    const entry = this.state.entries[id]
    if (!entry?.error) return
    if (this.files?.isEditing(id)) {
      await this.refreshFiles().catch((e) => console.debug('[requests] Files unavailable', e))
      // Typed on meanwhile: that is what is to be written now.
      if (this.saves.has(id)) return this.flush(id)
      if (entry.doc && this.files.isEditing(id) && !this.files.isRetained(id))
        return this.saveDoc(id, entry.doc)
    }
    if (entry.error) throw new Error(entry.error)
  }

  /** Lets the edits typed before a choice was pressed settle: one still waiting is not written. */
  private async settleEdits(id: string) {
    const pending = this.saves.get(id)
    if (pending?.work) await pending.work
    else if (pending) {
      window.clearTimeout(pending.timer)
      this.saves.delete(id)
    }
    await this.writing.get(id)?.catch(() => {})
  }

  /** The person drops an edit that was not saved for what the node has now. */
  async takeTheirs(id: string) {
    await this.settleEdits(id)
    const seen = this.touched.get(id)
    const read = await this.rpc.read(this.projectId, id)
    // Typed on meanwhile: that was not what they chose to drop.
    if (this.touched.get(id) !== seen) return
    Object.assign(this.entry(id), {
      doc: read.request,
      revision: read.revision,
      error: undefined,
      unsaved: undefined,
    })
    this.unanswered.delete(id)
    this.showRow(id, read.request)
  }

  /** The person puts an edit that was not saved in place of what the node has now, whatever that
   * is: also nothing, when the request was deleted there. */
  async keepMine(id: string) {
    await this.settleEdits(id)
    const now = await this.rpc.read(this.projectId, id).catch((error: unknown): undefined => {
      if (!isMissing(error)) throw error
      return undefined
    })
    const entry = this.entry(id)
    entry.revision = now?.revision
    if (entry.doc) await this.saveDoc(id, entry.doc)
  }

  private async saveDoc(id: string, doc: RequestDoc) {
    try {
      if (id.startsWith('file:') && this.files) await this.files.save(id, doc)
      else await this.write(id, doc)
      Object.assign(this.entry(id), { error: undefined, unsaved: undefined })
    } catch (error) {
      const why = isConflict(error) ? new Error(agentText('requests.changedElsewhere')) : error
      this.entry(id).error = `Not saved: ${reasonOf(why)}`
      if (!id.startsWith('file:')) this.entry(id).unsaved = true
      throw why
    }
  }

  /** A whole request in place of the one there, as an agent saves it: never of an edit the person
   * has not saved, which goes first or stops it. */
  async replace(id: string, doc: RequestDoc) {
    if (this.entry(id).unsaved) await this.flush(id)
    try {
      await this.write(id, doc)
    } catch (error) {
      if (!isConflict(error)) throw error
      // Read again, it shows what the other device wrote.
      await this.open(id).catch((e) => console.debug('[requests] Changed request not read', e))
      throw new Error(reasonOf(error))
    }
    // Typed on while it was written: that is saved next, and stays in the tab.
    if (!this.saves.has(id)) this.entry(id).doc = doc
  }

  private async write(id: string, doc: RequestDoc) {
    // Saves based on a revision go one after another: each is based on what the one before wrote.
    const before = this.entry(id).revision === undefined ? undefined : this.writing.get(id)
    const work = before
      ? before.catch(() => {}).then(() => this.writeOver(id, doc))
      : this.writeOver(id, doc)
    this.writing.set(id, work)
    try {
      await work
    } finally {
      this.touch(id)
      if (this.writing.get(id) === work) this.writing.delete(id)
    }
  }

  private async writeOver(id: string, doc: RequestDoc) {
    const entry = this.entry(id)
    const save = async () => {
      try {
        entry.revision = (
          await this.rpc.save(this.projectId, id, doc, { revision: entry.revision })
        ).revision
        this.unanswered.delete(id)
      } catch (error) {
        if (isUnanswered(error))
          this.unanswered.set(id, (this.unanswered.get(id) ?? new Set()).add(canonicalJson(doc)))
        throw error
      }
    }
    try {
      await save()
    } catch (error) {
      const ours = isConflict(error) ? this.unanswered.get(id) : undefined
      if (!ours) throw error
      // An earlier save from here got no answer: what the node has may be its doing.
      const now = await this.rpc.read(this.projectId, id)
      if (!ours.has(canonicalJson(now.request))) throw error
      entry.revision = now.revision
      await save()
    }
  }

  async refreshFiles() {
    if (!this.files) return
    const previousEnvironments = new Set(this.files.environments.map((e) => e.id))
    await this.files.refresh()
    for (const id of this.files.takeResolvedEdits()) {
      const pending = this.saves.get(id)
      if (pending && pending.work === undefined) {
        window.clearTimeout(pending.timer)
        this.saves.delete(id)
      }
    }
    this.state.environments = [
      ...this.state.environments.filter((name) => !previousEnvironments.has(name)),
      ...this.files.environments.map((e) => e.id),
    ]
    if (this.state.environment && previousEnvironments.has(this.state.environment))
      this.state.env = this.files.environments.find((e) => e.id === this.state.environment)?.doc
    for (const file of Object.values(this.files.state.entries)) {
      const entry = this.state.entries[file.id]
      if (entry && !this.saves.has(file.id) && !this.files.isEditing(file.id) && !file.gone) {
        entry.doc = file.doc
        entry.error = undefined
      }
    }
  }

  followFiles(): () => void {
    this.fileFollowers++
    if (this.fileFollowers === 1 && this.files) {
      const epoch = ++this.fileWatchEpoch
      void this.files.port
        .watch(() => {
          void this.refreshFiles().catch((e) => console.debug('[requests] Files unavailable', e))
        })
        .then((stop) => {
          if (this.fileFollowers && epoch === this.fileWatchEpoch) this.stopFiles = stop
          else stop()
        })
        .catch((e) => console.debug('[requests] File watch unavailable', e))
    }
    let stopped = false
    return () => {
      if (stopped) return
      stopped = true
      this.fileFollowers = Math.max(0, this.fileFollowers - 1)
      if (this.fileFollowers === 0) {
        this.fileWatchEpoch++
        this.stopFiles?.()
        this.stopFiles = undefined
      }
    }
  }

  destroy() {
    this.stopListPolling?.()
    this.stopListPolling = undefined
    this.listFollowers.clear()
    this.fileFollowers = 0
    this.fileWatchEpoch++
    this.stopFiles?.()
    this.stopFiles = undefined
    // An edit still waiting for typing to settle is written now: nothing comes after this.
    const inFiles = new Map<string, RequestDoc>()
    for (const [id, save] of [...this.saves]) {
      if (save.work !== undefined) continue
      window.clearTimeout(save.timer)
      this.saves.delete(id)
      const doc = this.entry(id).doc
      if (doc && id.startsWith('file:') && this.files?.port.writeLast) inFiles.set(id, doc)
      else if (doc && this.writing.has(id))
        // Waiting for the save before it, it would not leave at all: it goes as it is.
        void this.rpc
          .save(this.projectId, id, doc)
          .catch((e) => console.debug('[requests] Last edit not written', e))
      else if (doc)
        void this.saveDoc(id, doc).catch((e) =>
          console.debug('[requests] Last edit not written', e)
        )
    }
    // So is one its file did not take before.
    for (const [id, entry] of Object.entries(this.state.entries))
      if (entry.doc && entry.error && this.files?.port.writeLast && this.files.isEditing(id))
        inFiles.set(id, entry.doc)
    for (const work of this.files?.saveLast(inFiles) ?? [])
      void work.catch((e) => console.debug('[requests] Last edit not written', e))
  }

  async sendAll(path: string, options: SendOptions) {
    const collection = this.files?.collections.find((c) => c.file.path === path)
    for (const request of collection?.requests ?? []) {
      if (options.signal?.aborted) break
      const outcome = await this.send(request.id, options)
      if (
        outcome.kind !== 'answered' ||
        outcome.response.status >= 400 ||
        outcome.response.checks?.some((c) => c.passed === false)
      )
        break
    }
  }

  private async refreshList() {
    const list = await this.rpc.list(this.projectId)
    this.state.collections = this.collectionsWithEdits(list.collections)
    this.state.environments = [
      ...list.environments,
      ...(this.files?.environments.map((e) => e.id) ?? []),
    ]
  }

  /** Files can arrive from outside this client; follow only while the Requests view is open. */
  followList(online: () => boolean): () => void {
    const stopFiles = this.followFiles()
    const follower = () => online()
    this.listFollowers.add(follower)
    this.stopListPolling ??= this.pollList()
    let closed = false
    return () => {
      if (closed) return
      closed = true
      stopFiles()
      this.listFollowers.delete(follower)
      if (!this.listFollowers.size) {
        this.stopListPolling?.()
        this.stopListPolling = undefined
      }
    }
  }

  private pollList(): () => void {
    let stopped = false
    let timer: number | undefined
    const schedule = (): void => {
      if (!stopped) timer = window.setTimeout((): void => void refresh(), 5000)
    }
    const refresh = async (): Promise<void> => {
      try {
        if ([...this.listFollowers].some((online) => online()) && !this.state.loading) {
          await this.refreshList()
          for (const [id, entry] of Object.entries(this.state.entries)) {
            const sendId = entry.shown ?? entry.latestSend
            if (entry.outcome?.kind !== 'unknown' || !sendId) continue
            await this.showSend(id, sendId)
            if (!id.startsWith('file:')) await this.readHistory(id, false)
          }
        }
      } catch (error) {
        console.debug('[requests] External changes unavailable', error)
      } finally {
        schedule()
      }
    }
    schedule()
    return () => {
      stopped = true
      window.clearTimeout(timer)
    }
  }

  private collectionsWithEdits(collections: RequestList['collections']) {
    return collections.map((collection) => ({
      ...collection,
      requests: collection.requests.map((row) => {
        const doc = this.saves.has(row.id) ? this.state.entries[row.id]?.doc : undefined
        return doc ? { ...row, name: doc.name, method: doc.method, url: doc.url } : row
      }),
    }))
  }

  async createCollection(name: string) {
    await this.rpc.createCollection(this.projectId, name)
    await this.refreshList()
  }

  async create(collection: string, name: string, doc?: Partial<RequestDoc>, refresh = true) {
    const id = requestIdFor(collection, name)
    await this.rpc.save(
      this.projectId,
      id,
      {
        name,
        method: 'GET',
        url: '{{base}}/',
        params: [],
        headers: [],
        scripts: {},
        checks: [],
        ...doc,
      },
      { create: true }
    )
    if (refresh) await this.refreshList()
    return id
  }

  async duplicate(id: string) {
    // An edit the node did not take can still be copied: the copy is one way to keep it.
    if (!this.entry(id).unsaved) await this.flush(id)
    if (id.startsWith('file:') && !this.entry(id).doc) await this.open(id)
    const original = this.entry(id).doc ?? (await this.rpc.get(this.projectId, id))
    const doc = id.startsWith('file:')
      ? scrubSecrets({
          collection: '',
          requests: [
            {
              doc: {
                ...original,
                headers: original.headers.filter((h) => !credential(h.key, h.value)),
              },
            },
          ],
          vars: [],
          leftOut: [],
        }).requests[0].doc
      : original
    const taken = new Set(this.state.collections.flatMap((c) => c.requests.map((r) => r.id)))
    const destination = id.startsWith('file:') ? '' : collectionOf(id)
    const name = freeName(destination, `${doc.name} copy`, taken)
    return this.create(destination, name, { ...doc, name })
  }

  async rename(id: string, name: string) {
    await this.flush(id)
    const known = this.entry(id)
    const base = known.doc
      ? { request: known.doc, revision: known.revision }
      : await this.rpc.read(this.projectId, id)
    const doc = { ...base.request, name }
    const to = requestIdFor(collectionOf(id), name)
    const { revision } = await this.rpc
      .save(this.projectId, to, doc, {
        ...(to === id ? {} : { from: id }),
        revision: base.revision,
      })
      .catch((error: unknown) => {
        throw isConflict(error) ? new Error(reasonOf(error)) : error
      })
    if (to !== id) {
      this.state.entries[to] = { ...this.entry(id), doc, revision }
      delete this.state.entries[id]
    } else Object.assign(this.entry(id), { doc, revision })
    await this.refreshList()
    return to
  }

  async remove(id: string) {
    const pending = this.saves.get(id)
    if (pending) window.clearTimeout(pending.timer)
    this.saves.delete(id)
    await this.rpc.remove(this.projectId, id)
    delete this.state.entries[id]
    await this.refreshList()
  }

  /** The request as it would go now, keys and secrets by name: for the curl line and the
   * agent's card, so neither puts a value anywhere. */
  async prepared(id: string): Promise<Outgoing> {
    if (!this.entry(id).doc && id.startsWith('file:')) await this.open(id)
    const doc = this.entry(id).doc ?? (await this.rpc.get(this.projectId, id))
    const vars = this.plainVars(id, this.inUse(), true)
    const byName = Object.entries(vars).filter(([key]) => !SECRET_NAME.test(key))
    return outgoing(doc, Object.fromEntries(byName), this.files?.get(id)?.query)
  }

  /** Why it cannot go as it is, in words; nothing when it can. */
  blocked(
    doc: RequestDoc,
    person = true,
    id = this.idOf(doc),
    use = this.inUse()
  ): string | undefined {
    const vars = this.vars(doc, person, id, use)
    const why = use.name ? this.held.why(use.name, missingVars(doc, vars)) : undefined
    if (why) return why
    return whyBlocked(doc, vars, use.name, (name) => this.ports.keys.has(name))
  }

  /** Binds the secrets a person's send takes with no origin yet to where it goes. */
  private bindSecrets(environment: string, taken: string[], to: string | undefined) {
    if (to && environment) this.held.bind(environment, taken, to)
  }

  // ── Sending ──

  /** Whether the send the tab shows is still out; one started before it does not count. */
  private awaited(id: string) {
    const last = shownOf(this.going.get(id))
    return !!last && !last.done
  }

  /** Puts a send in the history under the ones started after it, once. */
  private keepSend(id: string, going: Going, row: HttpSend) {
    const entry = this.entry(id)
    const sends = this.going.get(id) ?? []
    const later = sends.slice(sends.indexOf(going) + 1).map((g) => g.sendId)
    const rows = entry.history.filter((send) => send.id !== row.id)
    rows.splice(rows.findLastIndex((send) => later.includes(send.id)) + 1, 0, row)
    entry.history = rows
  }

  /** Reads what a send needs, and says why when it cannot go as it is. */
  private async readyToSend(id: string, options: SendOptions) {
    // An environment just picked is the one meant: its values first, and no send if they fail.
    if (options.environment === undefined) await this.environmentToSend()
    await this.flush(id)
    const entry = this.entry(id)
    if (!entry.doc && id.startsWith('file:')) await this.open(id)
    if (!entry.doc) {
      const read = await this.rpc.read(this.projectId, id)
      if (!entry.doc) Object.assign(entry, { doc: read.request, revision: read.revision })
    }
    const doc = entry.doc!
    // The environment it goes in, whatever is picked while it is on its way.
    const use = await this.environmentToSend(options.environment)
    const file = this.files?.get(id)
    if (file?.gone) throw new Error('The request file is gone')
    const missingCapture = this.files?.captures(id).find((c) => c.value === undefined)
    if (missingCapture) throw new Error(`Send ${missingCapture.from.name} first`)
    const why = this.blocked(doc, options.interactive, id, use)
    if (why) throw new Error(why)
    return { entry, doc, use, file }
  }

  async send(id: string, options: SendOptions): Promise<HttpOutcome> {
    // Its place among the others is taken now: the reads before it goes out may take longer than
    // those of a send started later.
    const going: Going = {}
    this.going.set(id, [...(this.going.get(id) ?? []), going])
    const others = () => (this.going.get(id) ?? []).filter((g) => g !== going)
    let ready: Awaited<ReturnType<RequestsModel['readyToSend']>>
    try {
      ready = await this.readyToSend(id, options)
    } catch (e) {
      settle(this.going, id, others())
      throw e
    }
    const { entry, doc, use, file } = ready
    const environment = use.name ?? ''
    const env = use.env
    going.doc = doc
    const latest = () => shownOf(this.going.get(id)) === going
    this.state.sending = [...this.state.sending, id]
    if (latest()) showGoing(id, entry, going, this.answerReads)
    let answered: HttpOutcome
    let unkept: unknown
    try {
      const vars = this.vars(doc, options.interactive, id, use)
      let out = outgoing(doc, vars, file?.query)
      // The secrets held in memory that it takes: whatever else had no value stopped it above.
      const taken = missingVars(doc, this.plainVars(id, use))
      if (options.interactive) this.bindSecrets(environment, taken, originOf(out.url))
      if (doc.scripts.before) {
        const r = await this.ports.scripts.run(
          doc.scripts.before,
          { environment, vars, request: out },
          options.interactive,
          options.signal
        )
        if (r?.vars) await this.keepVars(environment, r.vars, originOf(out.url))
        if (r?.request) {
          const to = originOf(out.url)
          out = { ...out, ...r.request, headers: r.request.headers ?? out.headers }
          // What the person allowed is the request as written: an agent's send does not follow a
          // script to another address, where the secrets put in were not meant to go.
          if (!options.interactive && originOf(out.url) !== to)
            throw new Error(
              `The script ${doc.scripts.before} sends this request to another address; send it yourself`
            )
          // A person's may, but without the secrets meant for where it was going.
          const strayed = taken.filter((name) => carries(out, vars[name]!))
          if (originOf(out.url) !== to && strayed.length)
            throw new Error(this.held.why(environment, strayed))
        }
      }
      const keyed = await this.ports.keys.prepare(
        sentAsForm(doc, out.headers) ? { ...out, form: true } : out,
        options.interactive,
        options.signal
      )
      const recording =
        (options.intoRecording ?? this.state.intoRecording)
          ? await this.ports.recording(originOf(keyed.out.url))
          : undefined
      if (!options.interactive && options.intoRecording === true && !recording)
        throw new Error(
          'No active recording handles this request destination. Attach to the program that receives it and start recording before sending.'
        )
      const into = recording
      if (file && latest()) this.files?.forget(id)
      const started = await this.rpc.send(this.projectId, {
        ...(!file ? { requestId: id } : {}),
        ...(environment ? { environment } : {}),
        method: keyed.out.method,
        timeoutMs: options.timeoutMs ?? this.timeout(id),
        url: keyed.out.url,
        headers: Object.entries(keyed.out.headers).map(([key, value]) => ({ key, value })),
        ...(keyed.out.body !== undefined ? { body: keyed.out.body } : {}),
        secrets: [
          ...new Set([
            ...keyed.secrets,
            ...Object.values(environment ? this.held.values(environment) : {}).filter(Boolean),
            ...(this.files?.wasEnvironment(environment)
              ? (env?.vars ?? [])
                  .filter((v) => SECRET_NAME.test(v.key) && v.value)
                  .flatMap((v) => literalSecretParts(v.value!))
              : []),
            ...(file
              ? [
                  ...(this.files?.secretValues(id) ?? []),
                  ...doc.headers
                    .filter((h) => credential(h.key, h.value))
                    .map((h) => h.value.replace(/^(Bearer|Basic|Token)\s+/i, '')),
                ]
              : []),
          ]),
        ],
        ...(into
          ? {
              ...(recording.routeByDestination
                ? { routeByDestination: true }
                : { debugSessionId: recording.sessionId }),
              ...(recording.stepHeader || env?.step_header ? { stepHeader: true } : {}),
            }
          : {}),
      })
      going.sendId = started.send_id
      if (latest()) {
        entry.latestSend = started.send_id
        if (file) this.ports.prefs.set(`answer:${id}`, started.send_id)
      }
      const status = await followSend(
        this.rpc,
        this.projectId,
        started.send_id,
        this.wait,
        options.signal
      )
      // A long answer travels as its start; its script, checks and tab read it whole.
      if (status.outcome.state === 'answered' && status.outcome.response.more) {
        const response = status.outcome.response
        try {
          response.body = await wholeBody(this.rpc, this.projectId, started.send_id)
        } catch (e) {
          console.debug('[requests] Rest of the answer not read', e)
          response.cut = true
        }
      }
      let outcome = outcomeOf(status.outcome, status.code_steps)
      if (status.outcome.state === 'answered') {
        const response = status.outcome.response
        going.response = response
        if (file && latest()) this.files?.capture(id, response)
        if (doc.scripts.after) {
          const r = await this.ports.scripts
            .run(
              doc.scripts.after,
              {
                environment,
                vars,
                request: out,
                response: {
                  status: response.status,
                  ms: response.ms,
                  headers: Object.fromEntries(response.headers.map((h) => [h.key, h.value])),
                  body: response.body,
                },
              },
              options.interactive,
              options.signal
            )
            .catch((e): undefined => {
              console.debug('[requests] Script after the answer failed', e)
              return undefined
            })
          // The request has gone and is answered: that is shown whatever comes of its values.
          if (r?.vars)
            await this.keepVars(environment, r.vars, originOf(keyed.out.url)).catch((e) => {
              unkept = e
            })
        }
        if (outcome.kind === 'answered' && doc.checks.length)
          outcome = {
            ...outcome,
            response: { ...outcome.response, checks: evaluateChecks(doc.checks, response) },
          }
      }
      if (status.send.run)
        entry.runs.set(status.send.id, {
          runId: status.send.run.run_id,
          step: status.send.run.step,
        })
      // The status reply already carries this send's history record. Publish them together;
      // a background history reread may still be in flight when the tab changes or reopens.
      this.keepSend(id, going, this.sendView(id, status.send))
      going.outcome = outcome
      if (latest()) showGoing(id, entry, going, this.answerReads)
      if (!file)
        await Promise.all([this.readHistory(id, false), this.refreshList()]).catch((e) =>
          console.debug('[requests] History not read again', e)
        )
      answered = outcome
    } catch (e) {
      const shown = latest()
      const rest = others()
      this.going.set(id, rest)
      if (shown) {
        entry.outcome = undefined
        // The one started before it is the last now. No methods of the model here: an agent's
        // are closed to it once its send is stopped.
        const before = shownOf(rest)
        if (before) showGoing(id, entry, before, this.answerReads)
        if (before && file) {
          if (before.sendId) this.ports.prefs.set(`answer:${id}`, before.sendId)
          if (before.response) this.files?.capture(id, before.response)
        }
      }
      throw e
    } finally {
      going.done = true
      settle(this.going, id)
      // The same request may be on its way twice: only this send is done.
      const done = this.state.sending.indexOf(id)
      this.state.sending = this.state.sending.filter((_, i) => i !== done)
    }
    if (unkept) throw new Error(agentText('requests.valuesNotKept', { reason: reasonOf(unkept) }))
    return answered
  }

  /** Values a script gave, kept in the environment its request went in, not the one picked since.
   * Only values explicitly declared secret stay in memory. */
  private async keepVars(
    environment: string,
    values: Record<string, string>,
    origin: string | undefined
  ) {
    if (!environment) return
    await this.environmentInTurn(async () => {
      const known =
        environment === this.state.environment
          ? this.state.env
          : this.files?.wasEnvironment(environment)
            ? this.files.environments.find((e) => e.id === environment)?.doc
            : await this.rpc.environment(this.projectId, environment)
      try {
        await this.addVars(known, values, origin)
      } catch (error) {
        if (!isConflict(error)) throw error
        // Changed on another device: the script's own values go beside what is there now.
        const now = await this.rpc.environment(this.projectId, environment)
        await this.addVars(now, values, origin).catch((again: unknown) => {
          throw isConflict(again) ? new Error(reasonOf(again)) : again
        })
      }
    })
  }

  private async addVars(
    env: EnvironmentDoc | undefined,
    values: Record<string, string>,
    origin: string | undefined
  ) {
    if (!env) return
    let changed = false
    const vars = env.vars.map((v) => ({ ...v }))
    for (const [key, value] of Object.entries(values)) {
      if (typeof value !== 'string') continue
      const known = vars.find((v) => v.key === key)
      // Declared secrets go back only where the answer came from.
      if (!known) {
        vars.push({ key, value })
        changed = true
      } else if (known.secret) this.held.set(env.name, key, value, origin)
      else if (known.value !== value) {
        known.value = value
        changed = true
      }
    }
    if (changed) await this.writeEnvironment({ ...env, vars })
  }

  // ── History ──

  /** Shows the answer of an earlier send and gives it back: another may be shown by then. */
  async showSend(id: string, sendId: string): Promise<HttpOutcome> {
    const entry = this.entry(id)
    const selection = Symbol()
    this.answerReads.set(id, selection)
    const { send: summary, outcome } = await answerOf(
      this.rpc,
      this.projectId,
      sendId,
      entry.doc?.checks ?? []
    )
    if (this.answerReads.get(id) !== selection) return outcome
    // A timed-out send may not have reached the history listing yet. Its status
    // carries the missing row; publish that row with the recovered answer.
    const row = this.sendView(id, summary)
    const index = entry.history.findIndex((send) => send.id === sendId)
    if (index < 0) entry.history.unshift(row)
    else entry.history[index] = row
    if (outcome.kind === 'answered') {
      const response = outcome.response
      entry.history = entry.history.map((send) =>
        send.id === sendId
          ? {
              ...send,
              status: response.status,
              ms: response.ms,
              bytes: response.bytes,
              failed: false,
            }
          : send
      )
    }
    entry.outcome = outcome
    entry.shown = sendId
    if (id.startsWith('file:')) this.ports.prefs.set(`answer:${id}`, sendId)
    if (entry.compare?.id === sendId) entry.compare = undefined
    return outcome
  }

  /** Compares the answer shown with an earlier one; none stops comparing. */
  async compare(id: string, sendId: string | undefined) {
    const entry = this.entry(id)
    const send = sendId ? entry.history.find((h) => h.id === sendId) : undefined
    const asked = Symbol()
    this.comparisons.set(id, asked)
    const compare = send
      ? { ...send, body: await wholeBody(this.rpc, this.projectId, send.id) }
      : undefined
    if (this.comparisons.get(id) === asked) entry.compare = compare
  }
}
