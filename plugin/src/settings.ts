import { registerFocusRelease } from './helpers/fieldFocus'
import { type App, Component, PluginSettingTab } from 'obsidian'
import type AbelePlugin from './main'
import { GlobalStore } from './stores/GlobalStore'
import { genid } from './helpers/vueUtils'

/**
 * Obsidian 1.13 added a declarative settings API (`getSettingDefinitions()`) that makes a
 * plugin's settings searchable from the settings search box. Adopting it means describing every
 * setting as data, and this plugin's settings are a Vue application with its own tabs, cards and
 * editors — the whole UI would have to be rebuilt to fit that shape. Left as it is on purpose;
 * the cost is that Abele's settings are found by opening the tab rather than by searching.
 */
export class AbeleSettingTab extends PluginSettingTab {
  plugin: AbelePlugin
  private focusOwner?: Component
  private container: HTMLElement | null = null

  constructor(app: App, plugin: AbelePlugin) {
    super(app, plugin)
    this.plugin = plugin
  }

  display(): void {
    const { containerEl } = this

    if (this.focusOwner) this.plugin.removeChild(this.focusOwner)
    this.focusOwner = undefined
    if (containerEl.ownerDocument !== document) {
      this.focusOwner = this.plugin.addChild(new Component())
      registerFocusRelease(this.focusOwner, containerEl.ownerDocument)
    }
    containerEl.empty()

    // Since 1.13 settings may live in a separate window with its own document,
    // so the Vue app teleports into this element directly — a CSS selector would
    // only ever be resolved against the main window document.
    this.container = containerEl.createDiv()
    this.container.id = genid()

    GlobalStore.getInstance().settingsContainer.value = this.container
  }

  hide(): void {
    const store = GlobalStore.getInstance()
    if (store.settingsContainer.value === this.container) {
      store.settingsContainer.value = null
    }
    this.container = null
    if (this.focusOwner) this.plugin.removeChild(this.focusOwner)
    this.focusOwner = undefined
    super.hide()
  }
}
