import { t } from '@/i18n'
import { Notice } from 'obsidian'
import { t } from '@/i18n'
import { beforeHidden } from '@/helpers/beforeHidden'
import type { SectionSettings } from '@/sync/abeleSectionEngine'
import { SettingsEdits, settingsSnapshot } from './settingsEdits'
import { ManagedSettingsValue } from './managedSettingsValue'
import { pruneToolDescriptions } from '@/ai/tools/toolDescriptionOverrides'
import type { AiChatHistoryEntry } from '@/ai/types'
import type AbelePlugin from '@/main'
import { isStoreFile } from '@/secrets/storeFile'
import type { ChatIndexKeeper } from './chatIndexKeeper'
import { withUnsaid } from './settingsCarry'
import type { AbeleSettings } from './settingsShape'
import {
  canonicalJson,
  isSettingsObject,
  localChanges,
  pause,
  reapply,
  SAVE_RETRY_MS,
  settingsStampOf,
  UNREADABLE_RETRY_MS,
} from './settingsFile'

/** What `SettingsKeeper` needs of the settings it reads and writes: `AbeleConfig`. */
export interface SettingsHost {
  sections?(): SectionSettings | undefined
  flushSections?(plugin: AbelePlugin | null): Promise<void>
  edits(): SettingsEdits
  fresh(fresh: boolean): void
  plugin(): AbelePlugin | null
  /** Puts settings read off disk in force; answers whether a migration rewrote anything. */
  apply(
    settings: AbeleSettings | undefined,
    toolDefaults: Record<string, string>,
    index: AiChatHistoryEntry[]
  ): boolean
  /** The settings in memory as the file holds them. */
  export(): AbeleSettings
  secretStore(): unknown
  chatHistory(): AiChatHistoryEntry[]
  readonly index: ChatIndexKeeper
  /** The settings in memory were replaced by a reload: redraw, and tell the listeners. */
  reloaded(): void
  /**
   * A save took in a file that arrived before anything announced it (`catchUp`): the rest of a
   * reload — the secret store, the AI features — is still to be done.
   */
  arrivedUnannounced(): void
  /** Asks for the whole save again, after one that did not reach the disk. */
  saveAgain(): Promise<void>
}

/** What became of one write: `later` is one that could not be made now and nobody else makes. */
type Written = 'saved' | 'refused' | 'later'

/**
 * The plugin's `data.json` as `AbeleConfig` reads and writes it: every load, reload and write,
 * one at a time, and what makes a synced settings file settle — a write only when the settings
 * changed in meaning, a file that arrived taken in before anything is written over it, and a
 * file that will not read never written over.
 */
export class SettingsKeeper {
  /**
   * Set when `data.json` exists but could not be read. Nothing is written until it reads
   * again: at startup what is in memory then is defaults, and saving them would replace every
   * setting the file still holds with nothing; on a reload what is in memory is the last good
   * copy, and writing it would bury whatever the broken file was on its way to saying.
   */
  private unreadable = false
  /** Said once per failed load: saves come from chats as well, and each would repeat it. */
  private unreadableTold = false
  /**
   * Whether what is in memory is defaults rather than anybody's settings: the startup load
   * found a file it could not read. The readable file that ends it is then taken as it is. After
   * a reload that could not read, memory is the last good copy instead, and a readable file is
   * taken the way any arriving one is (`ontoArrived`) — this device's key store kept, and what
   * was changed here meanwhile put back on top.
   */
  private defaultsInMemory = false
  /**
   * A pull removed the file and nothing has written it since. The next save writes it again;
   * so does the plugin unloading first (`leaving`), since the launch after would find no file,
   * start from defaults, and hand those to every device.
   */
  private gone = false

  /**
   * The `sync` block exactly as the startup load read it off disk, before the migration dropped
   * what is no longer a setting — or null when there was no file to read it from: none at all,
   * or one that would not parse. Kept for one reader: the one-time move of this device's
   * connection out of `data.json` (`SyncService.openConnection`), which takes it.
   *
   * Null and a file that named nothing are different things. A file that is missing for now — an
   * iCloud vault on a phone not yet downloaded — or half-written may still hold the connection,
   * and the move must wait for a launch that reads it rather than record that there was nothing.
   */
  private loadedSync: { sync: unknown } | null = null
  /** Settings writes wait until openConnection confirms durable local storage. */
  private pendingLegacySync: unknown = null
  private waitingForInitialFile = false
  private deferredRewrite = false

  /**
   * The settings file as this copy last read or wrote it, as canonical JSON (`settingsFile.ts`),
   * or null while it knows of no readable file.
   *
   * `data.json` syncs, and the later save wins, so two devices that each wrote the file back on
   * reading the other's would pass it between them for ever. This is what stops them: a save
   * that says what the file already says writes nothing, and a reload of the file this copy
   * already holds is no reload — which also makes the second of the two reloads one pulled file
   * gets (the sync's and Obsidian's own, see `reloadSettings`) do nothing.
   */
  private onDisk: string | null = null

  /**
   * The settings in memory as they were right after they were last read or written — their
   * export then. What differs from it now is what this copy changed since, and that is what a
   * save or a reload puts back on top of a file that arrived in between (`localChanges`).
   */
  private base: AbeleSettings | null = null
  /** Last applied/captured screen state, independent of a write still waiting on IO. */
  private saveCapture: AbeleSettings | null = null

  /**
   * The settings file's size and mtime when it was last read or written, or null for none (or
   * no disk to ask). A save that finds another reads the file again first: see `catchUp`.
   */
  private stamp: string | null = null

  /**
   * A save took in a file that arrived before its reload came, so the reload will find the file
   * read already. It must still answer that it reloaded, once: the secret store and the AI
   * features have not seen the new settings yet.
   */
  private unannounced = false

  /**
   * Every settings IO step is serialized, including a reload's stamp/read/apply. A save
   * cannot complete between reading a file and applying it. UI requests still capture
   * pending edits synchronously, so a queued save survives the preceding reload.
   */
  private fileQueue: Promise<unknown> = Promise.resolve()
  /** Reloads asked for and not over: one of them may be about to find the file gone. */
  private reloading = 0
  /**
   * The section policy and the plugin of the step running now, as they were when it was asked
   * for. The host lets go of both as the plugin unloads, and what was asked for before that is
   * still written, with the policy it was asked under.
   */
  private asked: { sections: SectionSettings | undefined; plugin: AbelePlugin | null } = {
    sections: undefined,
    plugin: null,
  }
  /** How many writes in a row did not reach the disk; what is in memory is newer than the file. */
  private failures = 0
  /** Stays on the screen until a write succeeds, so it is said once and taken back when over. */
  private notice: Notice | null = null
  private cancelRetry: (() => void) | null = null
  /** A write put off was given its time and still could not be made: worth a word now. */
  private overdue = false
  private readonly managedStore = new ManagedSettingsValue()

  constructor(private readonly host: SettingsHost) {}

  /** A new launch: nothing is known of the file yet. */
  reset(): void {
    this.gone = false
    this.onDisk = null
    this.base = null
    this.saveCapture = null
    this.managedStore.reset()
    this.stamp = null
    this.unannounced = false
  }

  /** Whether the settings file exists and could not be read: see `unreadable`. */
  get isUnreadable(): boolean {
    return this.unreadable
  }

  /** The startup load: read the file, and put what it says in force. */
  load(): Promise<void> {
    return this.onFile(() => this.loadNow())
  }

  private async loadNow(): Promise<void> {
    if (!this.host.plugin()) return
    // `null` is no file at all — a fresh install. `undefined` is a file Obsidian could not
    // parse, and that is still somebody's settings.
    const edits = this.host.edits()
    const finishRead = edits.beginRead()
    try {
      const stamp = await this.readStamp()
      const plugin = this.host.plugin()
      if (!plugin) return
      const stored: unknown = await plugin.loadData()
      this.deferredRewrite = false
      this.waitingForInitialFile = stored === null || stored === undefined
      const legacy = isSettingsObject(stored) && isSettingsObject(stored.sync) ? stored.sync : null
      this.pendingLegacySync =
        legacy && (legacy.serverUrl || legacy.deviceTokenId || legacy.vaultId)
          ? JSON.parse(JSON.stringify(legacy))
          : null
      const index = await this.host.index.read(plugin)
      this.host.index.onDisk = index !== null
      await this.take(stored, stored, () => index ?? [], stamp, edits)
    } finally {
      finishRead()
    }
  }

  /** Runs `step` after every load, reload and write of the settings file already asked for. */
  private onFile<T>(step: () => Promise<T>): Promise<T> {
    const plugin = this.host.plugin()
    const held = this.heldSections()
    const run = this.fileQueue.then(() => {
      // A required policy may be unavailable after failed startup. Do not read, apply,
      // advance a baseline or write settings until the host can supply that policy.
      this.asked = { sections: held ?? this.host.sections?.(), plugin }
      return step()
    })
    this.fileQueue = run.catch((): void => undefined)
    return run
  }

  /** The section policy now, or none while a required one is unavailable: the step says so. */
  private heldSections(): SectionSettings | undefined {
    try {
      return this.host.sections?.()
    } catch {
      return undefined
    }
  }

  private async flushSections(): Promise<void> {
    await this.host.flushSections?.(this.asked.plugin)
  }

  /**
   * Resolves once every step asked for is over, the ones asked for in this very turn included:
   * the unload lets the section storage go before it reaches the settings. Never rejects.
   */
  async settled(): Promise<void> {
    await Promise.resolve()
    for (let last: Promise<unknown> | null = null; last !== this.fileQueue; ) {
      last = this.fileQueue
      await last
    }
  }

  /** The settings file's stamp now: see `stamp`. */
  private readStamp(plugin: AbelePlugin | null = this.host.plugin()): Promise<string | null> {
    return settingsStampOf(plugin)()
  }

  /**
   * Put what was read off disk in force: the half of a load after the read. `file` is what the
   * disk holds and `settings` what is applied — the same, unless changes made in memory are put
   * back on top of it. `index` answers with the chat index this copy holds — the index file's at
   * startup, the one in memory on a reload — which a settings file never replaces, only adds
   * to. Asked for after the wait below, so a chat listed during it is not dropped.
   */
  private async take(
    file: unknown,
    settings: unknown,
    index: () => AiChatHistoryEntry[],
    stamp: string | null,
    edits: SettingsEdits = this.host.edits()
  ): Promise<void> {
    const { plugin } = this.asked
    this.loadedSync =
      file === null || file === undefined ? null : { sync: (file as { sync?: unknown }).sync }
    this.host.fresh(file === null)
    this.unreadable = file === undefined
    const stoodIn = this.defaultsInMemory
    this.defaultsInMemory = this.unreadable
    this.gone = false
    this.unreadableTold = false
    if (this.unreadable) console.error('[Abele] data.json could not be read; not writing to it')
    this.onDisk = isSettingsObject(file) ? canonicalJson(file) : null
    this.stamp = stamp

    const candidates = pruneToolDescriptions(
      (settings as AbeleSettings)?.ai?.prompts?.toolDescriptions
    ).kept
    const tools = Object.keys(candidates).length ? await codeToolDescriptions() : {}
    // Recheck after tool-description loading: a managed save may have been requested
    // during that await and be queued behind this reload. Never apply the old ciphertext.
    let arrived = this.withManagedWrite(settings)
    const sections = this.asked.sections
    let completed = false
    if (sections && isSettingsObject(file)) {
      // Defaults standing in for a file that could not be read are nobody's edits: what this
      // device last had is in the sections' own record, as at a start.
      const mine = this.base === null || stoodIn ? undefined : edits.apply(this.host.export())
      const whole = sections.complete(file as unknown as AbeleSettings, mine)
      completed = (whole as unknown) !== file
      const selected = sections.receive(
        whole,
        mine,
        typeof file._abeleSectionDevice === 'string'
          ? file._abeleSectionDevice.slice(0, 200)
          : undefined
      )
      if (mine)
        edits.retire(localChanges(mine, selected, ['secretStore']).map((change) => change.path))
      arrived = this.withManagedWrite(selected)
      await this.flushSections()
    }
    const migrated = this.host.apply(
      (arrived ?? undefined) as AbeleSettings | undefined,
      tools,
      index()
    )
    this.base = this.host.export()
    const inSettings = this.host.index.inSettings
    // The operation owns this edit buffer across IO/import awaits. Unload may detach
    // the public host's buffer, but cannot discard edits already accepted for saving.
    const merged = edits.apply(this.base)
    if (canonicalJson(merged) !== canonicalJson(this.base))
      this.host.apply(merged, tools, this.host.chatHistory())
    this.host.index.inSettings = inSettings
    this.saveCapture = this.host.export()

    // The index goes to its own file before `data.json` is written without it: in the other
    // order, a crash between the two writes would lose every chat the index listed.
    if (this.host.index.inSettings || !this.host.index.onDisk) {
      await this.host.index.toFile(
        () => plugin,
        () => this.host.chatHistory()
      )
    }

    // Migration only rewrites the settings held in memory. Persisting it here is what stops
    // the same migration running again on the next launch — and, for the Comment agent,
    // what stops a fresh one being minted every time the vault is opened. A migration that
    // came out where the file already was writes nothing (`writeNow`).
    // Nor is what the file left unsaid: the device that sent it would read a default there once it
    // knows the setting, and save that for everyone.
    if (migrated || completed || (this.host.index.inSettings && this.host.index.onDisk))
      await this.writeNow(plugin, edits)
  }

  /**
   * `data.json` changed on disk without this copy of the plugin writing it — another device's
   * copy pulled by Abele Sync or brought by another sync tool. Keeping the settings loaded at
   * startup would write them back over it at the next save, whatever that save was about.
   *
   * Answers whether anything was reloaded, so the caller knows whether the rest of a reload —
   * the secret store, the AI features — has anything to do. It has not when the file says what
   * this copy already holds: a file that came back reserialised, or the second of two calls for
   * one pull. Both are expected. The sync calls this after a run that wrote the file, and
   * Obsidian calls `onExternalSettingsChange` itself for the same write — checked against the
   * installed app (`app.js` in `obsidian.asar`, 2026-09-27): every adapter write, the sync's
   * included, ends in the adapter's `reconcileInternalFile`, which fires the vault's `raw`
   * event; the plugin manager answers a `raw` for an enabled plugin's `data.json` with that
   * plugin's `onConfigFileChange`, debounced 50 ms, which calls `onExternalSettingsChange` when
   * the file's mtime is later than the one the plugin last loaded or saved. The sync writes a
   * pulled file with the mtime it had on the device that saved it, so Obsidian's call is made
   * for most pulls but not for all of them — another device's clock behind this one's, or an
   * older version put back — which is why the sync calls too, and why the second call must be
   * a no-op. Calls are taken one at a time, and in turn with saves, so each sees what the one
   * before it left.
   *
   * What arrived is taken, except for three things:
   * - a setting the file does not say, because the version that wrote it did not know it, which
   *   stays as it is here and goes back into the file (`settingsCarry.ts`);
   * - what this copy changed in memory since it last read or wrote the file — a save waiting
   *   behind this reload — which is put back on top and written;
   * - the synced key store, when this device has one and the file names none. A fresh
   *   install's file, a transfer's or an older build's holds no store, and taking that as the
   *   store turned off would switch it off on every device. The store stays and goes back into
   *   the file; turning it off writes a marker that says so (`storeFile.StoreOff`).
   *
   * A file caught half written — by Obsidian's own save, or another tool's — is read again once after
   * `UNREADABLE_RETRY_MS`; one that still will not parse leaves the settings in memory as they
   * are and blocks every write until a readable one arrives. A file that has gone is not a
   * reason to fall back to defaults either: the settings in memory stay, and the next save
   * writes the file again.
   */
  reload(): Promise<boolean> {
    const plugin = this.host.plugin()
    this.reloading++
    return this.onFile(async () => {
      // The queued request belongs to this plugin lifetime, not a successor's settings.
      if (!plugin || this.host.plugin() !== plugin) return false
      const edits = this.host.edits()
      const finishRead = edits.beginRead()
      const base = this.base
      try {
        const read = await this.readReload(plugin)
        if (!read || this.host.plugin() !== plugin) return false
        return await this.reloadNow(read, base, edits)
      } finally {
        finishRead()
      }
    }).finally(() => {
      this.reloading--
    })
  }

  private async readReload(
    plugin: AbelePlugin
  ): Promise<{ stored: unknown; stamp: string | null } | null> {
    let stamp = await this.readStamp(plugin)
    if (this.host.plugin() !== plugin) return null
    let stored: unknown = await plugin.loadData()
    if (stored === undefined) {
      console.debug('[Abele] data.json would not parse; reading it again in a moment')
      await pause(UNREADABLE_RETRY_MS)
      if (this.host.plugin() !== plugin) return null
      stamp = await this.readStamp(plugin)
      if (this.host.plugin() !== plugin) return null
      stored = await plugin.loadData()
    }
    return { stored, stamp }
  }

  private async reloadNow(
    { stored, stamp }: { stored: unknown; stamp: string | null },
    readBase: AbeleSettings | null,
    edits: SettingsEdits
  ): Promise<boolean> {
    const { plugin } = this.asked
    if (stored === undefined) {
      console.error(
        '[Abele] data.json that arrived could not be read; keeping the settings in memory and not writing to it'
      )
      this.unreadable = true
      this.stamp = stamp
      this.tellUnreadable()
      return false
    }
    if (stored === null) {
      console.debug('[Abele] data.json has gone; keeping the settings in memory')
      // Nothing is on disk now, so the next save has something to write, whatever it is about.
      this.onDisk = null
      this.gone = true
      this.stamp = stamp
      return false
    }
    if (!this.unreadable && isSettingsObject(stored) && canonicalJson(stored) === this.onDisk) {
      this.stamp = stamp
      if (!this.unannounced) {
        console.debug('[Abele] data.json says what this copy already holds; nothing to reload')
        return false
      }
    } else {
      const settings = this.defaultsInMemory ? stored : this.ontoArrived(stored, readBase, edits)
      if (
        this.waitingForInitialFile &&
        isSettingsObject(stored) &&
        isSettingsObject(stored.sync) &&
        (stored.sync.serverUrl || stored.sync.deviceTokenId || stored.sync.vaultId)
      ) {
        this.pendingLegacySync = JSON.parse(JSON.stringify(stored.sync))
      }
      this.waitingForInitialFile = false
      await this.take(stored, settings, () => this.host.chatHistory(), stamp, edits)
      // Only the startup load's block is moved: one from another device is never this one's.
      this.loadedSync = null
      // What was put back on top of the file goes into it.
      if (settings !== stored || edits.hasAcknowledged() || this.managedStore.protects())
        await this.writeNow(plugin, edits)
    }
    this.unannounced = false
    this.host.reloaded()
    return true
  }

  private withManagedWrite(settings: unknown): unknown {
    const retained = this.managedStore.retain()
    if (!retained) return settings
    return { ...(isSettingsObject(settings) ? settings : {}), secretStore: retained.value }
  }

  /**
   * The settings to apply for a file that arrived: the file, with this copy's key store and the
   * settings its sender did not know kept where the file names none, and with what this copy changed in memory since it last read or
   * wrote the file put back on top. The file itself when there is nothing to keep.
   */
  private ontoArrived(
    stored: unknown,
    base: AbeleSettings | null = this.base,
    edits: SettingsEdits = this.host.edits()
  ): unknown {
    if (!isSettingsObject(stored)) return stored
    let arrived = withUnsaid(stored, this.host.export() as unknown as Record<string, unknown>)
    if (stored.secretStore === undefined && isStoreFile(this.host.secretStore())) {
      console.debug(
        '[Abele] the settings that arrived hold no synced key store; keeping this device’s'
      )
      arrived = { ...arrived, secretStore: this.host.secretStore() }
    }
    // The store is one value, never merged leaf by leaf here. A store in the file is not
    // overwritten by this copy's: its entries are merged by the store itself, when it is opened
    // again on what arrived. A marker saying the store is off is taken as it is: this copy's
    // entries put onto it would leave ciphertext in a file that says there is none.
    const keep = ['secretStore']
    const changes =
      base === null
        ? []
        : localChanges(base, this.host.export(), keep).filter(
            (change) => !edits.pending(change.path)
          )
    if (changes.length > 0) {
      console.debug(
        `[Abele] settings changed here while another copy arrived; keeping ${changes.length} of them on top`
      )
    }
    return changes.length > 0 ? reapply(arrived, changes) : arrived
  }

  /**
   * The `sync` block the startup load read off disk, handed over once — or null when there was
   * no file to read it from: see `loadedSync`.
   */
  acknowledgeSyncMigration(): boolean {
    this.waitingForInitialFile = false
    this.pendingLegacySync = null
    const deferred = this.deferredRewrite
    this.deferredRewrite = false
    return deferred
  }

  takeLoadedSync(): { sync: unknown } | null {
    const block = this.loadedSync
    this.loadedSync = null
    return block
  }

  /**
   * The write on its own, without the feature sync, after every load, reload and write already
   * asked for.
   *
   * A save during `loadSettings` must not register the AI features early: `onload` does that
   * itself, further down, and doing it here would reorder half the plugin's startup.
   */
  write(): Promise<void> {
    // Taken now: a save asked for just before the plugin unloads still reaches the disk.
    const plugin = this.host.plugin()
    if (!plugin) return this.onFile(() => this.writeNow(plugin))
    const current = this.host.export()
    const edits = this.host.edits()
    if (
      this.saveCapture === null ||
      canonicalJson({ store: this.saveCapture.secretStore }) !==
        canonicalJson({ store: current.secretStore })
    ) {
      this.managedStore.request(current.secretStore)
    }
    if (this.saveCapture !== null) {
      for (const change of localChanges(this.saveCapture, current, ['secretStore'])) {
        if (change.path[0] === 'ai' && change.path[1] === 'chatHistory') continue
        edits.recordPatch(change.path, change.value)
      }
    }
    this.saveCapture = current
    return this.onFile(() => this.writeNow(plugin, edits))
  }

  /**
   * `write` for a step already on the queue — a load or a reload writing. One that did not reach
   * the disk is made again after a while, and the person is told once, not at every try.
   */
  private async writeNow(
    plugin: AbelePlugin | null = this.host.plugin(),
    edits: SettingsEdits = this.host.edits()
  ): Promise<void> {
    if (!plugin) return
    try {
      const written = await this.tryWrite(plugin, edits)
      if (written === 'saved') this.saved()
      else if (written === 'later') this.retryLater(plugin)
    } catch (error) {
      this.retryLater(plugin)
      if (this.host.plugin() === plugin) this.notice ??= new Notice(t('settings.not-saved'), 0)
      throw error
    }
  }

  private saved(): void {
    this.failures = 0
    this.overdue = false
    this.unreadableTold = false
    this.cancelRetry?.()
    this.notice?.hide()
    this.notice = null
  }

  private retryLater(plugin: AbelePlugin): void {
    // A plugin that has unloaded wrote for the last time.
    if (this.cancelRetry || this.host.plugin() !== plugin) return
    const again = () => {
      this.cancelRetry?.()
      if (this.host.plugin() !== plugin) return
      this.host
        .saveAgain()
        .catch((error: unknown) => console.error('[Abele] settings are still not saved', error))
    }
    // Sync's own start takes longer than a file being written.
    const tries = Math.max(this.failures++, this.pendingLegacySync === null ? 0 : 1)
    const timer = window.setTimeout(
      () => {
        this.overdue = true
        again()
      },
      SAVE_RETRY_MS[Math.min(tries, SAVE_RETRY_MS.length - 1)]
    )
    // The app may be ended in the background, and the timer with it. Nothing can be written
    // then either while sync's start is waited for.
    const forget = this.pendingLegacySync === null ? beforeHidden(again) : () => {}
    this.cancelRetry = () => {
      window.clearTimeout(timer)
      forget()
      this.cancelRetry = null
    }
  }

  private async tryWrite(plugin: AbelePlugin, edits: SettingsEdits): Promise<Written> {
    if (this.unreadable) {
      this.tellUnreadable()
      return 'refused'
    }
    if (this.pendingLegacySync !== null) {
      this.deferredRewrite = true
      // At a start this lasts a moment and ends in a write (`acknowledgeSyncMigration`). When
      // it does not end, sync never started, and only the next launch can write.
      if (this.overdue) this.notice ??= new Notice(t('settings.not-saved-sync'), 0)
      return 'later'
    }
    if (!(await this.catchUp(plugin, edits))) {
      // Half written is over in a moment; one that stays so needs the person.
      if (this.overdue) this.tellUnreadable()
      return 'later'
    }
    const accepted = this.host.export()
    const managedWritten = this.managedStore.beginWrite()
    const next = this.asked.sections?.project(accepted) ?? accepted
    await this.flushSections()
    const text = canonicalJson(next)
    // Nothing changed in meaning: writing would only hand every other device a file to pull
    // and reload for nothing, and a newer mtime to beat whatever they save next.
    if (text === this.onDisk) {
      this.asked.sections?.written(next)
      await this.flushSections()
      // A coalesced direct save can return to its starting value. Acknowledge the
      // pending request even when its accepted state needs no physical write.
      edits.written()()
      managedWritten()
      this.base = accepted
      return 'saved'
    }
    const written = edits.written()
    await plugin.saveData(settingsSnapshot(next))
    this.asked.sections?.written(next)
    await this.flushSections()
    written()
    managedWritten()
    this.gone = false
    this.onDisk = text
    this.base = accepted
    this.stamp = await this.readStamp(plugin)
    return 'saved'
  }

  /**
   * Before a write: the file as this copy last read or wrote it, or taken in first when
   * something else wrote it since. A sync writes a pulled file and tells the plugin only when its
   * run is over, and Obsidian's own call comes 50 ms later, so a save can land between the file
   * arriving and its reload — and written from the settings loaded before, it would put them
   * back over the other device's change on every device. So the file is read again, what
   * arrived is taken in with this copy's own changes on top (as a reload does), and the reload
   * that follows is left to reopen the secret store and the AI features (`unannounced`).
   *
   * Answers false when the file will not parse even after a moment: it is left alone, the
   * change stays in memory, and the reload that follows says what is wrong with it.
   */
  private async catchUp(plugin: AbelePlugin, edits: SettingsEdits): Promise<boolean> {
    let stamp = await this.readStamp(plugin)
    if (stamp === this.stamp) return true
    let fresh: unknown = await plugin.loadData()
    if (fresh === undefined) {
      await pause(UNREADABLE_RETRY_MS)
      stamp = await this.readStamp(plugin)
      fresh = await plugin.loadData()
    }
    if (fresh === undefined) {
      console.debug('[Abele] data.json would not parse just before a save; not writing over it')
      return false
    }
    this.stamp = stamp
    if (!isSettingsObject(fresh)) {
      // Gone, or not settings at all: nothing to take in, and the save writes the file again.
      this.onDisk = null
      return true
    }
    if (canonicalJson(fresh) === this.onDisk) return true
    console.debug('[Abele] data.json changed on disk before this save; taking it in first')
    const settings = this.ontoArrived(fresh, this.base, edits)
    // The startup load's block stays for its one reader; one from another device is never
    // this one's (`reloadNow`).
    const loaded = this.loadedSync
    await this.take(fresh, settings, () => this.host.chatHistory(), stamp, edits)
    this.loadedSync = loaded
    this.unannounced = true
    // What reopens the secret store and the AI features on what arrived. The sync asks for it
    // once its run is over and Obsidian when the file's mtime is newer, but a file another tool
    // wrote with an older mtime is announced by neither; the second of two asks finds nothing.
    this.host.arrivedUnannounced()
    return true
  }

  /**
   * The plugin is unloading. A file a pull removed is written again now if no save has done it:
   * see `gone`. So is one a reload still under way was about to find gone: it gives up once the
   * plugin has unloaded. And so are settings whose last write failed. Not waited for here; `settled` is what the section storage waits on.
   */
  leaving(): void {
    const plugin = this.host.plugin()
    const failed = this.failures > 0
    this.failures = 0
    this.overdue = false
    this.cancelRetry?.()
    this.notice?.hide()
    this.notice = null
    if (this.unreadable || plugin === null) return
    let writing: Promise<void>
    if (this.gone || failed) {
      console.debug('[Abele] data.json lacks the last changes; writing it on the way out')
      writing = this.write()
    } else if (this.reloading > 0) {
      const edits = this.host.edits()
      writing = this.onFile(async () => {
        // Saves asked for before this one may have written it already.
        if (this.stamp === null || (await this.readStamp(plugin)) !== null) return
        console.debug('[Abele] data.json went during a reload; writing it on the way out')
        await this.writeNow(plugin, edits)
      })
    } else return
    void writing.catch((error: unknown) =>
      console.error('[Abele] data.json could not be written on the way out', error)
    )
  }

  /**
   * Said once per unreadable file: saves come from chats as well, and each would repeat it.
   *
   * Not "delete it": the file syncs, and a delete would reach every device, which would each
   * start again from defaults and push those. An earlier copy is in its version history.
   */
  private tellUnreadable(): void {
    if (this.unreadableTold) return
    this.unreadableTold = true
    new Notice(t('screens.startup.settingsUnread'))
  }
}

/**
 * What each tool says of itself, for telling a saved copy of it from an override. Loaded when
 * the settings are, not imported: the tools import these settings, and building them costs
 * nothing that must not happen before the settings exist. Nothing is lost if it fails — the
 * shipped defaults are still recognised.
 */
async function codeToolDescriptions(): Promise<Record<string, string>> {
  try {
    const tools = await import('@/ai/tools')
    return tools.codeToolDescriptions()
  } catch (err) {
    console.debug('[Abele] tool descriptions unavailable while loading settings', err)
    return {}
  }
}
