<template>
  <div class="abele-property-files" :class="{ 'abele-property-files_list': multiple }">
    <Card
      v-for="(entry, index) in cards"
      :key="entry.key"
      :title="entry.title"
      :icon="entry.icon"
      :thumbnail="thumbnails[entry.value]"
      clickable
      class="abele-property-files__card"
      @click="phone ? actionsMenu(index, entry, $event) : change(index)"
    >
      <!-- On a phone the cell is too narrow for a name and two glyphs a finger can hit: the
           card is the name, and a tap offers what the glyphs do. -->
      <template v-if="!phone" #actions>
        <Icon
          v-if="entry.openable"
          icon="arrow-up-right"
          :tooltip="t('screens.propertyFile.open')"
          class="abele-property-files__open"
          @click="open(entry)"
        />
        <Icon
          icon="x"
          :tooltip="t('screens.propertyFile.remove')"
          class="abele-property-files__remove"
          @click="remove(index)"
        />
      </template>
    </Card>
    <!-- Quiet words where the value would be, as Obsidian's own "Empty", not a filled button. -->
    <button
      v-if="multiple || cards.length === 0"
      type="button"
      class="abele-property-files__add"
      :aria-label="
        imagesOnly ? t('screens.propertyFile.pickPicture') : t('screens.propertyFile.pickFile')
      "
      @click="add"
    >
      {{
        cards.length
          ? t('screens.propertyFile.addFile')
          : imagesOnly
            ? t('screens.propertyFile.choosePicture')
            : multiple
              ? t('screens.propertyFile.addFile')
              : t('screens.propertyFile.chooseFile')
      }}
    </button>
  </div>
</template>

<script setup lang="ts">
import { t } from '@/i18n'
import { openExternal } from '@/helpers/openExternal'
/**
 * A File, Files or cover property drawn as cards: the file's name, what kind it is, and its picture
 * where it has one. Pressing a card picks another file in its place; the arrow opens it, the cross
 * takes it out. Every change goes back as the property's value — a link, or a list of links.
 */
import { computed, nextTick, onUnmounted, reactive, watch } from 'vue'
import { Menu, Platform, type TFile } from 'obsidian'
import Card from '../obsidian/Card.vue'
import Icon from '../obsidian/Icon.vue'
import { GlobalStore } from '@/stores/GlobalStore'
import { coverLink, isExternalSource, isHttpUrl, resolveVaultFile } from '@/helpers/resourceUrl'
import { pickAnyFile } from '@/helpers/suggesters/VaultFilePicker'
import { KIND_ICONS, fileKind, linkTarget, withEntry, withoutEntry } from '@/properties/values'
import { thumbnailOf } from '@/properties/thumbnails'

const props = defineProps<{
  entries: string[]
  sourcePath: string
  /** A list of files rather than one. */
  multiple?: boolean
  /** Only pictures are offered: a cover. */
  imagesOnly?: boolean
}>()

const emit = defineEmits<{
  (e: 'change', entries: string[]): void
}>()

const app = GlobalStore.getInstance().app

interface Entry {
  key: string
  value: string
  title: string
  icon: string
  file: TFile | null
  url: string | null
  openable: boolean
}

const cards = computed<Entry[]>(() => {
  const occurrences = new Map<string, number>()
  return props.entries.map((value) => {
    const occurrence = occurrences.get(value) ?? 0
    occurrences.set(value, occurrence + 1)
    const key = `${occurrence}:${value}`
    const cover = props.imagesOnly ? coverLink(value) : null
    const target = cover && isHttpUrl(cover) ? cover : (linkTarget(value) ?? value)
    if (isExternalSource(target))
      return { key, value, title: target, icon: 'link', file: null, url: target, openable: true }
    const file = resolveVaultFile(target, props.sourcePath)
    if (!file)
      return { key, value, title: target, icon: 'file-question', file, url: null, openable: false }
    const kind = fileKind(file.extension)
    return {
      key,
      value,
      title: kind === 'note' ? file.basename : file.name,
      icon: KIND_ICONS[kind],
      file,
      url: null,
      openable: true,
    }
  })
})

const thumbnails = reactive<Record<string, string | undefined>>({})

interface ThumbnailHold {
  release?: () => void
}

interface CardThumbnail {
  displayed?: ThumbnailHold
  pending?: ThumbnailHold
}

const holds = new Map<string, CardThumbnail>()

watch(
  cards,
  (list) => {
    const remaining = new Set<string>()
    for (const { value, url, file } of list) {
      if (remaining.has(value)) continue
      remaining.add(value)
      const card = holds.get(value) ?? {}
      holds.set(value, card)
      const previous = card.pending
      const pending: ThumbnailHold = {}
      card.pending = pending
      const picture = file
        ? thumbnailOf(app, file, (release) => {
            pending.release = release
          })
        : Promise.resolve(url)
      previous?.release?.()
      void picture.then((src) => {
        if (holds.get(value) !== card || card.pending !== pending) return
        const displayed = card.displayed
        thumbnails[value] = src ?? undefined
        card.displayed = pending
        card.pending = undefined
        if (displayed?.release) void nextTick(displayed.release)
      })
    }
    for (const [value, card] of holds) {
      if (remaining.has(value)) continue
      holds.delete(value)
      delete thumbnails[value]
      card.pending?.release?.()
      if (card.displayed?.release) void nextTick(card.displayed.release)
    }
  },
  { immediate: true }
)

onUnmounted(() => {
  for (const card of holds.values()) {
    card.pending?.release?.()
    card.displayed?.release?.()
  }
  holds.clear()
})

const accepts = (file: TFile) => !props.imagesOnly || fileKind(file.extension) === 'image'

/** A link to the file the way a property keeps one: a wikilink, so a move updates it. */
const linkTo = (file: TFile) =>
  `[[${app.metadataCache.fileToLinktext(file, props.sourcePath, true)}]]`

const pick = () => pickAnyFile(app, accepts)

const phone = Platform.isPhone

function actionsMenu(index: number, entry: Entry, event: MouseEvent | KeyboardEvent) {
  const menu = new Menu()
  if (entry.openable)
    menu.addItem((item) =>
      item
        .setTitle(t('screens.propertyFile.open'))
        .setIcon('arrow-up-right')
        .onClick(() => void open(entry))
    )
  menu.addItem((item) =>
    item
      .setTitle(
        props.imagesOnly
          ? t('screens.propertyFile.anotherPicture')
          : t('screens.propertyFile.anotherFile')
      )
      .setIcon('replace')
      .onClick(() => void change(index))
  )
  menu.addItem((item) =>
    item
      .setTitle(t('screens.propertyFile.remove'))
      .setIcon('x')
      .setWarning(true)
      .onClick(() => remove(index))
  )
  if ('clientX' in event) menu.showAtMouseEvent(event)
  else {
    const r = (event.target as HTMLElement).getBoundingClientRect()
    menu.showAtPosition({ x: r.left, y: r.bottom }, (event.target as HTMLElement)?.ownerDocument)
  }
}

async function change(index: number) {
  const file = await pick()
  if (!file) return
  const next = [...props.entries]
  next[index] = linkTo(file)
  emit('change', next)
}

async function add() {
  const file = await pick()
  if (!file) return
  emit('change', props.multiple ? withEntry(props.entries, linkTo(file)) : [linkTo(file)])
}

function remove(index: number) {
  emit('change', withoutEntry(props.entries, index))
}

function open(entry: Entry) {
  if (entry.url) openExternal(entry.url)
  else if (entry.file) void app.workspace.getLeaf(false).openFile(entry.file)
}
</script>

<style lang="scss">
// The value cell of a property row is a flex row; the cards take all of it.
.abele-property-widget {
  flex: 1 1 auto;
  min-width: 0;
}

.abele-property-files {
  display: flex;
  flex-direction: column;
  gap: var(--size-4-1);
  width: 100%;
  padding: var(--size-4-1) 0;
  container-type: inline-size;
}

// A file in a property reads as a link does in Obsidian's own property values: one quiet line,
// no box around it. A picture is a small square at the start of the line in place of the icon,
// the open and remove glyphs come under the pointer. A boxed card with the picture pinned to its
// corner looked like a pasted-in widget.
.abele-property-files .abele-property-files__card {
  position: relative;
  min-height: 0;
  padding: var(--size-2-1) var(--size-2-3);
  margin-inline: calc(-1 * var(--size-2-3));
  border: none;
  border-radius: var(--radius-s);
  background: none;
  box-shadow: none;

  &:hover {
    background-color: var(--background-modifier-hover);
  }

  .abele-card__head {
    flex-wrap: nowrap;
    align-items: center;
  }

  .abele-card__title {
    flex: 1 1 auto;
    flex-wrap: nowrap;
    align-items: center;
    min-width: 0;
  }

  .abele-card__name {
    min-width: 0;
    overflow: hidden;
    font-size: var(--metadata-input-font-size, var(--font-ui-small));
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  &.abele-card_thumbed {
    padding-inline-start: calc(var(--size-2-3) + var(--size-4-6) + var(--size-4-2));

    .abele-card__icon {
      display: none;
    }

    > .abele-card__thumbnail {
      position: absolute;
      top: 50%;
      inset-inline-start: var(--size-2-3);
      width: var(--size-4-6);
      height: var(--size-4-6);
      transform: translateY(-50%);
      border-radius: var(--radius-s);
      object-fit: cover;
    }
  }

  .abele-card__actions {
    flex: 0 0 auto;
    visibility: hidden;
  }

  &:hover .abele-card__actions,
  &:focus-within .abele-card__actions {
    visibility: visible;
  }
}

.abele-property-files .abele-property-files__add {
  align-self: flex-start;
  height: auto;
  padding: 0;
  border: none;
  background: none;
  box-shadow: none;
  color: var(--text-faint);
  font-size: var(--metadata-input-font-size, var(--font-small));
  font-weight: var(--font-normal);
  cursor: var(--cursor);

  &:hover,
  &:focus-visible {
    color: var(--text-muted);
    background: none;
  }
}
</style>
