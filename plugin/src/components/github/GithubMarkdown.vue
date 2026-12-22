<template>
  <div ref="root" class="abele-github-md markdown-rendered" @click="onClick">
    <template v-for="(b, i) in blocks" :key="`${generation}:${i}`">
      <div
        class="abele-github-md__block"
        :class="{
          'abele-github-md__block_marked': marked.has(i),
          'abele-github-md__block_list': b.kind === 'list-item',
          'abele-github-md__block_empty': b.kind === 'definitions',
        }"
        :data-start="b.start"
        :data-end="b.end"
        :data-anchor="b.slug"
      >
        <Icon
          v-if="b.kind !== 'definitions'"
          class="abele-github-md__handle"
          icon="link"
          :tooltip="
            t('streamB.selectShiftClickToExtend.216c50', {
              v0: String(linesLabel({ from: b.start, to: b.end }).toLowerCase()),
            })
          "
          @click="pick(i, $event)"
        />
        <div :ref="(el) => setContent(i, el)" class="abele-github-md__content" />
      </div>
      <div v-if="barAfter === i" class="abele-github-md__bar">
        <slot name="bar" />
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { isHtmlElement } from '@/helpers/viewDocument'
import { resolveNodeCodeLink } from '@/node/codeLinks'
import { t } from '@/i18n'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Component, Platform, setIcon } from 'obsidian'
import { useRepositorySource } from '@/repository/context'
import Icon from '../obsidian/Icon.vue'
import { renderUntrustedMarkdown } from '@/markdown/renderUntrusted'
import type { GithubClient } from '@/github/client'
import type { LineSpan } from '@/github/permalinks'
import type { LineRange } from '@/github/urls'
import { splitMarkdown } from '@/github/markdownBlocks'
import {
  blockAt,
  blockSource,
  blocksOverlapping,
  finishFootnotes,
  footnoteRefs,
  linesLabel,
  pickBlock,
  sourcesOf,
} from '@/github/markdownPreview'
import { retryImageThroughApi, type RepoFile } from '@/github/markdownLinks'
import { githubPolicy } from '@/github/safeMarkdown'
import { LINE_CONTEXT, elementTop, pinIntoView, scrollParent } from '@/github/scrollTo'

/**
 * A markdown file from GitHub, rendered block by block so that every block knows the source
 * lines it came from. A block's handle selects its lines — the same selection, and the same bar,
 * as a click on a line number in the code view — and the lines a link or a selection covers mark
 * the blocks they touch.
 */
const props = withDefaults(
  defineProps<{
    text: string
    file: RepoFile
    /** The lines the link named. */
    range?: LineRange
    selected?: LineSpan | null
    /** A line to bring into view when drawn: the block holding it goes to the top. */
    focus?: { line: number; context: number } | null
    /** For an image the raw address refuses, read again through the API with the token. */
    client?: GithubClient
  }>(),
  { range: undefined, selected: null, focus: null, client: undefined }
)

const emit = defineEmits<{
  (e: 'select', span: LineSpan | null): void
  /** A file of the repository a link pointed at, to open in the tab. */
  (e: 'open', url: string): void
  /** Every block has been rendered. */
  (e: 'rendered'): void
}>()

const root = ref<HTMLElement>()
const blocks = computed(() => splitMarkdown(props.text))
const sources = computed(() => sourcesOf(props.text, blocks.value))
/** Moves with every new text, so the blocks are drawn afresh rather than reused. */
const generation = ref(0)

const shown = computed<LineSpan | null>(
  () => props.selected ?? (props.range ? { from: props.range.start, to: props.range.end } : null)
)
const marked = computed(() => new Set(blocksOverlapping(blocks.value, shown.value)))
/** The bar goes under the last block the selection reaches. */
const barAfter = computed(() => {
  const s = props.selected
  if (!s) return -1
  let last = -1
  blocks.value.forEach((b, i) => {
    if (b.start <= s.to) last = i
  })
  return last
})

/** Where a Shift-click extends from: the block picked last, or the one the selection starts in. */
let anchor: number | null = null
const pick = (index: number, event: MouseEvent) => {
  const current = {
    selected: props.selected,
    anchor: anchor ?? (props.selected ? blockAt(blocks.value, props.selected.from) : null),
  }
  // A phone has no Shift: there a tap extends the selection, and a tap inside it clears it.
  const next = pickBlock(blocks.value, current, index, event.shiftKey, Platform.isPhone)
  anchor = next.anchor
  emit('select', next.selected)
}

const contents: HTMLElement[] = []
const setContent = (i: number, el: unknown) => {
  if (isHtmlElement(el)) contents[i] = el
}

let component: Component | null = null
let renderRun = 0
const approvedImages = new Set<string>()
const objectUrls: string[] = []

/** An image the raw address refused: once more through the API, when there is a token. */
const source = useRepositorySource(
  () => props.client,
  () => props.file
)
const retryThroughApi = (img: HTMLImageElement) => {
  const path = img.dataset.abeleRepoPath
  const node = source.value
  if (node?.identity.provider === 'node' && path && !img.getAttribute('src')) {
    // A picture of the node's project, read from the node; one it cannot give stays its alt text.
    img.classList.add('abele-github-md__image_loading')
    const mine = renderRun
    void Promise.resolve()
      .then(() => {
        if (!node.image) throw new Error('Image reader unavailable')
        return node.image(props.file.ref, path)
      })
      .then(
        (blob) => {
          if (mine !== renderRun) return
          const url = URL.createObjectURL(blob)
          objectUrls.push(url)
          img.onerror = () => missingImage(img, path)
          img.src = url
        },
        () => missingImage(img, path)
      )
      .finally(() => img.classList.remove('abele-github-md__image_loading'))
    return
  }
  retryImageThroughApi(img, props.client, props.file, (url) => objectUrls.push(url))
}
/**
 * A wide table keeps its own width and scrolls sideways in a box of the text's width, as GitHub
 * shows it: short cells stay on one line, a long one wraps at a readable measure.
 */
const scrollingTable = (table: HTMLTableElement) => {
  const box = table.ownerDocument.win.createDiv()
  box.className = 'abele-github-md__table'
  table.replaceWith(box)
  box.appendChild(table)
  for (const cell of Array.from(table.querySelectorAll('td, th'))) {
    if ((cell.textContent ?? '').length <= 40) continue
    // A table at its own width gives every cell its whole line; a measure inside one is what wraps it.
    const measure = cell.ownerDocument.win.createDiv()
    measure.className = 'abele-github-md__cell-text'
    measure.append(...Array.from(cell.childNodes))
    cell.appendChild(measure)
  }
}
/** A picture the node could not give: its name, quiet, where it would have been. */
const missingImage = (img: HTMLImageElement, path: string) => {
  const note = img.ownerDocument.win.createSpan()
  note.className = 'abele-github-md__missing'
  const glyph = note.createSpan()
  setIcon(glyph, 'image-off')
  const label = img.getAttribute('alt') || path.split('/').pop() || path
  note.createSpan({ text: label })
  note.setAttribute('aria-label', t('streamB.nodeImageUnavailable', { path }))
  img.replaceWith(note)
}

const renderAll = async () => {
  const mine = ++renderRun
  for (const url of objectUrls.splice(0)) URL.revokeObjectURL(url)
  component?.unload()
  component = new Component()
  component.load()
  await nextTick()
  const list = blocks.value
  for (let i = 0; i < list.length; i++) {
    const el = contents[i]
    const markdown = blockSource(list[i], sources.value)
    if (!el || !markdown) continue
    const next = createDiv()
    try {
      await renderUntrustedMarkdown(
        next,
        markdown,
        component,
        '',
        githubPolicy(
          source.value?.identity.provider === 'node' ? { ...props.file, host: '' } : props.file,
          approvedImages
        )
      )
    } catch (e) {
      // One block that will not render is shown as its text; the rest of the file still is.
      console.debug('Abele: a markdown block did not render', e)
      next.replaceChildren(createEl('pre', { text: markdown }))
    }
    if (mine !== renderRun) return
    finishFootnotes(next, list[i], sources.value)
    for (const img of Array.from(next.querySelectorAll('img'))) retryThroughApi(img)
    for (const table of Array.from(next.querySelectorAll('table'))) scrollingTable(table)
    el.replaceChildren(...Array.from(next.childNodes))
  }
  emit('rendered')
}

const blockEl = (i: number) =>
  root.value?.querySelectorAll<HTMLElement>('.abele-github-md__block')[i] ?? null

let unpin = () => {}
const scrollToBlock = (index: number, context = LINE_CONTEXT.context ?? 0) => {
  if (!root.value || index < 0) return
  unpin()
  unpin = pinIntoView(
    root.value,
    elementTop(() => blockEl(index)),
    { context }
  )
}

const onClick = (event: MouseEvent) => {
  const a = (event.target as Element | null)?.closest?.('a')
  if (!a || !root.value?.contains(a)) return
  const data = (a as HTMLElement).dataset
  if (data.abeleAnchor !== undefined) {
    event.preventDefault()
    scrollToBlock(
      blocks.value.findIndex((b) => b.slug === data.abeleAnchor),
      0
    )
  } else if (data.abeleFootnote) {
    event.preventDefault()
    scrollToBlock(blocks.value.findIndex((b) => b.footnote === data.abeleFootnote))
  } else if (data.abeleFootnoteBack) {
    event.preventDefault()
    const label = data.abeleFootnoteBack
    const lines = sources.value.lines
    scrollToBlock(
      blocks.value.findIndex(
        (b) =>
          b.kind !== 'footnote' &&
          footnoteRefs(lines.slice(b.start - 1, b.end).join('\n')).includes(label)
      )
    )
  } else if (data.abeleBlocked !== undefined || a.classList.contains('footnote-link')) {
    event.preventDefault()
  } else if (data.abeleRepo !== undefined) {
    // Reached only when the GitHub link handler is off: it takes these clicks first otherwise.
    event.preventDefault()
    const href = a.getAttribute('href') ?? ''
    const node = source.value
    if (data.abeleNodePath !== undefined && node?.identity.provider === 'node') {
      const destination = resolveNodeCodeLink(data.abeleNodePath, undefined)
      if (destination?.line) {
        emit(
          'open',
          node.navigation.blobLink(props.file.ref, destination.path, {
            from: destination.line,
            to: destination.endLine ?? destination.line,
          }).url
        )
      } else if (destination) emit('open', node.navigation.file(props.file.ref, destination.path))
      else if (!/#L|:\d/.test(data.abeleNodePath))
        emit('open', node.navigation.file(props.file.ref, data.abeleNodePath.split('#')[0]))
    } else emit('open', href)
  }
}

const draw = async () => {
  generation.value++
  anchor = null
  contents.length = 0
  await renderAll()
}

onMounted(async () => {
  const focus = props.focus
  const target = focus?.line ?? props.range?.start
  const drawn = renderAll()
  if (target !== undefined) scrollToBlock(blockAt(blocks.value, target), focus?.context)
  await drawn
})

watch(
  () => [props.text, props.file.path, props.file.ref, props.file.host],
  (): void => void draw()
)
// A link to the same lines again brings them back into view.
watch(
  () => props.range,
  (range) => {
    if (range) scrollToBlock(blockAt(blocks.value, range.start))
  }
)

onBeforeUnmount(() => {
  renderRun++
  unpin()
  component?.unload()
  component = null
  for (const url of objectUrls) URL.revokeObjectURL(url)
})

/** The blocks' boxes against the tab's scrolling box. */
const box = () => (root.value ? scrollParent(root.value)?.getBoundingClientRect() : undefined)

defineExpose({
  /** The first line of the block at the top of the tab, for the code view to open at. */
  topLine(): number | null {
    const rect = box()
    if (!rect) return null
    const els: ArrayLike<HTMLElement> =
      root.value?.querySelectorAll<HTMLElement>('.abele-github-md__block') ?? []
    for (let i = 0; i < els.length; i++) {
      if (els[i].getBoundingClientRect().bottom > rect.top) return blocks.value[i]?.start ?? null
    }
    return null
  },
  shows(span: LineSpan): boolean {
    const rect = box()
    if (!rect) return false
    return blocksOverlapping(blocks.value, span).some((i) => {
      const r = blockEl(i)?.getBoundingClientRect()
      return !!r && r.top < rect.bottom && r.bottom > rect.top
    })
  },
})
</script>

<style lang="scss">
.abele-github-md {
  width: 100%;
  // The tab's width setting, with room for the handles in the margin.
  max-width: calc(var(--abele-github-width, var(--file-line-width)) + var(--size-4-8));
  margin-inline: auto;

  &__block {
    position: relative;
    // Room at the left for the handle, which is where a finger finds it on a phone.
    padding-inline-start: var(--size-4-8);
    border-radius: var(--radius-s);
  }

  &__block_empty {
    display: none;
  }

  &__handle {
    position: absolute;
    inset-inline-start: 0;
    top: 0;
    opacity: 0;
    --icon-size: var(--icon-xs);
  }

  &__block:hover > &__handle,
  &__block_marked > &__handle,
  &__handle:focus-visible {
    opacity: 1;
  }

  &__block_marked {
    box-shadow: inset var(--size-4-1) 0 0 var(--interactive-accent);
    background: color-mix(in srgb, var(--color-yellow) 20%, transparent);
  }

  // A list's items are rendered apart; together they read as one list.
  &__block_list:has(+ &__block_list) &__content :is(ul, ol) {
    margin-block-end: 0;
  }

  &__block_list + &__block_list &__content :is(ul, ol) {
    margin-block-start: 0;
  }

  // A wide table keeps its rows on one line each and scrolls sideways in its own box, as GitHub
  // shows it, instead of squeezing every column into the text's width.
  &__table {
    // Out past the text's measure to the card's right edge, then scrolling.
    max-width: calc(100% + (100cqw - 100% - var(--size-4-8)) / 2 - var(--size-4-6));
    width: max-content;
    overflow-x: auto;
    margin-block: var(--p-spacing);

    table {
      width: max-content;
      margin: 0;
    }
    :is(td, th) {
      white-space: nowrap;
    }
    .abele-github-md__cell-text {
      width: 20em;
      white-space: normal;
    }
  }

  &__bar {
    margin-block: var(--size-4-2);
    border-radius: var(--radius-s);
    overflow: hidden;
  }
}

// No hover on a touch screen: the handles stay in sight, quietly.
body.is-mobile .abele-github-md__handle {
  opacity: 0.5;
}
// A finger's width for the handle, so a tap at the start of a line is the line's, not the handle's.
body.is-phone .abele-github-md__block {
  padding-inline-start: var(--size-4-12);
}
// Room under a one-line last block for its handle's finger-high box.
body.is-phone .abele-github-md {
  padding-block-end: var(--size-4-5);
}
// A picture the node could not give, in the run of the text like a link's name.
.abele-github-md__missing {
  display: inline-flex;
  align-items: center;
  gap: var(--size-4-1);
  color: var(--text-faint);
  font-size: var(--font-ui-small);
  .svg-icon {
    width: var(--icon-s);
    height: var(--icon-s);
  }
}
.abele-github-md__image_loading {
  min-height: var(--size-4-12);
  min-width: var(--size-4-12);
  background: var(--background-modifier-hover);
  border-radius: var(--radius-s);
}
</style>
