<template>
  <div
    ref="root"
    class="abele-word-page"
    :class="{ 'abele-word-page_read-only': !!model.readOnly }"
  >
    <!-- The ribbon, one row as in Google Docs: the paragraph's style, the marks, lists, a link,
         a picture, a paragraph more or less. It acts on the paragraph being written in. -->
    <div
      v-if="!model.readOnly"
      class="abele-word-page__ribbon"
      role="toolbar"
      :aria-label="t('streamC.cac2c644a64cd35a')"
      @mousedown="keepFocus"
    >
      <Dropdown
        class="abele-word-page__style"
        :model-value="current?.style ?? normalStyle?.id ?? ''"
        :options="styleOptions"
        :disabled="!writable"
        :aria-label="t('streamC.9aa08be49bddd559')"
        @update:model-value="setStyle"
      />
      <span class="abele-word-page__sep" aria-hidden="true" />
      <Icon
        v-for="mark in MARKS"
        :key="mark.mark"
        :icon="mark.icon"
        :tooltip="`${mark.label} (${mark.keys})`"
        :disabled="!writable"
        :active="!!current && markOn(mark.mark)"
        @click="toggleMark(mark.mark)"
      />
      <span class="abele-word-page__sep" aria-hidden="true" />
      <Icon
        icon="list"
        :tooltip="t('streamC.ce51b395cd6b5ece')"
        :disabled="!writable"
        :active="current?.list === 'bullet'"
        @click="setList('bullet')"
      />
      <Icon
        icon="list-ordered"
        :tooltip="t('streamC.cc62f6c7b2a82fd1')"
        :disabled="!writable"
        :active="current?.list === 'decimal'"
        @click="setList('decimal')"
      />
      <span class="abele-word-page__sep" aria-hidden="true" />
      <Icon
        icon="link"
        :tooltip="t('streamC.c54c33849e060a5e')"
        :disabled="!writable"
        @click="addLink"
      />
      <Icon
        icon="image-plus"
        :tooltip="t('streamC.b7971c1d0d2dfd5c')"
        :disabled="!current"
        @click="insertImage"
      />
      <span class="abele-word-page__sep" aria-hidden="true" />
      <Icon
        icon="between-horizontal-end"
        :tooltip="t('streamC.f26b3e14344d8155')"
        :disabled="!writable"
        @click="addBelow"
      />
      <Icon
        icon="trash-2"
        :tooltip="t('streamC.eedcdf69ed8fc8dc')"
        :disabled="!writable"
        @click="deleteCurrent"
      />
      <Icon
        icon="settings-2"
        :tooltip="t('streamC.5a2aea6905636d1d', { v1: String(controlsTitle) })"
        :disabled="!current"
        @click="advanced"
      />
    </div>

    <!-- The page on its grey field, as Word and Pages show it; the theme's own colours. -->
    <div class="abele-word-page__field" @mousedown.self="leave">
      <div class="abele-word-page__sheet" :style="{ zoom: zoom / 100 }">
        <template v-for="block in visibleBlocks" :key="`${block.kind}-${block.number}`">
          <figure
            v-if="block.kind === 'image'"
            class="abele-word-page__image"
            :tabindex="model.readOnly ? undefined : 0"
            :aria-label="t('streamC.44c605eae1fa159c', { v1: String(block.paragraph) })"
            @click="selectPicture(block.paragraph)"
            @keydown.enter.prevent="selectPicture(block.paragraph)"
            @keydown.space.prevent="selectPicture(block.paragraph)"
          >
            <img :src="block.src" :alt="block.alt" :width="block.width" :height="block.height" />
          </figure>
          <WordPageTable
            v-else-if="block.kind === 'table'"
            :table="block"
            :markers="markers"
            :editing="editing"
            :draft="draft"
            :caret="caret"
            :read-only="!!model.readOnly"
            @open="open"
            @keys="onKeys"
            @leave="leave"
            @input="draft = $event"
            @select="selection = $event"
            @picture="selectPicture"
          />
          <WordPageLine
            v-else
            :paragraph="block"
            :marker="markers.get(block.number)"
            :editing="editing === block.number"
            :draft="draft"
            :caret="caret"
            :read-only="!!model.readOnly"
            @open="open(block)"
            @keys="onKeys"
            @leave="leave"
            @input="draft = $event"
            @select="selection = $event"
          />
        </template>
      </div>
    </div>

    <!-- Enter was pressed and its paragraph is being saved: the letters typed meanwhile. -->
    <textarea
      v-if="coming?.wanted"
      ref="hold"
      :value="coming.text"
      class="abele-word-page__hold"
      rows="1"
      :aria-label="t('streamC.54c5c35aab75e0a4', { v1: String(coming.paragraph + 1) })"
      @input="coming.text = ($event.target as HTMLTextAreaElement).value"
      @keydown.esc.prevent="letGo"
      @blur="letGo"
    />

    <!-- Word's status bar: where you are, how long it is, whether it is saved; the zoom. -->
    <div class="abele-word-page__status" role="status">
      <span v-if="model.readOnly" class="abele-word-page__fact"
        >{{ t('streamC.23e26f57ea9c6824') }} {{ model.readOnly }}</span
      >
      <template v-else>
        <span v-if="current" class="abele-word-page__fact">{{
          t('streamC.6b59cb70d719a444', { v1: position, v2: paragraphs.length })
        }}</span>
        <span class="abele-word-page__fact">{{ t('streamC.words', { count: words }) }}</span>
        <span
          v-if="save.state !== 'idle'"
          class="abele-word-page__fact"
          :class="{ 'abele-word-page__fact_error': save.state === 'failed' }"
          >{{ saveText }}</span
        >
      </template>
      <span class="abele-word-page__zoom">
        <Icon
          icon="minus"
          size="xs"
          :tooltip="t('streamC.00417195b1e2d8d5')"
          :disabled="zoom <= 50"
          @click="zoomBy(-10)"
        />
        <span class="abele-word-page__zoom-value">{{ zoom }}%</span>
        <Icon
          icon="plus"
          size="xs"
          :tooltip="t('streamC.b05e2520a37fd560')"
          :disabled="zoom >= 200"
          @click="zoomBy(10)"
        />
      </span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { t } from '@/i18n'

import { Notice } from 'obsidian'
import { computed, nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { paragraphTextEdit } from './textEditor'
import { movedParagraphs } from './movedParagraphs'
import Dropdown from '@/components/obsidian/Dropdown.vue'
import Icon from '@/components/obsidian/Icon.vue'
import WordPageLine from './WordPageLine.vue'
import WordPageTable from './WordPageTable.vue'
import { pageControlsTitle } from './controlsTitle'
import {
  allParagraphs,
  markCovers,
  paragraphText,
  wordCount,
  type WordMark,
  type WordPageEdit,
  type WordPageModel,
  type WordPageParagraph,
  type WordSaveState,
} from './pageModel'

const props = withDefaults(
  defineProps<{
    model: WordPageModel
    save?: WordSaveState
    /** Where the edit this model comes from moved the paragraphs; told from the text without it. */
    moved?: (paragraph: number) => number | null
  }>(),
  { save: () => ({ state: 'idle' }), moved: undefined }
)

const emit = defineEmits<{
  /** One change to the document, as the document's own operations say it. */
  edit: [edit: WordPageEdit]
  /** Asked for a picture to put after a paragraph. */
  pickImage: [paragraph: number]
  /** Asked for an address for the selected words. */
  pickLink: [edit: Omit<WordPageEdit, 'url'>]
  /** The window of what the ribbon has no room for, about the paragraph or its picture. */
  advanced: [paragraph: number, picture: boolean]
  editorState: [open: boolean]
  context: [paragraph: number]
}>()

const MARKS: { mark: WordMark; icon: string; label: string; keys: string }[] = [
  { mark: 'bold', icon: 'bold', label: t('settings.reader.stroke.bold'), keys: 'Mod+B' },
  { mark: 'italic', icon: 'italic', label: t('streamC.9bf37cb58a694456'), keys: 'Mod+I' },
  { mark: 'underline', icon: 'underline', label: t('streamC.02f843261112c2d8'), keys: 'Mod+U' },
  {
    mark: 'strike',
    icon: 'strikethrough',
    label: t('streamC.9aabbcb2c18def7b'),
    keys: 'Mod+Shift+X',
  },
]

const paragraphs = computed(() => allParagraphs(props.model))
const words = computed(() => wordCount(props.model))
const rendered = ref(0)
let renderTimer: ReturnType<typeof window.setTimeout> | undefined
const visibleBlocks = computed(() => props.model.blocks.slice(0, rendered.value))
/** Yield between batches so opening a long page leaves room for input and scrolling. */
watch(
  () => props.model.blocks,
  (blocks, before) => {
    window.clearTimeout(renderTimer)
    // A page drawn to its end stays so when an edit adds to it: the caret may be going there.
    const whole = !!before?.length && rendered.value >= before.length
    const grown = whole ? Math.min(blocks.length - before.length, 100) : 0
    rendered.value = Math.min(blocks.length, Math.max(rendered.value + grown, 100))
    const append = () => {
      rendered.value = Math.min(blocks.length, rendered.value + 100)
      if (rendered.value < blocks.length) renderTimer = window.setTimeout(append, 0)
    }
    if (rendered.value < blocks.length) renderTimer = window.setTimeout(append, 0)
  },
  { immediate: true }
)
onBeforeUnmount(() => window.clearTimeout(renderTimer))

/** A bullet for each bulleted paragraph; a numbered one counts on from the one before it. */
const markers = computed(() => {
  const out = new Map<number, string>()
  let count = 0
  for (const p of paragraphs.value) {
    count = p.list === 'decimal' ? count + 1 : 0
    if (p.list === 'bullet') out.set(p.number, '•')
    else if (p.list === 'decimal') out.set(p.number, `${count}.`)
  }
  return out
})

const editing = ref<number | null>(null)
const selected = ref<number | null>(null)
const draft = ref('')
const baseline = ref('')
/** Where the caret stands when a paragraph opens; at its end when nothing says otherwise. */
const caret = ref<number>()
const pendingDrafts = reactive(new Map<number, string>())
/** The drafts handed over and not refused yet: what is typed next goes on from them. */
const underWay = new Set<number>()
/**
 * Paragraphs asked for and not in the document yet, in the order they were: the one each comes
 * after, and what was typed for it meanwhile, a line for every paragraph.
 */
interface ComingParagraph {
  paragraph: number
  /** Where in the paragraph it was asked for, to give the words back if it does not come. */
  offset: number
  text: string
  /** The caret still waits for it: nothing else was opened since. */
  wanted: boolean
  /** It is in the document, and the page was closing by then: only its words are still missing. */
  there?: boolean
}
const waiting = ref<ComingParagraph[]>([])
const coming = computed(() => waiting.value.at(-1))
const hold = ref<HTMLTextAreaElement>()
/** The page is being closed: what is typed for a paragraph still coming is told by `unsaved`. */
let closing = false
const letGo = () => {
  for (const one of waiting.value) one.wanted = false
}
watch(
  () => editing.value !== null || waiting.value.length > 0,
  (busy) => emit('editorState', busy)
)
/** A paragraph added or taken out moves the numbers after it, and what is kept by them. */
watch(paragraphs, (now, before) => {
  if (now.length === before.length) return
  const moved = props.moved ?? movedParagraphs(before, now)
  const drafts = new Map(pendingDrafts)
  pendingDrafts.clear()
  const sent = [...underWay]
  underWay.clear()
  for (const number of sent) {
    const to = moved(number)
    if (to !== null) underWay.add(to)
  }
  // The field left open is a draft too, and goes the way of the others when its place is gone.
  if (editing.value !== null && moved(editing.value) === null) {
    if (draft.value !== baseline.value) drafts.set(editing.value, draft.value)
    editing.value = null
  }
  for (const [number, text] of drafts) {
    const to = moved(number)
    const was = before.find((p) => p.number === number)
    if (to !== null) pendingDrafts.set(to, text)
    // Its paragraph was taken apart or away: the words are shown, never put into another one.
    else if (!was || text !== paragraphText(was))
      new Notice(t('streamC.7e1efe342c6d71de', { v1: text }), 0)
  }
  for (const place of [editing, selected])
    if (place.value !== null) place.value = moved(place.value)
  // Edits are saved in turn, so one paragraph more is the first of those waited for.
  const come =
    now.length === before.length + 1 ? waiting.value.find((one) => !one.there) : undefined
  for (const one of waiting.value) {
    const to = one === come ? null : moved(one.paragraph)
    if (to !== null) one.paragraph = to
  }
  if (come && closing) come.there = true
  else if (come) {
    waiting.value = waiting.value.filter((one) => one !== come)
    land(come)
  }
})
watch(
  () => props.save.state,
  (state) => {
    if (state === 'failed') {
      underWay.clear()
      giveBack()
    }
    if (
      state === 'failed' &&
      editing.value !== null &&
      (draft.value !== baseline.value || (caretIn() && !pendingDrafts.has(editing.value)))
    ) {
      // Someone is typing: the field stays, and what it held before counts as unsaved again.
      if (pendingDrafts.has(editing.value)) baseline.value = paragraphText(current.value)
    } else if (state === 'failed' && pendingDrafts.size) {
      const first = pendingDrafts.entries().next().value
      const p = first && paragraphs.value.find((p) => p.number === first[0])
      if (p) {
        caret.value = undefined
        editing.value = p.number
        selected.value = p.number
        draft.value = pendingDrafts.get(p.number)!
        baseline.value = paragraphText(p)
      }
    }
    if (state === 'saved') {
      for (const p of paragraphs.value)
        if (pendingDrafts.get(p.number) === paragraphText(p)) {
          pendingDrafts.delete(p.number)
          underWay.delete(p.number)
        }
    }
  }
)
const root = ref<HTMLElement>()
/** The caret stands in the open field: the next letter goes there. */
const caretIn = () => {
  const active = root.value?.ownerDocument.activeElement
  return active?.tagName === 'TEXTAREA' && root.value.contains(active)
}
const selection = ref<{ from: number; to: number }>({ from: 0, to: 0 })
/** The picture was chosen on the page, not the words of its paragraph. */
const pictureChosen = ref(false)
const current = computed(() => paragraphs.value.find((p) => p.number === selected.value) ?? null)
const writable = computed(() => !!current.value && !current.value.locked)
const controlsTitle = computed(() =>
  current.value
    ? pageControlsTitle(props.model, current.value.number, pictureChosen.value)
    : t('streamC.c3b03dd28595bab2')
)
const position = computed(() => paragraphs.value.findIndex((p) => p.number === selected.value) + 1)

const normalStyle = computed(() =>
  props.model.styles.find(
    (s) => s.id.toLowerCase() === 'normal' || s.name.toLowerCase() === 'normal'
  )
)
const styleOptions = computed(() => [
  ...(normalStyle.value
    ? []
    : [{ value: '', display: t('settings.components.reader.ReaderSettingsForm.normal.a7248eeb') }]),
  ...props.model.styles.map((s) => ({ value: s.id, display: s.name || s.id })),
])

const saveText = computed(() =>
  props.save.state === 'saving'
    ? t('streamC.23e39291d6135814')
    : props.save.state === 'saved'
      ? pendingDrafts.size
        ? t('streamC.a710c2b90913b537')
        : t('streamC.b5c120b316c237a0')
      : props.save.state === 'failed'
        ? t('streamC.7e1efe342c6d71de', { v1: String(props.save.reason) })
        : ''
)

/** The ribbon's presses leave the caret where it was. */
const keepFocus = (e: MouseEvent) => {
  if ((e.target as HTMLElement).closest('.clickable-icon')) e.preventDefault()
}

const base = (operation: WordPageEdit['operation']): WordPageEdit => ({
  operation,
  paragraph: selected.value ?? 0,
})

/** What was typed goes in as one replacement of the paragraph's text, before anything else. */
const flush = () => {
  const p = current.value
  if (editing.value === null || !p) return
  if (draft.value === baseline.value) {
    // Put back to what the document holds, it is no draft any more.
    if (draft.value === paragraphText(p)) pendingDrafts.delete(p.number)
    return
  }
  pendingDrafts.set(p.number, draft.value)
  underWay.add(p.number)
  emit('edit', paragraphTextEdit({ number: p.number, text: baseline.value }, draft.value))
  baseline.value = draft.value
}

const open = (p: WordPageParagraph, at?: number) => {
  if (props.model.readOnly || p.locked) return
  letGo()
  caret.value = at
  if (editing.value !== null && editing.value !== p.number) flush()
  editing.value = p.number
  selected.value = p.number
  pictureChosen.value = false
  emit('context', p.number)
  draft.value = pendingDrafts.get(p.number) ?? paragraphText(p)
  baseline.value = underWay.has(p.number) ? draft.value : paragraphText(p)
  const stands = at ?? draft.value.length
  selection.value = { from: stands, to: stands }
}

/** Asks for a paragraph after one, and holds what is typed until it is there. */
const ask = (edit: WordPageEdit, offset: number, text = '', wanted = true) => {
  letGo()
  waiting.value.push({ paragraph: edit.paragraph, offset, text, wanted })
  emit('edit', edit)
  editing.value = null
  selected.value = null
  if (wanted) void nextTick(() => hold.value?.focus({ preventScroll: true }))
}

/** A paragraph waited for is there: it takes what was typed for it, and the caret. */
const land = ({ paragraph, text, wanted }: ComingParagraph) => {
  const p = paragraphs.value.find((p) => p.number === paragraph + 1)
  if (!p || p.locked) {
    if (text) new Notice(t('streamC.7e1efe342c6d71de', { v1: text }), 0)
    return
  }
  const [line, ...rest] = text.split('\n')
  if (wanted) {
    open(p, line.length)
    draft.value = line + draft.value
    if (rest.length) flush()
  } else if (line) {
    const held = paragraphText(p)
    pendingDrafts.set(p.number, line + held)
    underWay.add(p.number)
    emit('edit', paragraphTextEdit({ number: p.number, text: held }, line + held))
  }
  if (rest.length)
    ask(
      { operation: 'paragraph_split', paragraph: p.number, offset: line.length },
      line.length,
      rest.join('\n'),
      wanted
    )
}

/** The paragraphs waited for are not coming: their words go back to where Enter was pressed. */
const giveBack = () => {
  for (const { paragraph, offset, text, wanted } of waiting.value.splice(0)) {
    const p = paragraphs.value.find((p) => p.number === paragraph)
    if (!p) {
      if (text) new Notice(t('streamC.7e1efe342c6d71de', { v1: text }), 0)
      continue
    }
    if (text) {
      const held = pendingDrafts.get(paragraph) ?? paragraphText(p)
      const words = text.replace(/\n/g, ' ')
      pendingDrafts.set(paragraph, held.slice(0, offset) + words + held.slice(offset))
    } else if (wanted && !pendingDrafts.size) open(p, offset)
  }
}

const leave = () => {
  flush()
  editing.value = null
}

const selectPicture = (number: number) => {
  if (props.model.readOnly) return
  const p = paragraphs.value.find((p) => p.number === number)
  if (!p) return
  leave()
  letGo()
  selected.value = number
  pictureChosen.value = true
  draft.value = paragraphText(p)
  baseline.value = draft.value
  selection.value = { from: 0, to: 0 }
  emit('context', number)
}

const range = () =>
  selection.value.to > selection.value.from ? selection.value : { from: 0, to: draft.value.length }

const markOn = (mark: WordMark) => {
  const { from, to } = range()
  return !!current.value && markCovers(current.value, mark, from, to)
}

const toggleMark = (mark: WordMark) => {
  if (!writable.value) return
  flush()
  const { from, to } = range()
  emit('edit', { ...base('format'), format: mark, from, to, enabled: !markOn(mark) })
}

const setStyle = (style: string) => {
  if (!writable.value) return
  flush()
  emit('edit', { ...base('style'), style_id: style })
}

const setList = (list: 'bullet' | 'decimal') => {
  if (!current.value || !writable.value) return
  flush()
  emit('edit', { ...base('list'), list: current.value.list === list ? 'none' : list })
}

const addLink = () => {
  if (!writable.value) return
  flush()
  const { from, to } = range()
  emit('pickLink', { ...base('link'), from, to })
  editing.value = null
}

const insertImage = () => {
  if (!current.value) return
  flush()
  emit('pickImage', current.value.number)
  editing.value = null
}

const advanced = () => {
  if (!current.value) return
  flush()
  emit('advanced', current.value.number, pictureChosen.value)
  editing.value = null
}

const addBelow = () => {
  if (!writable.value) return
  flush()
  ask({ ...base('paragraph_add'), text: '' }, draft.value.length)
}

const deleteCurrent = () => {
  if (!writable.value) return
  pendingDrafts.delete(selected.value!)
  emit('edit', base('paragraph_delete'))
  editing.value = null
  selected.value = null
}

/** Keys as Word has them: Enter splits, Backspace on an empty paragraph removes it, Esc leaves. */
const onKeys = (e: KeyboardEvent) => {
  const mod = e.metaKey || e.ctrlKey
  if (e.key === 'Escape') {
    e.preventDefault()
    leave()
  } else if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault()
    flush()
    const offset = selection.value.from
    ask({ ...base('paragraph_split'), offset }, offset)
  } else if (e.key === 'Backspace' && draft.value === '' && current.value) {
    e.preventDefault()
    deleteCurrent()
  } else if (mod && !e.shiftKey && ['b', 'i', 'u'].includes(e.key.toLowerCase())) {
    e.preventDefault()
    toggleMark(({ b: 'bold', i: 'italic', u: 'underline' } as const)[e.key.toLowerCase() as 'b'])
  } else if (mod && e.shiftKey && e.key.toLowerCase() === 'x') {
    e.preventDefault()
    toggleMark('strike')
  }
}

const zoom = ref(100)
const zoomBy = (by: number) => (zoom.value = Math.min(200, Math.max(50, zoom.value + by)))

/** What was typed and is not in the document, as edits that would put it there. */
const unsaved = (): WordPageEdit[] => [
  ...paragraphs.value.flatMap((p) => {
    const text = pendingDrafts.get(p.number)
    const held = paragraphText(p)
    return text === undefined || text === held
      ? []
      : [paragraphTextEdit({ number: p.number, text: held }, text)]
  }),
  // From the end of the document, so the numbers of the others hold while each is written.
  ...[...waiting.value]
    .sort((a, b) => b.paragraph - a.paragraph)
    .flatMap(({ paragraph, text }) =>
      text.split('\n').flatMap((line, i, lines): WordPageEdit[] => {
        const number = paragraph + 1 + i
        const write: WordPageEdit[] = line
          ? [{ operation: 'insert', paragraph: number, offset: 0, text: line }]
          : []
        return i < lines.length - 1
          ? [...write, { operation: 'paragraph_split', paragraph: number, offset: line.length }]
          : write
      })
    ),
]

/** The page is going: the open field is handed over, and nothing opens after it. */
const close = () => {
  closing = true
  leave()
  letGo()
}

defineExpose({ open, leave: close, unsaved })
</script>

<style lang="scss">
.abele-word-page {
  position: relative;
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
}

// Holds the caret for the moment a new paragraph takes to be saved; there is nothing to see.
.abele-word-page__hold {
  position: absolute;
  inset-block-start: 0;
  inset-inline-start: 0;
  width: 1px;
  height: 1px;
  min-height: 0;
  padding: 0;
  border: none;
  opacity: 0;
  pointer-events: none;
  resize: none;
}

.abele-word-page__ribbon {
  display: flex;
  align-items: center;
  gap: var(--size-2-2);
  padding: var(--size-2-3) var(--size-4-3);
  border-bottom: 1px solid var(--background-modifier-border);
  background-color: var(--background-primary);
  overflow-x: auto;
  scrollbar-width: none;
  flex: none;
}

.abele-word-page__style {
  flex: none;
  width: 10em;
}

.abele-word-page__sep {
  flex: none;
  align-self: stretch;
  width: 1px;
  margin-inline: var(--size-2-2);
  background-color: var(--background-modifier-border);
}

.abele-word-page__field {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  padding: var(--size-4-8) var(--size-4-4);
  background-color: var(--background-secondary);
}

.abele-word-page__sheet {
  box-sizing: border-box;
  max-width: 50em;
  min-height: 60em;
  margin-inline: auto;
  padding: var(--size-4-16) var(--size-4-12);
  background-color: var(--background-primary);
  border: 1px solid var(--background-modifier-border);
  border-radius: var(--radius-s);
  box-shadow: var(--shadow-s);
  font-family: var(--font-text);
  font-size: var(--font-text-size);
  line-height: var(--line-height-normal);
  color: var(--text-normal);
}

.abele-word-page__image {
  margin: var(--size-4-3) 0;

  img {
    max-width: 100%;
    height: auto;
  }
}

.abele-word-page__table {
  width: 100%;
  margin: var(--size-4-3) 0;
  border-collapse: collapse;

  td {
    padding: var(--size-2-2) var(--size-2-3);
    border: 1px solid var(--background-modifier-border);
    vertical-align: top;
  }
}

.abele-word-page__status {
  display: flex;
  align-items: center;
  gap: var(--size-4-3);
  padding: var(--size-2-2) var(--size-4-3);
  border-top: 1px solid var(--background-modifier-border);
  color: var(--text-muted);
  font-size: var(--font-ui-smaller);
  font-variant-numeric: tabular-nums;
  flex: none;
}

.abele-word-page__fact_error {
  color: var(--text-error);
}

.abele-word-page__zoom {
  display: flex;
  align-items: center;
  gap: var(--size-2-1);
  margin-inline-start: auto;
}

.abele-word-page__zoom-value {
  min-width: 3em;
  text-align: center;
}

// A phone: the page is the screen's width, the zoom has no place.
.is-phone {
  .abele-word-page__field {
    padding: 0;
  }

  // Obsidian's bar floats over a phone's last inches: the status row stood behind it, unread.
  // It heads the page instead, and the page scrolls to the screen's foot, its last line clear.
  .abele-word-page__status {
    order: -1;
    border-top: none;
    border-bottom: 1px solid var(--background-modifier-border);
  }

  .abele-word-page__sheet {
    min-height: 100%;
    padding: var(--size-4-4);
    padding-block-end: calc(var(--size-4-4) + var(--view-bottom-spacing, 0px));
    border: none;
    border-radius: 0;
    box-shadow: none;
  }

  .abele-word-page__zoom {
    display: none;
  }
}
</style>
