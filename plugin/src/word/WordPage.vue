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
            @input="typed"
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
            @input="typed"
            @select="selection = $event"
          />
        </template>
      </div>
    </div>

    <!-- Enter was pressed and its paragraph is being saved: the letters typed meanwhile. -->
    <textarea
      v-if="coming"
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
    <div v-if="!printing" class="abele-word-page__status" role="status">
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
        <!-- Leaving the open field saves it, and the state changes under the press: the button
             stays as long as the file is another, and a mouse press leaves the field alone. -->
        <Button
          v-if="outdated"
          quiet
          :text="t('word.read-again')"
          :tooltip="t('word.read-again-hint')"
          @mousedown.prevent
          @click="emit('readAgain')"
        />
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
import { saidWords } from '@/i18n/saidWords'

import { Notice } from 'obsidian'
import { computed, inject, nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { PRINT_MODE } from '@/markdown/printMode'
import { paragraphTextEdit } from './textEditor'
import { movedParagraphs } from './movedParagraphs'
import { draftsLeft } from './draftsLeft'
import Button from '@/components/obsidian/Button.vue'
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
  type WordDraft,
  type WordMark,
  type WordPageEdit,
  type WordPageModel,
  type WordPageParagraph,
  type WordRange,
  type WordSaveState,
  type WordUnsaved,
} from './pageModel'

const props = withDefaults(
  defineProps<{
    model: WordPageModel
    save?: WordSaveState
    /** The file is not the one shown, and takes nothing more until it is read again. */
    outdated?: boolean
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
  /** The file changed on disk: asked for that version, with the words typed here in it. */
  readAgain: []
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
const printing = inject(PRINT_MODE, false)
const visibleBlocks = computed(() =>
  printing ? props.model.blocks : props.model.blocks.slice(0, rendered.value)
)
/** Yield between batches so opening a long page leaves room for input and scrolling. */
watch(
  () => props.model.blocks,
  (blocks, before) => {
    if (printing) return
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
const caret = ref<WordRange>()
/**
 * What was typed in the paragraphs that are not open and is not in the document yet. The words of
 * the open one are in its field alone: whatever lands or fails meanwhile is put into them there.
 */
const pendingDrafts = reactive(new Map<number, string>())
/** What each paragraph will hold once the edits handed over are saved; gone when they are, or fail. */
const sent = new Map<number, string>()
/**
 * Paragraphs asked for and not in the document yet, those of one paragraph in the order they will
 * stand: the one each comes after, and what was typed for it meanwhile, a line for every paragraph.
 */
interface ComingParagraph {
  paragraph: number
  /** Where it was asked for, in the paragraph's text as it is now being written. */
  offset: number
  text: string
  /** The caret waits for it: nothing else was opened since. */
  wanted: boolean
  /** An empty paragraph added after this one, not this one split. */
  added: boolean
  /** Its place among the edits handed over; 0 while it waits for one before it to land. */
  turn: number
  /** Where the split takes the paragraph's text: whole to one side, or apart. */
  cut: 'before' | 'inside' | 'after'
  /** The caret stands on the empty line before it: what is typed there is not after the split. */
  emptyBefore?: boolean
}
const waiting = ref<ComingParagraph[]>([])
let turns = 0
/** The one that holds the caret. */
const coming = computed(() => waiting.value.find((one) => one.wanted))
const hold = ref<HTMLTextAreaElement>()
/** The page is being closed: what is not saved by then is told by `unsaved`, not handed over. */
let closing = false
/** Where the caret stands in the letters typed for it; after them when there is no telling. */
const caretInHold = (one: ComingParagraph): WordRange => {
  const el = hold.value
  if (el?.value === one.text) return { from: el.selectionStart, to: el.selectionEnd }
  return caretAt(one.text.length)
}
const caretAt = (at: number): WordRange => ({ from: at, to: at })
const moveRange = ({ from, to }: WordRange, by: number): WordRange => ({
  from: Math.max(0, from + by),
  to: Math.max(0, to + by),
})
const letGo = () => {
  for (const one of waiting.value) one.wanted = false
}
const waitingOn = (number: number) => waiting.value.filter((one) => one.paragraph === number)
const notSaved = (text: string) => {
  if (text) new Notice(t('streamC.7e1efe342c6d71de', { v1: text }), 0)
}

const held = (number: number, list = paragraphs.value) => {
  const p = list.find((p) => p.number === number)
  return p ? paragraphText(p) : ''
}
/** A paragraph's text as it is being written, wherever that is kept. */
const written = (number: number, list = paragraphs.value) =>
  editing.value === number ? draft.value : (pendingDrafts.get(number) ?? held(number, list))
/** A paragraph's text once everything handed over is saved. */
const expected = (number: number) => sent.get(number) ?? held(number)

/** Changes the open field's text from here, and leaves the caret in the words it stands in. */
const rewrite = (text: string, at: number) => {
  draft.value = text
  caret.value = caretAt(at)
  selection.value = caretAt(at)
  void nextTick(() =>
    root.value
      ?.querySelector<HTMLTextAreaElement>('.abele-word-line__field')
      ?.setSelectionRange(at, at)
  )
}

/** Typing in the open field; the paragraphs asked for inside it keep their places in its words. */
const typed = (text: string) => {
  const was = draft.value
  const caretAt = selection.value.to
  const grown = text.length - was.length
  // The change ends at the caret, which tells apart letters that repeat.
  const limit = Math.min(was.length, text.length, Math.max(0, caretAt - Math.max(0, grown)))
  let from = 0
  while (from < limit && was[from] === text[from]) from++
  let end = was.length
  while (end > from && end + grown > from && was[end - 1] === text[end + grown - 1]) end--
  for (const one of editing.value === null ? [] : waitingOn(editing.value)) {
    // Words typed right at a split stay before it, unless all of the paragraph is after it.
    if (one.offset < from) continue
    if (one.offset === from && (end > from || one.cut === 'before')) continue
    one.offset = one.offset >= end ? one.offset + grown : end + grown
  }
  draft.value = text
}
watch(
  () => editing.value !== null || waiting.value.length > 0,
  (busy) => emit('editorState', busy)
)
/** A paragraph added or taken out moves the numbers after it, and what is kept by them. */
watch(paragraphs, (now, before) => {
  if (now.length === before.length) return
  const moved = props.moved ?? movedParagraphs(before, now)
  const come = now.length === before.length + 1 ? landed() : undefined
  const at = come?.paragraph
  const text = at === undefined ? '' : written(at, before)
  const wasSent = at === undefined ? undefined : sent.get(at)
  const isOpen = at !== undefined && editing.value === at
  if (at !== undefined) {
    // Known by the split itself, and put into its two paragraphs below.
    pendingDrafts.delete(at)
    sent.delete(at)
  }

  const drafts = new Map(pendingDrafts)
  pendingDrafts.clear()
  const handed = [...sent]
  sent.clear()
  for (const [number, words] of handed) {
    const to = moved(number)
    if (to !== null) sent.set(to, words)
  }
  // The field left open is a draft too, and goes the way of the others when its place is gone.
  if (!isOpen && editing.value !== null && moved(editing.value) === null) {
    if (draft.value !== baseline.value) drafts.set(editing.value, draft.value)
    editing.value = null
  }
  for (const [number, words] of drafts) {
    const to = moved(number)
    if (to !== null) pendingDrafts.set(to, words)
    // Its paragraph was taken apart or away: the words are shown, never put into another one.
    else if (words !== held(number, before)) notSaved(words)
  }
  if (!isOpen)
    for (const place of [editing, selected])
      if (place.value !== null) place.value = moved(place.value)
  const others = waiting.value.filter((one) => one.paragraph !== at)
  for (const one of others) {
    const to = moved(one.paragraph)
    if (to !== null) one.paragraph = to
    else {
      notSaved(one.text)
      waiting.value = waiting.value.filter((other) => other !== one)
    }
  }
  if (come) land(come, text, wasSent, isOpen)
})

/** The paragraph that has just come: edits are saved in turn, so the first one handed over. */
const landed = () => {
  const first = waiting.value
    .filter((one) => one.turn)
    .sort((a, b) => a.turn - b.turn)
    .at(0)
  // An edit of another kind made the page longer before it, somewhere else.
  return first && props.moved?.(first.paragraph + 1) !== first.paragraph + 1 ? first : undefined
}

watch(
  () => props.save.state,
  (state) => {
    if (state === 'failed') {
      sent.clear()
      // They are saved anew as they were asked for, each line a paragraph: see `unsaved`.
      if (closing) return
      // What the open field held before counts as unsaved again.
      if (editing.value !== null) baseline.value = held(editing.value)
      const back = giveBack()
      const typing = editing.value !== null && (draft.value !== baseline.value || caretIn())
      const first = back?.paragraph ?? pendingDrafts.keys().next().value
      const p = paragraphs.value.find((p) => p.number === first)
      // Someone is typing: the field stays.
      if (p && !typing) open(p, back?.at)
    }
    if (state === 'saved') {
      for (const p of paragraphs.value) {
        const text = paragraphText(p)
        if (sent.get(p.number) === text) sent.delete(p.number)
        if (!sent.has(p.number) && pendingDrafts.get(p.number) === text)
          pendingDrafts.delete(p.number)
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
const selection = ref<WordRange>({ from: 0, to: 0 })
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
        ? t('streamC.7e1efe342c6d71de', { v1: saidWords(props.save.reason) })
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
  const number = p.number
  if (draft.value === baseline.value) {
    // Put back to what the document holds, it is no draft any more.
    if (draft.value === paragraphText(p)) pendingDrafts.delete(number)
    else if (pendingDrafts.has(number)) pendingDrafts.set(number, draft.value)
    return
  }
  pendingDrafts.set(number, draft.value)
  if (takenApart(number)) return
  handOver(number, baseline.value, draft.value)
  baseline.value = draft.value
}

/** A split inside the paragraph is being saved: its words are handed over when both parts are there. */
const takenApart = (number: number) =>
  waitingOn(number).some((one) => one.turn && one.cut === 'inside')

const handOver = (number: number, from: string, to: string) => {
  sent.set(number, to)
  emit('edit', paragraphTextEdit({ number, text: from }, to))
}

const open = (p: WordPageParagraph, at?: WordRange) => {
  if (props.model.readOnly || p.locked) return
  letGo()
  caret.value = at
  if (editing.value !== null && editing.value !== p.number) flush()
  editing.value = p.number
  selected.value = p.number
  pictureChosen.value = false
  emit('context', p.number)
  draft.value = pendingDrafts.get(p.number) ?? paragraphText(p)
  baseline.value = expected(p.number)
  selection.value = at ?? caretAt(draft.value.length)
}

const cutOf = (number: number, offset: number): ComingParagraph['cut'] => {
  const length = written(number).length
  return offset >= length ? 'after' : offset === 0 ? 'before' : 'inside'
}

/** The same for a paragraph waited for, whose place may have moved since it was asked for. */
const cutFor = (number: number, one: ComingParagraph): ComingParagraph['cut'] => {
  if (one.added) return 'after'
  const cut = cutOf(number, one.offset)
  return cut === 'before' && one.emptyBefore ? 'inside' : cut
}

/** Asks for a paragraph after the open one, and holds what is typed until it is there. */
const ask = (added: boolean) => {
  const number = selected.value
  flush()
  const offset = added ? written(number).length : selection.value.from
  const cut = cutOf(number, offset)
  letGo()
  // It comes right after the words before it, ahead of what was asked for there earlier; at the
  // start of a paragraph those come first, as the words they stand before are the same.
  const next = waiting.value.findIndex(
    (one) =>
      one.paragraph === number &&
      (one.offset > offset || (one.offset === offset && !(cut === 'before' && one.cut === cut)))
  )
  waiting.value.splice(next < 0 ? waiting.value.length : next, 0, {
    paragraph: number,
    offset,
    text: '',
    wanted: true,
    added,
    turn: 0,
    cut,
  })
  editing.value = null
  selected.value = null
  askWaiting(number)
  void nextTick(() => hold.value?.focus({ preventScroll: true }))
}

/** Hands over the paragraphs asked for in one, as far as those before them leave their place known. */
const askWaiting = (number: number) => {
  const all = waitingOn(number)
  for (const [i, one] of all.entries()) {
    if (one.turn) continue
    if (all.some((other, j) => other.turn && (other.cut !== 'after' || j < i))) return
    one.cut = cutFor(number, one)
    one.turn = ++turns
    emit(
      'edit',
      one.added
        ? { operation: 'paragraph_add', paragraph: number, text: '' }
        : { operation: 'paragraph_split', paragraph: number, offset: one.offset }
    )
  }
}

/** Hands over what a paragraph was waiting with. The open field is handed over when it is left. */
const catchUp = (number: number) => {
  if (closing) return
  if (editing.value === number) {
    if (waitingOn(number).some((one) => !one.turn)) flush()
  } else if (!takenApart(number) && written(number) !== expected(number))
    handOver(number, expected(number), written(number))
  askWaiting(number)
}

/**
 * A paragraph waited for is there. The text its paragraph had, `text`, is parted where it was asked
 * for, and what was typed for it goes in front of the second part: into the open field if that part
 * is being written in, otherwise to the drafts. The caret goes with the words it stands in.
 */
const land = (
  come: ComingParagraph,
  text: string,
  wasSent: string | undefined,
  isOpen: boolean
) => {
  const { paragraph: at, offset, cut, wanted } = come
  const next = at + 1
  const order = waitingOn(at)
  const later = order.slice(order.indexOf(come) + 1)
  const p = paragraphs.value.find((p) => p.number === next)
  const there = !!p && !p.locked
  if (!there) notSaved(come.text)
  const [line, ...rest] = there ? come.text.split('\n') : ['']
  const parts = [text.slice(0, offset), line + text.slice(offset)]
  if (wasSent !== undefined && cut !== 'inside') sent.set(cut === 'before' ? next : at, wasSent)

  const stood = selection.value.to
  const second = cut === 'before' || (cut === 'inside' && stood > offset)
  if (isOpen) {
    const was = draft.value
    const to = second ? 1 : 0
    editing.value = at + to
    selected.value = at + to
    baseline.value = expected(at + to)
    if (second || parts[to] !== was)
      rewrite(parts[to], second ? stood - offset + line.length : Math.min(stood, offset))
  }
  for (const [i, words] of parts.entries())
    if (editing.value !== at + i && (words !== held(at + i) || sent.has(at + i)))
      pendingDrafts.set(at + i, words)

  for (const one of later) {
    one.paragraph = next
    one.offset += line.length - offset
    one.cut = cutFor(next, one)
  }
  // The caret goes with the line it stands in: the one that is there now, or those still to come.
  const stands = caretInHold(come)
  const here = wanted && stands.to <= line.length
  waiting.value = waiting.value.flatMap((one) => {
    if (one !== come) return [one]
    if (!rest.length) return []
    const more: ComingParagraph = {
      paragraph: next,
      offset: line.length,
      text: rest.join('\n'),
      wanted: wanted && !here,
      added: false,
      turn: 0,
      cut: 'after',
      emptyBefore: here && !line,
    }
    return [{ ...more, cut: cutFor(next, more) }]
  })
  if (wanted && !here) {
    const { from, to } = moveRange(stands, -line.length - 1)
    // The letters of the line that landed leave the field first.
    void nextTick(() => hold.value?.setSelectionRange(from, to))
  }
  if (p && here) {
    open(p, stands)
    // The words are in the open field now.
    if (!sent.has(next)) pendingDrafts.delete(next)
  }
  catchUp(at)
  catchUp(next)
}

/**
 * The paragraphs waited for are not coming: their words go back to where they were asked for, into
 * the open field if that is the paragraph. Tells where the caret waited, when it did.
 */
const giveBack = (): { paragraph: number; at: WordRange } | undefined => {
  let back: { paragraph: number; at: WordRange } | undefined
  // From the last to the first, so the places of the others hold.
  for (const one of waiting.value.splice(0).reverse()) {
    const { paragraph, offset } = one
    if (!paragraphs.value.some((p) => p.number === paragraph)) {
      notSaved(one.text)
      continue
    }
    const words = one.text.replace(/\n/g, ' ')
    if (back?.paragraph === paragraph) back.at = moveRange(back.at, words.length)
    if (one.wanted) back = { paragraph, at: moveRange(caretInHold(one), offset) }
    if (!words) continue
    const text = written(paragraph)
    const joined = text.slice(0, offset) + words + text.slice(offset)
    if (editing.value !== paragraph) {
      pendingDrafts.set(paragraph, joined)
      continue
    }
    const stood = selection.value.to
    const after = stood > offset || (stood === offset && one.cut === 'before')
    rewrite(joined, after ? stood + words.length : stood)
  }
  return back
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
  ask(true)
}

const deleteCurrent = () => {
  if (!writable.value) return
  pendingDrafts.delete(selected.value)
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
    ask(false)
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

/** What was typed and is not in the document, a paragraph at a time, as edits that would put it
 *  there. They go from the end of the document, so the numbers of the others hold while each is
 *  written. Once the page is closing they are the caller's to save, and the page keeps nothing of them. */
const unsaved = (): WordUnsaved[] => {
  const all = [...paragraphs.value].reverse().flatMap((p): WordUnsaved[] => {
    const number = p.number
    const now = paragraphText(p)
    const text = pendingDrafts.get(number) ?? now
    const lines = waitingOn(number).reverse()
    const edits = [
      ...(text === now ? [] : [paragraphTextEdit({ number, text: now }, text)]),
      ...lines.flatMap(asEdits),
    ]
    if (!edits.length) return []
    const whole = lines.reduce(
      (words, one) => `${words.slice(0, one.offset)}\n${one.text}${words.slice(one.offset)}`,
      text
    )
    return [{ text: whole, edits }]
  })
  if (closing) {
    pendingDrafts.clear()
    waiting.value = []
  }
  return all
}

/** A paragraph not asked for yet, and its lines. */
const asEdits = ({ paragraph, offset, text, added }: ComingParagraph): WordPageEdit[] => [
  added
    ? { operation: 'paragraph_add', paragraph, text: '' }
    : { operation: 'paragraph_split', paragraph, offset },
  ...text.split('\n').flatMap((line, i, lines): WordPageEdit[] => {
    const number = paragraph + 1 + i
    return [
      ...(line ? [{ operation: 'insert' as const, paragraph: number, offset: 0, text: line }] : []),
      ...(i < lines.length - 1
        ? [{ operation: 'paragraph_split' as const, paragraph: number, offset: line.length }]
        : []),
    ]
  }),
]

/** Every paragraph typed in and not in the document, the open one too; the page keeps them. */
const drafts = (): WordDraft[] => {
  giveBack()
  return paragraphs.value.flatMap((p) => {
    const text = written(p.number)
    return text === paragraphText(p) ? [] : [{ paragraph: p.number, text }]
  })
}

/** Puts words typed before into their paragraphs, and has them saved as if typed now. */
const restore = (words: WordDraft[]) => {
  for (const { paragraph, text } of words) {
    pendingDrafts.set(paragraph, text)
    handOver(paragraph, held(paragraph), text)
  }
}

/** The page is going: the open field is handed over, and nothing opens after it. */
const close = () => {
  closing = true
  leave()
  letGo()
}

/** The page was not closed after all: what the caller could not save, `left`, is a draft again. The
 *  first of them opens, as after any failed save, unless the person is writing somewhere else. */
const stay = (left: WordPageEdit[][] = []) => {
  closing = false
  const words = left.flatMap((edits) => draftsLeft(paragraphs.value, edits))
  for (const { paragraph, text } of words) pendingDrafts.set(paragraph, text)
  const first = Math.min(...words.map((one) => one.paragraph))
  const p = paragraphs.value.find((p) => p.number === first)
  const page = root.value?.ownerDocument
  const active = page?.activeElement
  if (p && (!active || active === page.body || root.value.contains(active))) open(p)
}

defineExpose({ open, leave: close, stay, unsaved, drafts, restore })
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
