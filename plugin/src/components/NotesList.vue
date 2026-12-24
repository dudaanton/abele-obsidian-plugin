<template>
  <div class="abele-notes-list" data-abele-anchor="section:backlinks">
    <ListSectionHeader
      class-prefix="abele-notes-list"
      :text="t('screens.backlinks.title')"
      :count="notes.length"
      :fold="fold"
      :search="search"
      :search-tooltip="t('screens.backlinks.searchTip')"
      :placeholder="t('screens.backlinks.search')"
    >
      <!-- The order as a glyph, as in the chat history; the words are in its menu. -->
      <template #actions>
        <Icon
          icon="arrow-down-wide-narrow"
          class="abele-notes-list__order"
          aria-haspopup="menu"
          :label="
            sortBy === 'created' ? t('screens.backlinks.newest') : t('screens.backlinks.changed')
          "
          @click="orderMenu"
        />
      </template>
    </ListSectionHeader>
    <template v-if="!fold.collapsed.value">
      <div ref="itemsEl" class="abele-notes-list__notes">
        <Card
          v-for="note in visible"
          :key="note.filePath"
          :data-abele-anchor="'note:' + note.filePath"
          class="abele-notes-list__item"
          :title="note.name"
          :description="note.description ?? undefined"
          :thumbnail="thumbnailOf(note)"
          :meta="metaOf(note)"
          clamp-description
          clickable
          @click="openNote(note)"
        />
        <div v-if="hasMore" ref="sentinel" class="abele-notes-list__sentinel" />
      </div>
      <div v-if="!sortedNotes.length" class="abele-notes-list__no-notes">
        {{ props.notes.length ? t('area.nothingMatchesTheSearch') : t('screens.backlinks.none') }}
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { t } from '@/i18n'
import { computed, ref, watch } from 'vue'
import { Note } from '@/entities/Note'
import { openFile } from '@/helpers/vaultUtils'
import { compactDate } from '@/helpers/datesHelper'
import { resourceUrl } from '@/helpers/resourceUrl'
import Card from './obsidian/Card.vue'
import Icon from './obsidian/Icon.vue'
import { Menu } from 'obsidian'
import ListSectionHeader from './obsidian/ListSectionHeader.vue'
import { useFooterFold } from '@/composables/useFooterFold'
import { usePagedList } from '@/composables/usePagedList'
import { useFooterPages } from '@/composables/useFooterView'
import { noteSearch, useListSearch } from '@/composables/useListSearch'
import { useSearchHighlight } from '@/composables/useSearchHighlight'

/**
 * Larger than the other footer lists: a row here is a card of plain text — a title, a
 * clamped description, two dates and at most one lazily loaded picture — with no markdown
 * rendering, so it costs a fraction of a log or a task.
 */
const PAGE_SIZE = 50

const props = defineProps<{
  notes: Note[]
}>()

const fold = useFooterFold('backlinks')

type SortBy = 'created' | 'updated'
const sortBy = ref<SortBy>('created')

const search = useListSearch(() => props.notes, noteSearch)

const itemsEl = ref<HTMLElement | null>(null)
useSearchHighlight(itemsEl, search.terms)

const sortedNotes = computed(() => {
  return [...search.results.value].sort((a, b) => {
    if (sortBy.value === 'updated') {
      const aDate = a.updatedAt ?? a.createdAt
      const bDate = b.updatedAt ?? b.createdAt
      return (bDate?.unix() ?? 0) - (aDate?.unix() ?? 0)
    }
    return (b.createdAt?.unix() ?? 0) - (a.createdAt?.unix() ?? 0)
  })
})

const { visible, hasMore, sentinel, reset, followSearch } = usePagedList(
  () => sortedNotes.value,
  PAGE_SIZE,
  useFooterPages('backlinks')
)

// A new query is a different list; closing the search gives back the pages drawn before it.
watch(search.terms, followSearch)

const ORDERS: { value: SortBy; title: string }[] = [
  { value: 'created', title: t('screens.backlinks.newest') },
  { value: 'updated', title: t('screens.backlinks.changed') },
]
function orderMenu(event: MouseEvent) {
  const menu = new Menu()
  for (const option of ORDERS)
    menu.addItem((item) =>
      item
        .setTitle(option.title)
        .setChecked(option.value === sortBy.value)
        .onClick(() => setSort(option.value))
    )
  menu.showAtMouseEvent(event)
}

function setSort(next: SortBy) {
  if (next === sortBy.value) return
  sortBy.value = next
  // A different sort is a different list; keeping the expanded window would strand the
  // reader in the middle of an order they never scrolled through.
  reset()
}

/**
 * The cover as a URL the card can load, looked up only for the cards on screen and resolved
 * from the note itself, the way its own link would be. One that names nothing in the vault
 * gets no picture rather than a broken one.
 */
function thumbnailOf(note: Note): string | undefined {
  return note.cover ? resourceUrl(note.cover, note.filePath) : undefined
}

/**
 * The created date, and the updated one when it is a different day — the day a note was
 * written is what orders the list, and an edit the same day says nothing new.
 */
function metaOf(note: Note): string[] {
  const meta: string[] = []
  if (note.createdAt) meta.push(compactDate(note.createdAt))
  if (note.updatedAt && !note.updatedAt.isSame(note.createdAt, 'day')) {
    meta.push(`updated ${compactDate(note.updatedAt)}`)
  }
  return meta
}

function openNote(note: Note) {
  void openFile(note.filePath)
}
</script>

<style lang="scss">
.abele-notes-list__header {
  display: flex;
  align-items: center;
  gap: calc(var(--p-spacing) / 2);
  font-weight: bold;
  margin-bottom: var(--p-spacing);
}

.abele-notes-list__sentinel {
  height: 1px;
}

/**
 * Flush with the note, like the chat cards: a card has a border of its own. Half the chats'
 * gap, because a backlink list runs long and every row of it is a card.
 */
.abele-notes-list__notes {
  display: flex;
  flex-direction: column;
  gap: calc(var(--p-spacing) / 2);
}

/** Tighter than the kit's card: this list is scanned rather than read, and runs long. */
.abele-notes-list__item.abele-card {
  padding-block: var(--size-4-2);
}

.abele-notes-list__no-notes {
  font-style: italic;
  color: var(--text-muted);
}
</style>
