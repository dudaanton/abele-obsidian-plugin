<template>
  <div
    ref="layout"
    class="abele-book-reader abele-panel-layout"
    :class="{ 'abele-book-reader_panel': model.panel, 'abele-panel-layout_open': model.panel }"
    :style="panelStyle"
  >
    <template v-if="model.panel && model.status === 'ready'">
      <!-- Over the page, on a narrow screen: a tap beside the drawer closes it. -->
      <div class="abele-book-reader__backdrop" @click="emit('panel', false)" />
      <div class="abele-book-reader__panel abele-resizable-panel">
        <div ref="panelHead" class="abele-book-reader__panel-head">
          <!-- The lists as a row of glyphs, the way Obsidian's own side panes switch: the
               names are in the tooltips, the one open is pressed. -->
          <div class="abele-book-reader__panel-tabs abele-glyph-row" role="tablist">
            <Icon
              v-for="tab in panelTabs"
              :key="tab.id"
              class="abele-book-reader__panel-tab"
              role="tab"
              :icon="tab.icon"
              :tooltip="tab.label"
              :active="model.panelTab === tab.id"
              :aria-selected="model.panelTab === tab.id"
              @click="emit('panel-tab', tab.id as PanelTab)"
            />
          </div>
          <Icon icon="x" :tooltip="t('streamC.6609be677a61a3ed')" @click="emit('panel', false)" />
        </div>
        <BookContents
          v-if="model.panelTab === 'contents'"
          :toc="model.toc"
          :current-href="model.currentHref"
          @pick="onPick"
          @close="emit('panel', false)"
        />
        <BookSearch
          v-else-if="model.panelTab === 'search'"
          :search="model.search"
          @search="emit('search', $event)"
          @go="emit('search-hit', $event, narrow())"
        />
        <BookBookmarks
          v-else-if="model.panelTab === 'bookmarks'"
          :bookmarks="model.bookmarks"
          :current="model.bookmarksHere"
          @go="emit('go-bookmark', $event, narrow())"
          @remove="emit('remove-bookmark', $event)"
        />
        <BookHighlights
          v-else
          :highlights="model.highlights"
          @go="emit('go-highlight', $event, narrow())"
          @discuss="emit('discuss', $event)"
          @open-note="emit('open-note', undefined, $event)"
        />
        <PanelResizeHandle
          class="abele-book-reader__resize"
          :label="t('streamC.38417554f4f4a922')"
          v-bind="divider"
        />
      </div>
    </template>

    <div class="abele-book-reader__main">
      <BookEink :model="model" />
      <div class="abele-book-reader__page">
        <div ref="stage" class="abele-book-reader__stage" />
        <div v-if="model.status !== 'ready'" class="abele-book-reader__message">
          {{ model.message }}
        </div>
      </div>
      <!-- One row under the page, always as tall, for one thing at a time: the bar for words
           selected or a highlight tapped, else the bar for reading aloud, else the line with the
           slider. Nothing stands over the text, and the page is never laid out anew for a bar —
           which would move the words under a selection. -->
      <!-- In zen mode it lies over the bottom of the page instead, shown only when needed. -->
      <div
        v-if="model.status === 'ready'"
        class="abele-book-reader__foot"
        :class="{
          'abele-book-reader__foot_hidden': zen().on && !zenFootShown(model),
          'abele-book-reader__foot_top': zen().on && model.zenFootTop,
        }"
      >
        <BookInkBar
          v-if="model.ink.on"
          :ink="model.ink"
          @tool="emit('ink-tool', $event)"
          @color="emit('ink-color', $event)"
          @thickness="emit('ink-thickness', $event)"
          @finger="emit('ink-finger', $event)"
          @undo="emit('ink-undo')"
          @redo="emit('ink-redo')"
          @done="emit('ink', false)"
        />
        <BookSelectionBar
          v-else-if="(model.selection || model.active) && !model.selecting"
          :highlight="model.active"
          :repairable="!!model.active && model.repairableCfis.includes(model.active.cfi)"
          :repair-count="model.repairableCfis.length"
          :can-ask="model.canAsk"
          :scripts="pinnedScripts"
          :can-run-scripts="hasScripts"
          @repair="emit('repair-highlight', $event ? undefined : model.active!)"
          @script="emit('run-script', quoteTarget(), $event)"
          @ask="emit('ask', quoteTarget())"
          @read-aloud="emit('read-aloud')"
          @color="onColor"
          @comment="onComment"
          @copy-link="emit('copy-link', target())"
          @quote="emit('quote', quoteTarget())"
          @forms="model.active && emit('edit-forms', model.active)"
          @open-note="emit('open-note', model.active ?? undefined, $event)"
          @delete="model.active && emit('delete-highlight', model.active)"
          @close="model.active ? emit('close-active') : emit('clear-selection')"
        />
        <BookSpeechBar
          v-else-if="model.speech !== 'idle'"
          :state="model.speech === 'paused' ? 'paused' : 'playing'"
          @action="emit('speech', $event)"
        />
        <BookSearchBar
          v-else-if="model.search.count > 0"
          :search="model.search"
          @step="emit('search-step', $event)"
          @list="openSearchList"
          @close="emit('search-close')"
        />
        <BookFooter
          v-else
          :model="model"
          @back="emit('back')"
          @forward="emit('forward')"
          @seek="emit('seek', $event)"
          @bookmark="emit('bookmark')"
          @draw="emit('ink', true)"
          @zoom="emit('zoom', $event)"
          @zoom-menu="onZoomMenu"
        />
      </div>
    </div>

    <ObsidianModal
      v-if="model.settingsOpen"
      :title="t('streamC.ebc4c6dc32590c9a')"
      size="tall"
      @close="emit('settings', false)"
    >
      <div class="abele-book-reader__settings">
        <ReaderSettingsForm :kind="model.kind" />
        <BookNotesSettings v-if="model.key && model.kind !== 'fixed'" :book-key="model.key" />
      </div>
    </ObsidianModal>

    <BookComment
      v-if="model.commenting"
      :highlight="model.commenting"
      @save="emit('save-comment', model.commenting!, $event)"
      @cancel="emit('cancel-comment')"
    />

    <BookForms
      v-if="model.wording"
      :highlight="model.wording"
      @save="emit('save-forms', model.wording!, $event)"
      @cancel="emit('cancel-forms')"
    />

    <BookFigureViewer v-if="model.figure" :figure="model.figure" @close="emit('figure-close')" />

    <ObsidianModal v-if="model.footnote" :title="noteTitle" @close="emit('footnote-close')">
      <div class="abele-book-reader__note">
        <div ref="noteStage" class="abele-book-reader__note-stage" />
        <div class="abele-book-reader__note-actions">
          <Button
            :text="t('streamC.5f037d8bbf1f213f')"
            :tooltip="t('streamC.eac411ff543c17e5')"
            @click="emit('footnote-go')"
          />
        </div>
      </div>
    </ObsidianModal>
  </div>
</template>

<script setup lang="ts">
import { t } from '@/i18n'

/**
 * What a book tab shows around the page: the contents panel beside it (a drawer over it on a
 * narrow screen), a line under it with the chapter and a slider through the whole book, the
 * dialog with the text and layout settings, and the one a note opens in.
 *
 * The page itself is the engine's element, which the tab makes and puts into the stage.
 */
import { computed, onMounted, ref, watch } from 'vue'
import PanelResizeHandle from '../obsidian/PanelResizeHandle.vue'
import { usePanelResize } from '../obsidian/usePanelResize'
import { PANEL_WIDTH_KEY } from '@/reader/panel'
import Icon from '../obsidian/Icon.vue'
import Button from '../obsidian/Button.vue'
import BookFooter from './BookFooter.vue'
import BookFigureViewer from './BookFigureViewer.vue'
import ObsidianModal from '../obsidian/Modal.vue'
import BookContents from './BookContents.vue'
import BookSearch from './BookSearch.vue'
import BookHighlights from './BookHighlights.vue'
import BookBookmarks from './BookBookmarks.vue'
import BookSelectionBar from './BookSelectionBar.vue'
import BookComment from './BookComment.vue'
import BookForms from './BookForms.vue'
import BookSpeechBar from './BookSpeechBar.vue'
import BookSearchBar from './BookSearchBar.vue'
import BookInkBar from './BookInkBar.vue'
import BookEink from './BookEink.vue'
import type { InkToolName } from '@/reader/ink/inkModel'
import type { InkColor } from '@/reader/ink/stroke'
import type { Highlight, HighlightColor } from '@/reader/highlights'
import ReaderSettingsForm from './ReaderSettingsForm.vue'
import BookNotesSettings from './BookNotesSettings.vue'
import { type BookModel, type PanelTab, type SearchHit, type TocEntry } from '@/reader/model'
import type { Bookmark } from '@/reader/bookmarks'
import { ScriptService } from '@/scripting/ScriptService'
import { bookMenu } from '@/scripting/bookMenuScripts'
import { settingsSlice } from '@/composables/settingsSlice'
import { readerSettingsFrom } from '@/reader/settings'
import { zen, zenFootShown } from '@/reader/zen'

const props = defineProps<{
  model: BookModel
}>()

const emit = defineEmits<{
  (e: 'stage', el: HTMLElement): void
  (e: 'go', href: string, fromPanel: boolean): void
  (e: 'seek', fraction: number): void
  (e: 'back'): void
  (e: 'forward'): void
  (e: 'panel', open: boolean): void
  (e: 'settings', open: boolean): void
  (e: 'footnote-close'): void
  (e: 'figure-close'): void
  (e: 'discuss', h: Highlight): void
  (e: 'footnote-go'): void
  (e: 'panel-tab', tab: PanelTab): void
  (e: 'search', query: string): void
  (e: 'search-hit', hit: SearchHit, fromPanel: boolean): void
  (e: 'search-step', step: 1 | -1): void
  (e: 'search-close'): void
  (e: 'go-highlight', h: Highlight, fromPanel: boolean): void
  (e: 'highlight', color: HighlightColor): void
  (e: 'comment'): void
  (e: 'copy-link', target?: { cfi: string; label: string }): void
  (e: 'quote', target: { cfi: string; label: string; text: string }): void
  (e: 'run-script', target: { cfi: string; label: string; text: string }, name?: string): void
  (e: 'clear-selection'): void
  (e: 'ask', target: { cfi: string; label: string; text: string }): void
  (e: 'read-aloud'): void
  (e: 'speech', action: 'toggle' | 'stop' | 'next' | 'prev' | 'settings'): void
  (e: 'recolor', h: Highlight, color: HighlightColor): void
  (e: 'edit-comment', h: Highlight): void
  (e: 'save-comment', h: Highlight, comment: string): void
  (e: 'cancel-comment'): void
  (e: 'edit-forms', h: Highlight): void
  (e: 'save-forms', h: Highlight, forms: string[]): void
  (e: 'cancel-forms'): void
  (e: 'delete-highlight', h: Highlight): void
  (e: 'repair-highlight', h?: Highlight): void
  (e: 'open-note', h?: Highlight, evt?: MouseEvent): void
  (e: 'close-active'): void
  (e: 'bookmark'): void
  (e: 'go-bookmark', b: Bookmark, fromPanel: boolean): void
  (e: 'remove-bookmark', b: Bookmark): void
  (e: 'ink', on: boolean): void
  (e: 'zoom', way: 'in' | 'out'): void
  (e: 'zoom-menu', at: { x: number; y: number }, steps: boolean): void
  (e: 'ink-tool', tool: InkToolName): void
  (e: 'ink-color', color: InkColor): void
  (e: 'ink-thickness', at: { x: number; y: number }): void
  (e: 'ink-finger', on: boolean): void
  (e: 'ink-undo'): void
  (e: 'ink-redo'): void
}>()

const onZoomMenu = (at: { x: number; y: number }, steps: boolean) => emit('zoom-menu', at, steps)

const panelTabs = [
  { id: 'contents', label: t('streamC.437aea62a5bd6ad4'), icon: 'list-tree' },
  { id: 'search', label: t('settings.metadata.49c266baaaa70981'), icon: 'search' },
  {
    id: 'highlights',
    label: t('settings.components.reader.BookNotesSettings.highlights.6e517828'),
    icon: 'highlighter',
  },
  { id: 'bookmarks', label: t('streamC.96316f0f6404dbe1'), icon: 'bookmark' },
]

/** The words or highlight the bar is about, for a link. */
const target = () => props.model.active ?? props.model.selection ?? undefined
const quoteTarget = () => {
  const t = props.model.active ?? props.model.selection
  return { cfi: t.cfi, label: t.label, text: t.text }
}

// Scripts to run on the words: the book menu — the ones chosen in the settings, then those whose
// header says `@book` — offered first, and any other picked from a list.
// Asked for each time: switching scripts off and on makes a new service under an open book.
const scriptList = computed(() => ScriptService.getInstance().scriptList.value)
const hasScripts = computed(() => scriptList.value.length > 0)
const selectedScripts = settingsSlice(
  (config) => readerSettingsFrom(config.reader).selectionScripts
)
const pinnedScripts = computed(() => bookMenu(scriptList.value, selectedScripts.value))

const onColor = (color: HighlightColor) => {
  if (props.model.active) emit('recolor', props.model.active, color)
  else emit('highlight', color)
}

const onComment = () => {
  if (props.model.active) emit('edit-comment', props.model.active)
  else emit('comment')
}

/** The search's whole list, in the panel. */
const openSearchList = () => {
  emit('panel-tab', 'search')
  emit('panel', true)
}

const layout = ref<HTMLElement>()
const { style: panelStyle, divider } = usePanelResize(layout, PANEL_WIDTH_KEY, 21)
const stage = ref<HTMLElement>()
const noteStage = ref<HTMLElement>()

onMounted(() => {
  if (stage.value) emit('stage', stage.value)
})

/** A narrow tab shows the panel over the page; picking a chapter there gets it out of the way. */
const narrow = () => (stage.value?.closest('.abele-book-reader')?.clientWidth ?? 0) <= 640
const onPick = (entry: TocEntry) => emit('go', entry.href, narrow())

const noteTitle = computed(() => {
  switch (props.model.footnote?.type) {
    case 'endnote':
      return t('streamC.150c8fdadd594120')
    case 'definition':
      return t('streamC.9813fafb098c2180')
    case 'biblioentry':
      return t('streamC.71bf90935fc231d2')
    default:
      return t('streamC.d8da2c49df39d91d')
  }
})

// On a phone the panel's tabs are one row that scrolls sideways: the one showing is brought into
// view, so a list opened from the menu or by a test is not named by a tab off the edge.
const panelHead = ref<HTMLElement>()
const revealTab = (head: HTMLElement) => {
  const tab = head.querySelector<HTMLElement>('.abele-tabs__tab_active')
  const strip = tab?.parentElement
  if (!tab || !strip || strip.scrollWidth <= strip.clientWidth) return
  const t = tab.getBoundingClientRect()
  const box = strip.getBoundingClientRect()
  const pad = parseFloat(getComputedStyle(strip).paddingInlineEnd) || 0
  if (t.left < box.left + pad) strip.scrollLeft -= box.left + pad - t.left
  else if (t.right > box.right - pad) strip.scrollLeft += t.right - (box.right - pad)
}
watch(
  () => [props.model.panel, props.model.panelTab, panelHead.value] as const,
  ([open, , head]) => {
    // Once laid out: measured as it is first drawn, the strip was not yet as wide as it ends up.
    if (open && head) head.win.requestAnimationFrame(() => revealTab(head))
  },
  { flush: 'post' }
)

// The note's engine element, placed in the dialog once the dialog is there. It has to be in the
// page before it loads: a frame outside the document never loads, and one moved reloads.
watch(
  () => [props.model.footnote?.view, noteStage.value] as const,
  ([view, holder]) => {
    if (view && holder && view.parentElement !== holder) holder.replaceChildren(view)
  },
  { flush: 'post' }
)
</script>

<style lang="scss">
.workspace-leaf-content .view-content.abele-book {
  padding: 0;
  overflow: hidden;
  position: relative;
}

// On a phone Obsidian's navigation bar floats over the bottom of the tab; the reader keeps clear
// of it by the spacing Obsidian gives its own views. The top needs nothing: the tab already
// starts below the header, and taking the header's height off again is what left a band the
// height of a thumb above the text.
.is-phone .workspace-leaf-content .view-content.abele-book {
  box-sizing: border-box;
  padding-bottom: var(--view-bottom-spacing, 0);
  background-color: var(--background-primary);
}

.is-phone .abele-book-reader__stage {
  overflow: hidden;
}

// Keep the book's words from showing through either phone chrome surface.
.is-phone .workspace-leaf-content[data-type='abele-book'] > .view-header,
.is-phone .abele-book-reader__foot {
  background-color: var(--background-primary);
}

.abele-book__mount {
  height: 100%;
}

.abele-book-reader {
  position: relative;
  display: flex;
  height: 100%;
  container-type: inline-size;

  &__main {
    position: relative;
    display: flex;
    flex-direction: column;
    flex: 1 1 auto;
    min-width: 0;
  }

  &__page {
    position: relative;
    display: flex;
    flex-direction: column;
    flex: 1 1 auto;
    min-height: 0;
  }

  &__stage {
    flex: 1 1 auto;
    min-height: 0;
  }

  /* The row under the page: as tall whatever it holds, so swapping what it holds moves no
     line of the page. On the desktop Obsidian's status bar floats over its bottom right. */
  &__foot {
    display: flex;
    flex: 0 0 auto;
    box-sizing: content-box;
    height: var(--abele-book-foot, 2.75rem);
  }

  &__foot > * {
    flex: 1 1 auto;
    min-width: 0;
    box-sizing: border-box;
    height: 100%;
  }

  &__message {
    position: absolute;
    inset: 0;
    padding: var(--size-4-8) var(--size-4-4);
    color: var(--text-muted);
    text-align: center;
    background-color: var(--background-primary);
  }

  &__panel {
    position: relative;
    display: flex;
    flex-direction: column;
    flex: 0 0 auto;
    width: var(--abele-panel-width);
    min-width: 12em;
    max-width: 100%;
    border-inline-end: 1px solid var(--background-modifier-border);
    background-color: var(--background-primary);
  }

  &__backdrop {
    display: none;
  }

  &__panel-tabs {
    display: flex;
    align-items: center;
    gap: var(--size-2-2);
    // Keep the focused glyph's paint inside the strip, including the last tab.
    padding-inline: var(--size-4-1);
    padding-inline-start: calc(var(--size-4-1) + var(--size-2-3) + var(--icon-size) * 2 / 24);
  }

  &__panel-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--size-4-2);
    // The first glyph's ink stands where the words of the rows under it start, inside their light.
    padding: var(--size-4-1) var(--size-4-2) var(--size-4-1) calc(var(--size-4-2) + var(--size-2-3));
    border-bottom: 1px solid var(--background-modifier-border);

    // The tabs scroll inside the drawer; their min-content width must not push the close
    // control off the drawer (and, on a phone, off the screen altogether).
    // Equal specificity to the phone tabs' no-shrink rule, which must yield here.
    .abele-tabs:not(.abele-tabs_vertical) {
      flex: 1 1 auto;
      min-width: 0;
    }

    > .abele-obsidian-icon {
      flex-shrink: 0;
    }
  }

  &__note {
    display: flex;
    flex-direction: column;
    gap: var(--size-4-3);
  }

  /* The text and layout settings scroll inside their tall dialog: the dialog is as tall as a
     dialog may be and clips, so a form that only grew had its last rows cut off on a phone,
     with nothing to scroll. */
  &__settings {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    // Room for the fields' focus rings at the edge of the scroll, without moving the rows.
    padding: var(--size-2-2);
    margin: calc(-1 * var(--size-2-2));
  }

  &__note-stage {
    height: min(22em, 50vh);
    border-radius: var(--radius-s);
    overflow: hidden;
  }

  &__note-stage > * {
    display: block;
    width: 100%;
    height: 100%;
  }

  &__note-actions {
    display: flex;
    justify-content: flex-end;
  }
}

// A PDF: pages on a tinted ground, so a white page has an edge.
.abele-book-reader__stage:has(> .abele-book__engine_pdf) {
  background-color: var(--background-secondary);
}

.abele-book__engine_pdf::part(filter) {
  box-shadow: var(--shadow-s);
}

// A PDF in a dark theme, when asked: the page's light and dark swapped, its colours kept.
.abele-book__engine_dark-pages::part(filter) {
  filter: invert(1) hue-rotate(180deg);
}

// The canvases PDF.js measures text on, which it leaves in the app's own document.
.abele-book__pdf-hidden {
  position: absolute;
  inset: 0 auto auto 0;
  width: 0;
  height: 0;
  display: none;
}

// Obsidian's status bar floats over the bottom right of the workspace on the desktop.
body:not(.is-mobile) .abele-book-reader__foot {
  padding-bottom: var(--size-4-8);
}

.abele-book-reader__stage > .abele-book__engine {
  display: block;
  width: 100%;
  height: 100%;
}

// Zen mode (`src/reader/zen.ts`): the page takes the room of the header and the row under it,
// which lie over it when they show, so the page is laid out once as the mode is switched and
// never for a bar or a peek.
.abele-book_zen {
  position: relative;

  .abele-book-reader__foot {
    position: absolute;
    inset-inline: 0;
    bottom: 0;
    z-index: 3;
    background-color: var(--background-primary);
    border-top: var(--border-width) solid var(--background-modifier-border);
  }

  .abele-book-reader__foot_hidden {
    display: none;
  }

  // Over the top of the page, when at its foot it would cover the words it is for.
  .abele-book-reader__foot.abele-book-reader__foot_top {
    top: 0;
    bottom: auto;
    padding-bottom: 0;
    border-top: none;
    border-bottom: var(--border-width) solid var(--background-modifier-border);
  }
}

// A computer or a tablet: the header is out of the layout, and over the top of the page while
// it is peeked at. A strip at the top of the tab stands for it under the mouse.
body:not(.is-phone) .abele-book_zen {
  > .view-header {
    display: none;
  }

  &.abele-book_zen-peek > .view-header {
    display: flex;
    position: absolute;
    inset-inline: 0;
    top: 0;
    z-index: 3;
    background-color: var(--background-primary);
    border-bottom: var(--border-width) solid var(--background-modifier-border);
  }
}

.abele-book-zen-edge {
  display: none;
}

body:not(.is-mobile) .abele-book_zen > .abele-book-zen-edge {
  display: block;
  position: absolute;
  inset-inline: 0;
  top: 0;
  height: var(--size-4-3);
  z-index: 2;
}

// A phone: Obsidian's header and bar are hidden its own way (`zenChrome.ts`) and float over the
// page when shown; the page runs from the top of the screen to its bottom, clear of its insets.
.is-phone .mod-root .workspace-leaf-content.abele-book_zen .view-content.abele-book {
  margin-top: var(--safe-area-inset-top);
  padding-bottom: var(--safe-area-inset-bottom);
}

// Where Obsidian keeps them in the layout — its bar not floating — they are taken out of it.
.is-phone .abele-book_zen > .view-header {
  position: fixed;
  top: 0;
}

.is-phone:has(.mod-active > .abele-book_zen) .mobile-navbar {
  position: fixed;
}

// Keep the controls above the host bar, but carry their opaque backing all the way through
// the safe area. Moving only the row up leaves a strip of the full-height zen page exposed.
.is-phone .abele-book_zen {
  --abele-book-bottom-fill: var(--safe-area-inset-bottom, 0px);

  &.abele-book_zen-peek {
    --abele-book-bottom-fill: max(
      var(--view-bottom-spacing, 0px),
      var(--safe-area-inset-bottom, 0px)
    );
  }

  .abele-book-reader__foot:not(.abele-book-reader__foot_top) {
    bottom: calc(-1 * var(--safe-area-inset-bottom, 0px));
    padding-bottom: var(--abele-book-bottom-fill);
  }

  // Clip paint, not layout: showing chrome must not repaginate the book or move a selection.
  // A selection bar placed at the top keeps the bottom of the page available.
  .abele-book-reader__main:has(
      > .abele-book-reader__foot:not(.abele-book-reader__foot_hidden, .abele-book-reader__foot_top)
    )
    .abele-book-reader__stage {
    clip-path: inset(
      0 0
        calc(
          var(--abele-book-foot, 2.75rem) +
            var(--abele-book-bottom-fill) - var(--safe-area-inset-bottom, 0px) + var(--border-width)
        )
    );
  }
}

// E-ink: Obsidian's own header and bar come and go in one step too, over a book in zen mode.
body.abele-eink .abele-book_zen > .view-header,
body.abele-eink:has(.mod-active > .abele-book_zen) .mobile-navbar {
  transition: none;
}

// Too narrow to share, a phone or a split pane: the contents are a drawer over the page.
@container (max-width: 640px) {
  .abele-book-reader__panel {
    position: absolute;
    inset-block: 0;
    inset-inline-start: 0;
    z-index: 2;
    width: min(85%, 22em);
    min-width: 0;
    max-width: none;
    box-shadow: var(--shadow-l);
  }

  .abele-book-reader__backdrop {
    display: block;
    position: absolute;
    inset: 0;
    z-index: 1;
    background-color: var(--background-modifier-cover);
  }

  .abele-book-reader__chapter {
    display: none;
  }
}
// The phone panel fills the reader above the host's navbar, without a page strip beside it.
.is-phone .abele-book-reader__panel {
  width: 100%;
  box-shadow: none;
  border-inline-end: none;
}

.is-phone .abele-book-reader__backdrop {
  display: none;
}
</style>
