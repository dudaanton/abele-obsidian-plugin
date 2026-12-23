<template>
  <div class="abele-settings">
    <!-- Desktop and tablet: Title -->
    <div v-if="!isPhone" class="abele-settings__title">
      <h1>Abele</h1>
    </div>

    <div class="abele-settings__body" :class="{ 'abele-settings__body_phone': isPhone }">
      <!-- The pages as Obsidian's own settings list them: a column by groups beside the page.
         Nineteen words in a strip above the page broke onto three rows. -->
      <nav
        v-if="!isPhone || isMenuOpen"
        class="abele-settings__nav"
        :class="{ 'abele-settings__nav_phone': isPhone }"
      >
        <template v-for="group in groups" :key="group.ids.join(' ')">
          <div class="abele-settings__group">{{ group.title }}</div>
          <Tabs
            v-model="activeTab"
            :tabs="group.tabs"
            vertical
            class="abele-settings__pages"
            @update:model-value="onSelect"
          />
        </template>
      </nav>

      <!-- Tab content -->
      <div class="abele-settings__content" :class="{ 'abele-settings__content_phone': isPhone }">
        <template v-if="!isPhone || !isMenuOpen">
          <!-- Small and inside the page it documents, not a button above the tab strip. -->
          <Icon
            v-if="isPhone && !legacyBack"
            class="abele-settings__back"
            icon="chevron-left"
            :text-right="activeLabel"
            :tooltip="activeLabel"
            @click="isMenuOpen = true"
          />
          <div class="abele-settings__docs">
            <Icon
              icon="life-buoy"
              :text-right="t('settings.documentation')"
              :tooltip="t('settings.documentationTooltip')"
              @click="openDocs"
            />
          </div>
          <p v-if="locale.language !== 'en'" class="setting-item-description">
            {{ t('settings.englishDocs') }}
          </p>
          <component :is="activeComponent" />
        </template>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useI18n } from '@/i18n/useI18n'
import { ref, computed, onMounted, onUnmounted, watch, markRaw, type Component } from 'vue'
import { settingsHeaderRoom } from './settingsHeaderRoom'
import { Platform } from 'obsidian'
import { GlobalStore } from '@/stores/GlobalStore'
import Tabs from '../obsidian/Tabs.vue'
import Icon from '../obsidian/Icon.vue'
import { openUserDocs } from '@/views/UserDocsView'
import { pageForSettingsTab } from '@/userdocs'
import TasksSettings from './TasksSettings.vue'
import LogsSettings from './LogsSettings.vue'
import JournalsSettings from './JournalsSettings.vue'
import AiSettings from './AiSettings.vue'
import FinanceSettings from './FinanceSettings.vue'
import TimeTrackingSettings from './TimeTrackingSettings.vue'
import ScriptsSettings from './ScriptsSettings.vue'
import LinksSettings from './LinksSettings.vue'
import OtherSettings from './OtherSettings.vue'
import TransferSettings from './TransferSettings.vue'
import GithubSettings from './GithubSettings.vue'
import NodesSettings from './NodesSettings.vue'
import ReaderSettings from './ReaderSettings.vue'
import CalendarsSettings from './CalendarsSettings.vue'
import QuickButtonSettings from './QuickButtonSettings.vue'
import HeaderButtonsEditor from './scripts/HeaderButtonsEditor.vue'
import LinterSettings from './LinterSettings.vue'
import { takePendingTab } from './settingsTab'
import SyncSettings from './SyncSettings.vue'

const { t, locale } = useI18n()

interface SettingsTab {
  id: string
  label: string
  component: Component
}

const tabs: SettingsTab[] = [
  { id: 'tasks', label: t('settings.tabs.tasks'), component: markRaw(TasksSettings) },
  { id: 'logs', label: t('settings.tabs.logs'), component: markRaw(LogsSettings) },
  { id: 'journals', label: t('settings.tabs.journals'), component: markRaw(JournalsSettings) },
  { id: 'calendars', label: t('settings.tabs.calendars'), component: markRaw(CalendarsSettings) },
  { id: 'finance', label: t('settings.tabs.finance'), component: markRaw(FinanceSettings) },
  {
    id: 'time-tracking',
    label: t('settings.tabs.timeTracking'),
    component: markRaw(TimeTrackingSettings),
  },
  { id: 'ai', label: t('settings.tabs.ai'), component: markRaw(AiSettings) },
  { id: 'scripts', label: t('settings.tabs.scripts'), component: markRaw(ScriptsSettings) },
  { id: 'links', label: t('settings.tabs.links'), component: markRaw(LinksSettings) },
  { id: 'github', label: t('settings.tabs.github'), component: markRaw(GithubSettings) },
  { id: 'nodes', label: t('settings.tabs.nodes'), component: markRaw(NodesSettings) },
  { id: 'reader', label: t('settings.tabs.reader'), component: markRaw(ReaderSettings) },
  {
    id: 'quick-button',
    label: t('settings.tabs.quickButton'),
    component: markRaw(QuickButtonSettings),
  },
  // Also under Scripts, where a script's own card leads to it; here it is a page of its own,
  // because most of its buttons run commands that have nothing to do with scripts.
  {
    id: 'header-buttons',
    label: t('settings.tabs.headerButtons'),
    component: markRaw(HeaderButtonsEditor),
  },
  { id: 'linter', label: t('settings.tabs.linter'), component: markRaw(LinterSettings) },
  { id: 'transfer', label: t('settings.tabs.transfer'), component: markRaw(TransferSettings) },
  { id: 'sync', label: t('settings.tabs.sync'), component: markRaw(SyncSettings) },
  { id: 'other', label: t('settings.tabs.other'), component: markRaw(OtherSettings) },
]

const GROUPS: { title: string; ids: string[] }[] = [
  {
    title: t('settings.groups.notes'),
    ids: ['tasks', 'journals', 'calendars', 'links', 'linter', 'reader'],
  },
  { title: t('settings.groups.moneyTime'), ids: ['finance', 'time-tracking'] },
  { title: t('settings.groups.agents'), ids: ['ai', 'scripts', 'nodes', 'github'] },
  { title: t('settings.groups.buttons'), ids: ['quick-button', 'header-buttons'] },
  { title: t('settings.groups.data'), ids: ['sync', 'transfer', 'logs', 'other'] },
]
const groups = GROUPS.map((g) => ({
  title: g.title,
  ids: g.ids,
  tabs: g.ids.map((id) => tabs.find((t) => t.id === id)),
}))

// Opened on a tab from elsewhere — the quick menu's "Choose what this menu holds…" — it starts
// there, and on a phone with that page open rather than the list of pages.
const asked = takePendingTab()
const initialTab = tabs.find((t) => t.id === asked)?.id
const activeTab = ref(initialTab ?? tabs[0].id)
const isMenuOpen = ref(!initialTab)
/**
 * A phone, not merely a mobile device. Obsidian lays its settings out like the desktop on a
 * tablet — the list of pages beside the page, no back button — so a tablet gets the desktop
 * strip here too. Keyed on `isMobile`, a tablet was shown the phone's list of pages, and once
 * one was picked there was no back button to bring the list back.
 */
const isPhone = ref(Platform.isPhone)

const { app, settingsContainer } = GlobalStore.getInstance()

// Settings can be rendered in a separate window since Obsidian 1.13, so any
// lookup around the settings UI must go through that window's own document.
const legacyBack = ref<HTMLElement | null>(null)

const activeComponent = computed(
  () => (tabs.find((t) => t.id === activeTab.value) ?? tabs[0]).component
)
const activeLabel = computed(() => (tabs.find((t) => t.id === activeTab.value) ?? tabs[0]).label)

/** The documentation opens in a tab behind the settings, so the settings step aside first. */
const openDocs = () => {
  ;(app as unknown as { setting?: { close?: () => void } }).setting?.close?.()
  void openUserDocs(app, pageForSettingsTab(activeTab.value))
}

const onSelect = () => {
  if (isPhone.value) {
    isMenuOpen.value = false
  }
}

let restoreHeaderRoom: (() => void) | undefined
onUnmounted(() => restoreHeaderRoom?.())

function visibleBackButton(button: HTMLElement): boolean {
  const win = button.ownerDocument.defaultView
  if (!win || win.getComputedStyle(button).visibility === 'hidden') return false
  for (let el: HTMLElement | null = button; el; el = el.parentElement) {
    if (win.getComputedStyle(el).display === 'none') return false
  }
  return true
}

// Phone back button handling
onMounted(() => {
  if (Platform.isPhone) {
    const backBtn = settingsContainer.value
      ?.closest('.mod-settings')
      ?.querySelector<HTMLElement>('.modal-setting-back-button')
    if (backBtn && visibleBackButton(backBtn)) {
      const pane = settingsContainer.value?.closest<HTMLElement>('.vertical-tab-content')
      const header = backBtn.parentElement
      if (pane && header) restoreHeaderRoom = settingsHeaderRoom(pane, header)
      const newBackBtn = backBtn.cloneNode(true) as HTMLElement
      backBtn.parentNode?.replaceChild(newBackBtn, backBtn)
      legacyBack.value = newBackBtn
    }
  }
})

// Update phone back button behavior
watch(
  [isMenuOpen, activeTab, legacyBack],
  () => {
    if (!Platform.isPhone) return

    const backBtn = legacyBack.value
    if (!backBtn) return

    const titleEl = backBtn.parentElement?.lastChild as HTMLElement

    if (!isMenuOpen.value) {
      if (titleEl) titleEl.textContent = activeLabel.value
      backBtn.onclick = () => {
        isMenuOpen.value = true
      }
    } else {
      if (titleEl) titleEl.textContent = 'Abele'
      backBtn.onclick = () => {
        // Close settings - this triggers the default Obsidian behavior
        ;(app as any)?.setting?.closeActiveTab?.()
      }
    }
  },
  { immediate: true }
)
</script>

<style lang="scss">
// Obsidian floats the phone settings title over .vertical-tab-content. That scroller starts
// behind the title; without a painted header, paragraphs show through it while scrolling.
body.is-phone .modal:has(.abele-settings) .modal-header {
  background-color: var(--background-secondary);
}

.abele-settings {
  display: flex;
  flex-direction: column;
  height: 100%;
}

.abele-settings__title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--size-4-2);
  padding: var(--size-4-4) var(--size-4-4) 0;

  h1 {
    margin: 0;
    font-size: var(--h1-size);
    font-weight: var(--h1-weight);
  }
}

.abele-settings__docs {
  display: flex;
  justify-content: flex-end;
  margin-bottom: var(--size-4-2);
}

.abele-settings__body {
  flex: 1;
  min-height: 0;
  display: flex;

  &_phone {
    flex-direction: column;
  }
}

.abele-settings__nav {
  flex: 0 0 auto;
  width: 12em;
  overflow-y: auto;
  padding: var(--size-4-2) var(--size-4-2) var(--size-4-4) var(--size-4-4);
  border-right: 1px solid var(--background-modifier-border);

  &_phone {
    width: auto;
    border-right: none;
    padding: 0;
  }
}

// A group's name as Obsidian's settings name theirs: small, faint, above its pages.
.abele-settings__group {
  padding: var(--size-4-3) var(--size-4-2) var(--size-4-1);
  font-size: var(--font-ui-smaller);
  font-weight: var(--font-semibold);
  color: var(--text-faint);
}

// Navigation names remain readable when translated; the list can grow vertically.
.abele-settings__nav .abele-tabs__label {
  white-space: normal;
  overflow: visible;
  overflow-wrap: anywhere;
}

// On a desktop the pages are a list to pick from, not to descend into: no chevrons, a row as
// Obsidian's own settings rows.
.abele-settings__nav:not(.abele-settings__nav_phone) .abele-settings__pages {
  .abele-tabs__chevron {
    display: none;
  }

  .abele-tabs__tab {
    padding: var(--size-4-1) var(--size-4-2);
    border-radius: var(--radius-s);
    font-size: var(--font-ui-small);
  }
}

.abele-settings__content {
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow-wrap: anywhere;
  overflow-y: auto;
  padding: var(--size-4-4);

  &_phone {
    padding: var(--size-4-2);
  }
}
// Obsidian centres a settings page in a column of its own width. Ours brings its own list of pages, and
// centred the two of them floated in the middle of the pane with an empty field on the left:
// the list starts at the pane's edge instead, the page beside it keeps Obsidian's width.
body:not(.is-phone) .modal.mod-settings .vertical-tab-content:has(.abele-settings) {
  padding-inline: 0;
}

body:not(.is-phone) .abele-settings__content > * {
  max-width: var(--setting-group-max-width);
}

// The native phone pane otherwise extends behind its floating header. Keep that header's
// own theme and geometry, but give the scrolling pane only the room below it.
body.is-phone .modal.mod-settings .vertical-tab-content.abele-settings-pane_phone {
  margin-top: var(--abele-settings-header-room);
  height: calc(100% - var(--abele-settings-header-room));
  padding-top: var(--size-4-4);
}
</style>
