import { t } from '@/i18n'
/**
 * Puts the toolbar's scripts where they are pressed: an icon on the left ribbon on a computer,
 * and a place on the phone's toolbar above the keyboard.
 *
 * Which scripts those are, and the rules for the phone's list, are in `scriptToolbar.ts`. This is
 * the part that touches Obsidian — its ribbon and the app's config — and it redraws whenever the
 * scripts or the settings change.
 *
 * The ribbon icons are Obsidian's own ribbon items, so its ribbon settings list them and the
 * person reorders or hides them there. Every script is an Obsidian command already
 * (`Script: <name>`), so the phone's toolbar only needs its id; a ribbon icon runs the script the
 * command's way, on the note in front and whatever is selected in it.
 */
import { Notice, Platform } from 'obsidian'
import { watch, type WatchStopHandle } from 'vue'
import { GlobalStore } from '@/stores/GlobalStore'
import { AbeleConfig } from '@/services/AbeleConfig'
import type { ScriptService } from './ScriptService'
import type { ParsedScript } from './types'
import {
  mobileToolbarNext,
  toolbarCommandId,
  toolbarRibbonItems,
  toolbarScripts,
  toolbarScriptsFrom,
  withToolbarScript,
  withoutToolbarScript,
} from './scriptToolbar'

/** What this device has put on the phone's toolbar, command to script file. */
const OFFERED_KEY = 'abele-script-toolbar-offered'
const PHONE_LISTS = [
  ['mobileToolbarCommands', OFFERED_KEY],
  ['mobileToolbarButtons', 'abele-script-toolbar-buttons-offered'],
] as const

/** The class on each ribbon icon, so tests and styles find them. */
export const SCRIPT_RIBBON_CLASS = 'abele-script-ribbon'

/** Obsidian's left ribbon, as its own `addRibbonIcon` uses it. */
interface Ribbon {
  addRibbonItemButton(
    id: string,
    icon: string,
    title: string,
    callback: (evt: MouseEvent) => unknown
  ): HTMLElement
  removeRibbonAction(id: string): void
}

interface AppConfig {
  vault: {
    getConfig(key: string): unknown
    setConfig(key: string, value: unknown): void
    saveConfig(): Promise<void>
  }
  loadLocalStorage(key: string): unknown
  saveLocalStorage(key: string, value: unknown): void
}

/** The scripts on the toolbar now, in order. */
export function currentToolbarScripts(service: ScriptService): ParsedScript[] {
  const chosen = toolbarScriptsFrom(AbeleConfig.getInstance().ai.toolbarScripts)
  return toolbarScripts(service.scriptList.value, chosen)
}

export class ScriptToolbar {
  private stopWatch: WatchStopHandle | null = null
  private stopped = false
  // setConfig updates memory before saveConfig resolves. Remember our insertions
  // across a failed save without claiming commands already in the host list.
  private pendingOffers = new Map<string, Record<string, string>>()
  private phoneSaving = false
  private phoneAgain = false
  /** The ribbon icons drawn, by id, and what each was drawn for. */
  private drawn = new Map<string, { signature: string; el: HTMLElement }>()

  constructor(private readonly service: ScriptService) {}

  start(): void {
    this.stopWatch = watch(
      [this.service.scriptList, AbeleConfig.getInstance().version],
      () => this.sync(),
      { flush: 'sync' }
    )
    // Both wait for the index: read before it, every script would look gone, and the phone's
    // list would lose them.
    void this.service.ready.then(() => this.sync())
  }

  stop(): void {
    this.stopped = true
    this.stopWatch?.()
    this.stopWatch = null
    for (const id of [...this.drawn.keys()]) this.removeIcon(id)
  }

  /** Brings both toolbars up to date. */
  sync(): void {
    if (this.stopped) return
    this.drawRibbon()
    this.syncPhoneToolbar()
  }

  private ribbon(): Ribbon | null {
    const { app } = GlobalStore.getInstance()
    return (app.workspace as unknown as { leftRibbon?: Ribbon }).leftRibbon ?? null
  }

  /**
   * An icon per script on the left ribbon, on a computer only: a phone has the toolbar above the
   * keyboard for them. An icon already showing the same script is left alone; one whose script
   * is gone, or off the toolbar, is taken away.
   */
  private drawRibbon(): void {
    const plugin = AbeleConfig.getInstance().plugin
    const ribbon = this.ribbon()
    if (!plugin || !ribbon) return
    const scripts = Platform.isMobile ? [] : currentToolbarScripts(this.service)
    const items = toolbarRibbonItems(plugin.manifest.id, scripts)
    const wanted = new Set(items.map((i) => i.id))
    for (const id of [...this.drawn.keys()]) if (!wanted.has(id)) this.removeIcon(id)
    for (const item of items) {
      const signature = `${item.icon}\u0000${item.title}`
      if (this.drawn.get(item.id)?.signature === signature) continue
      this.removeIcon(item.id)
      const el = ribbon.addRibbonItemButton(item.id, item.icon, item.title, () => {
        void this.service.executeFromCommand(item.path)
      })
      el.addClass(SCRIPT_RIBBON_CLASS)
      el.dataset.script = item.title
      this.drawn.set(item.id, { signature, el })
    }
  }

  /** Takes an icon off the ribbon the way Obsidian does for a plugin's own: its place is kept. */
  private removeIcon(id: string): void {
    const drawn = this.drawn.get(id)
    if (!drawn) return
    this.ribbon()?.removeRibbonAction(id)
    drawn.el.detach()
    this.drawn.delete(id)
  }

  /** Puts this device's additions to the phone's toolbar in line with the scripts on it. */
  private syncPhoneToolbar(): void {
    this.phoneAgain = true
    if (this.phoneSaving) return
    this.phoneSaving = true
    void this.drainPhoneToolbar()
      .catch((error: unknown) =>
        console.error('[ScriptToolbar] Could not save phone toolbar:', error)
      )
      .finally(() => {
        this.phoneSaving = false
        if (this.phoneAgain && !this.stopped) this.syncPhoneToolbar()
      })
  }

  private async drainPhoneToolbar(): Promise<void> {
    while (this.phoneAgain && !this.stopped) {
      this.phoneAgain = false
      await this.writePhoneToolbar()
    }
  }

  private async writePhoneToolbar(): Promise<void> {
    const plugin = AbeleConfig.getInstance().plugin
    if (!plugin) return
    const app = GlobalStore.getInstance().app as unknown as AppConfig
    const wanted = currentToolbarScripts(this.service).map((s) => ({
      id: toolbarCommandId(plugin.manifest.id, s),
      path: s.path,
    }))
    // Some hosts have separate command and button lists. Each can be reordered
    // or edited by hand, so neither owns the other's removal history.
    const changes = PHONE_LISTS.flatMap(([key, record]) => {
      const current = app.vault.getConfig(key)
      if (!Array.isArray(current)) return []
      const offered = offeredFrom(app.loadLocalStorage(record))
      const pending = this.pendingOffers.get(record) ?? {}
      const applied = Object.fromEntries(
        Object.entries(pending).filter(([id]) => current.includes(id))
      )
      if (!Object.keys(applied).length) this.pendingOffers.delete(record)
      const next = mobileToolbarNext(current, wanted, { ...applied, ...offered })
      const offeredChanged = JSON.stringify(next.offered) !== JSON.stringify(offered)
      return next.changed || offeredChanged ? [{ key, record, offered, next, offeredChanged }] : []
    })
    if (!changes.length) return
    for (const { key, record, offered, next } of changes) {
      if (!next.changed) continue
      app.vault.setConfig(key, next.commands)
      this.pendingOffers.set(
        record,
        Object.fromEntries(Object.entries(next.offered).filter(([id]) => !(id in offered)))
      )
    }
    // Only record offers after a successful save of the same command lists.
    await app.vault.saveConfig()
    if (this.stopped) return
    for (const { key, record, offered, next, offeredChanged } of changes) {
      if (
        JSON.stringify(app.vault.getConfig(key)) !== JSON.stringify(next.commands) ||
        JSON.stringify(offeredFrom(app.loadLocalStorage(record))) !== JSON.stringify(offered)
      ) {
        this.phoneAgain = true
        continue
      }
      if (offeredChanged)
        app.saveLocalStorage(record, Object.keys(next.offered).length ? next.offered : null)
      this.pendingOffers.delete(record)
    }
  }

  /**
   * Forgets that the script at `path` was ever put on this device's phone toolbar, so the next
   * sync puts it there again — what switching it on from the library means, even after the person
   * took it off the toolbar by hand.
   */
  forgetOffered(path: string): void {
    const app = GlobalStore.getInstance().app as unknown as AppConfig
    for (const [key, record] of PHONE_LISTS) {
      const offered = offeredFrom(app.loadLocalStorage(record))
      if (!Object.values(offered).includes(path)) continue
      const current = app.vault.getConfig(key)
      const kept = Object.fromEntries(
        Object.entries(offered).filter(
          ([id, p]) => p !== path || (Array.isArray(current) && current.includes(id))
        )
      )
      app.saveLocalStorage(record, Object.keys(kept).length ? kept : null)
    }
  }
}

function offeredFrom(stored: unknown): Record<string, string> {
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return {}
  return Object.fromEntries(
    Object.entries(stored as Record<string, unknown>).filter(
      (e): e is [string, string] => typeof e[1] === 'string'
    )
  )
}

/** Puts a script on the toolbar from the library, or takes it off, and says so. */
export async function setOnToolbar(
  service: ScriptService,
  script: ParsedScript,
  on: boolean
): Promise<void> {
  const config = AbeleConfig.getInstance()
  const chosen = toolbarScriptsFrom(config.ai.toolbarScripts)
  if (on) service.toolbar?.forgetOffered(script.path)
  config.ai = {
    ...config.ai,
    toolbarScripts: on
      ? withToolbarScript(chosen, script.meta.name)
      : withoutToolbarScript(chosen, script.meta.name),
  }
  await config.saveSettings()
  new Notice(
    on
      ? t('streamC.8262348383279456', { v1: String(script.meta.name) })
      : t('streamC.2e860fb5e797a7f8', { v1: String(script.meta.name) })
  )
}
