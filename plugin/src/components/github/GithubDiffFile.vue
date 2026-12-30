<template>
  <section
    ref="root"
    class="abele-github-file"
    :class="{ 'abele-github-file_target': !!anchor }"
    :data-diff="file.hash"
    :data-path="file.path"
  >
    <NodeLspTools
      v-if="lspTarget && expanded"
      :root="root"
      :glyph-host="analysisHost"
      :target="lspTarget"
      :path="file.path"
      :text="analysisText ?? ''"
      :disabled-reason="analysisDisabledReason"
      :map-position="mapPosition"
    />
    <div
      ref="head"
      class="abele-github-file__head"
      role="button"
      tabindex="0"
      :aria-expanded="expanded"
      @click="toggle"
      @keydown.enter.prevent="toggle"
      @keydown.space.prevent="toggle"
    >
      <Icon :icon="expanded ? 'chevron-down' : 'chevron-right'" no-hover />
      <span class="abele-github-file__path">
        <span v-if="file.previousPath" class="abele-github-file__previous"
          >{{ file.previousPath }} →
        </span>
        <!-- A real link, so hovering shows where it goes and a right click offers what a link
             does. The click itself is Obsidian's link handling, which the GitHub tabs take. -->
        <template v-if="openUrl">
          <!-- Each folder of the path is its listing at the same commit. -->
          <template v-for="dir in folders" :key="dir.url"
            ><a
              class="abele-github-file__folder-link"
              :href="dir.url"
              @click.stop="openFolder($event, dir.url)"
              @auxclick.middle.stop="openFolder($event, dir.url)"
              @keydown.enter.stop
              >{{ dir.name }}</a
            >/</template
          ><a
            ref="pathLink"
            class="abele-github-file__path-link"
            :href="openUrl"
            @pointerdown="refreshLink"
            @mouseenter="refreshLink"
            @focus="refreshLink"
            @click.stop="openFolder($event, openUrl!)"
            @auxclick.middle.stop="openFolder($event, openUrl!)"
            @keydown.enter.stop
            >{{ fileName }}</a
          >
        </template>
        <template v-else>{{ file.path }}</template>
      </span>
      <!-- Counts a node only learns from the diff stay out until it has loaded: never a false 0. -->
      <span class="abele-github-file__stats">
        <template v-if="!countsPending">
          <span class="abele-github-file__add">+{{ file.additions }}</span>
          <span class="abele-github-file__del">−{{ file.deletions }}</span>
        </template>
      </span>
      <span v-if="file.staged || file.unstaged || file.untracked" class="abele-github-file__note">{{
        file.untracked
          ? t('streamB.new.18fdd5')
          : file.staged && file.unstaged
            ? t('streamB.partlyReady.235772')
            : file.staged
              ? t('streamB.ready.5fa7aa')
              : t('streamB.edited.7117f0')
      }}</span>
      <Badge v-if="file.status !== 'modified'" :text="streamBLabel(file.status)" />
      <span ref="analysisHost" @click.stop @keydown.stop />
      <Icon
        v-if="openUrl"
        class="abele-github-file__open"
        icon="file-text"
        :tooltip="openTooltip"
        @click.stop="openFile"
      />
      <Icon
        v-if="file.reviewComments.length"
        class="abele-github-file__comment-count"
        icon="message-square"
        :text-right="String(file.reviewComments.length)"
        no-hover
      />
    </div>

    <div v-if="expanded" class="abele-github-file__body">
      <EmptyState v-if="patchBusy" :text="t('streamB.loadingTheFileChanges.167dbf')" />
      <div v-else-if="patchError" role="alert">
        {{ patchError }}
        <Icon
          icon="refresh-cw"
          :tooltip="t('streamB.tryLoadingTheFileChangesAgain.28e507')"
          @click="loadPatch"
        />
      </div>
      <div v-else-if="lines.length" ref="editorEl" class="abele-github-code" />
      <EmptyState v-else>
        {{
          file.diffNote
            ? presentUiField(file, 'diffNote')
            : file.patch === undefined
              ? t('streamB.githubDoesNotShowThisDiffHere.57adba')
              : t('streamB.noChangesInTheTextOfThis.e4d45d')
        }}
      </EmptyState>
      <!-- After the empty note, not between it and the diff: `v-else` pairs with its neighbour. -->
      <Teleport v-if="barHost && selectedSpan" :to="barHost">
        <slot name="selection" :span="selectedSpan" :label="selectedLabel" />
        <GithubSelectionBar
          v-if="linker?.item()"
          :linker="linker"
          :label="selectedLabel"
          :link="selectedLink"
          :snippet="selectedSnippet"
          :quote="selectedQuote"
        />
      </Teleport>
      <div v-if="anchor?.line && !highlight.length" class="abele-github-file__note">
        {{ t('streamBMeta.1a5a5ef822', { p0: String(anchor.line) }) }}
      </div>
      <div v-if="file.reviewComments.length" class="abele-github-file__comments">
        <GithubComment
          v-for="c in file.reviewComments"
          :key="c.id"
          :comment="c"
          :target="commentAnchor"
        />
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { presentUiField, presentUiError } from '@/i18n/streamBErrors'
import { streamBLabel } from '@/i18n/streamBLabels'

import { t } from '@/i18n'
import { useResizeObserver } from '@vueuse/core'
import { openExternal } from '@/helpers/openExternal'
import { computed, inject, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import Icon from '../obsidian/Icon.vue'
import Badge from '../obsidian/Badge.vue'
import EmptyState from '../obsidian/EmptyState.vue'
import GithubComment from './GithubComment.vue'
import GithubSelectionBar from './GithubSelectionBar.vue'
import { LINKER } from '@/github/linking'
import { diffSnippet, type SnippetBlock } from '@/github/snippetBlock'
import { SCREEN, diffCode, markExpanded } from '@/github/screen'
import type { Quote } from '@/github/chatAbout'
import {
  diffLink,
  diffSpan,
  type DiffSpan,
  type GithubLink,
  fileUrl,
  lineOnSide,
} from '@/github/permalinks'
import type { DiffFile } from '@/repository/model'
import type { DiffFileAnchor } from '@/github/urls'
import { linesFor, parsePatch } from '@/github/patch'
import { mountDiff, type Viewer } from '@/github/codeViewer'
import { LINE_CONTEXT, elementTop, pinIntoView } from '@/github/scrollTo'

import { githubLinkClick, paneForClick } from '@/github/links'
import { ancestors, treeUrl } from '@/github/tree/fileTree'
import { useRepositorySource } from '@/repository/context'

import type { PaneType } from 'obsidian'
import NodeLspTools from '../nodeWork/NodeLspTools.vue'
import { NodeService } from '@/node/NodeService'
import type { PathTarget } from '@/node/NodePathModel'

const props = withDefaults(
  defineProps<{
    file: DiffFile
    /** Open when first shown. A long list starts closed and draws a diff only when asked. */
    initiallyOpen?: boolean
    /** Set when the link pointed at this file: it opens, scrolls into view and marks the line. */
    anchor?: DiffFileAnchor
    /** The review comment a link pointed at, marked where it appears. */
    commentAnchor?: string
    /**
     * The commits the diff is between: the file is opened whole at `head`, or at `base` when the
     * change deleted it. Without them there is no "Open file".
     */
    refs?: { head?: string; base?: string }
    /** New-side snapshot, including index comparisons which have no whole-file link. */
    analysisRef?: string
  }>(),
  { anchor: undefined, commentAnchor: undefined, refs: undefined, analysisRef: undefined }
)

const emit = defineEmits<{
  /** Opens a GitHub URL: `false` by the usual rule, a pane type in a new tab, split or window. */
  open: [url: string, pane: PaneType | false]
  select: [span: DiffSpan | null]
  loaded: []
}>()

const source = useRepositorySource()
const root = ref<HTMLElement>()
const head = ref<HTMLElement>()
useResizeObserver(head, () => {
  if (!head.value) return
  root.value?.style.setProperty(
    '--abele-github-file-header-height',
    `${head.value.getBoundingClientRect().height}px`
  )
})
const editorEl = ref<HTMLElement>()
const expanded = ref(props.initiallyOpen || !!props.anchor)
const analysisHost = ref<HTMLElement>()
const analysisText = ref<string>()
const analysisDisabledReason = computed(() =>
  analysisText.value === undefined ? 'contentUnavailable' : undefined
)
const lspTarget = computed<PathTarget | undefined>(() => {
  const identity = source.value?.identity
  if (identity?.provider !== 'node') return undefined
  return {
    nodeId: NodeService.connectionIfKnown?.(identity.node)?.client.target?.expected_node_id ?? '',
    registrationId: identity.node,
    projectId: identity.project,
    kind: 'worktree',
    id: identity.workspace,
  }
})
watch(
  [
    source,
    expanded,
    () => props.analysisRef ?? props.refs?.head,
    () => props.file.path,
    () => props.file.status,
  ],
  async ([repository, open, revision, path, status], _previous, cleanup) => {
    analysisText.value = undefined
    if (!open || repository?.identity.provider !== 'node' || !revision || status === 'removed')
      return
    let cancelled = false
    cleanup(() => {
      cancelled = true
    })
    try {
      const text = await repository.text(revision, path)
      if (!cancelled) analysisText.value = text
    } catch (error) {
      console.debug('[node] Diff language document unavailable', error)
    }
  },
  { immediate: true }
)
function mapPosition(position: { line: number; character: number }) {
  const line = lines.value[position.line]?.new
  return line === undefined ? undefined : { line: line - 1, character: position.character }
}

const patchBusy = ref(false)
const patchError = ref('')
const patchEpoch = ref(0)
let patchGeneration = 0
const loadPatch = async () => {
  if (!props.file.loadPatch || props.file.patch !== undefined || patchBusy.value) return
  const generation = ++patchGeneration
  patchBusy.value = true
  patchError.value = ''
  try {
    await props.file.loadPatch()
    if (generation === patchGeneration) {
      patchEpoch.value++
      emit('loaded')
    }
  } catch (error) {
    if (generation === patchGeneration) patchError.value = presentUiError(error)
  } finally {
    if (generation === patchGeneration) {
      patchBusy.value = false
      await nextTick()
      void draw()
    }
  }
}
watch(
  expanded,
  (open) => {
    if (open) void loadPatch()
  },
  { immediate: true }
)
watch(
  () => props.file,
  () => {
    // Rows are keyed by path and survive a comparison/history change. Retire the old
    // patch's completion before admitting the replacement, even if it is still reading.
    ++patchGeneration
    patchBusy.value = false
    patchError.value = ''
    patchEpoch.value++
    if (expanded.value) void loadPatch()
    void draw()
  }
)
onBeforeUnmount(() => {
  ++patchGeneration
})
const countsPending = computed(() => {
  void patchEpoch.value
  return !!props.file.countsPending
})
const lines = computed(() => {
  void patchEpoch.value
  return props.file.patch ? parsePatch(props.file.patch) : []
})
const highlight = computed(() => {
  const a = props.anchor
  if (!a?.line || !a.side) return []
  return linesFor(lines.value, a.side, a.line, a.endLine ?? a.line)
})

let viewer: Viewer | null = null

const linker = inject(LINKER, null)
/** Where CodeMirror draws the selection's bar just now, and which lines the person selected. */
const barHost = shallowRef<HTMLElement | null>(null)
const selectedSpan = shallowRef<DiffSpan | null>(null)
/** The selection as the view counts lines, hunk headers included. */
const selectedLines = shallowRef<{ from: number; to: number } | null>(null)

const selectedLabel = computed(() => {
  const s = selectedSpan.value
  if (!s) return ''
  const lines =
    s.start === s.end
      ? t('streamB.line.257307', { v0: String(s.start) })
      : t('streamB.lines.64d8a3', { v0: String(s.start), v1: String(s.end) })
  return s.side === 'L' ? t('streamB.beforeTheChange.ea7b20', { v0: String(lines) }) : lines
})

const selectedLink = (): GithubLink => {
  const item = linker?.item()
  if (!selectedSpan.value) throw new Error(t('streamB.nothingIsSelected.e695b9'))
  const span = selectedSpan.value
  const ref = span.side === 'L' ? props.refs?.base : props.refs?.head
  if (source.value?.identity.provider !== 'github' && !ref)
    throw new Error(t('streamB.thisIndexSideIsAvailableInThe.d5e265'))
  if (source.value?.identity.provider !== 'github' && ref)
    return source.value.navigation.blobLink(
      ref,
      span.side === 'L' ? (props.file.previousPath ?? props.file.path) : props.file.path,
      { from: span.start, to: span.end }
    )
  if (!item) throw new Error(t('streamB.nothingIsSelected.e695b9'))
  return diffLink(item, props.file, selectedSpan.value)
}

const selectedSnippet = (): SnippetBlock => {
  if (!selectedLines.value) throw new Error(t('streamB.nothingIsSelected.e695b9'))
  return diffSnippet(selectedLink(), props.file.path, lines.value, selectedLines.value)
}

const selectedQuote = (): Quote => {
  const r = selectedLines.value
  return { code: r ? diffCode(lines.value, r.from, r.to) : '', path: props.file.path, diff: true }
}

/** The tab's record of what is on screen, which an agent reads. */
const screen = inject(SCREEN, null)

/** This file's selection leaves the record, and only this file's. */
const clearOwnSelection = () => {
  if (screen?.selection?.path !== props.file.path) return
  screen.selection = null
  screen.selectionChat = null
}

const selectionHooks = {
  onSelect: (span: { from: number; to: number } | null) => {
    selectedSpan.value = span ? diffSpan(lines.value, span.from - 1, span.to - 1) : null
    selectedLines.value = span
    emit('select', selectedSpan.value)
    if (!screen) return
    if (!span || !selectedSpan.value) return clearOwnSelection()
    let url: string | undefined
    try {
      url = selectedLink().url
    } catch {
      url = undefined
    }
    screen.selection = {
      path: props.file.path,
      label: selectedLabel.value,
      code: selectedQuote().code,
      url,
    }
    screen.selectionChat = { link: selectedLink, quote: selectedQuote }
  },
  onBarHost: (host: HTMLElement | null, removed?: HTMLElement) => {
    if (host) barHost.value = host
    else if (barHost.value === removed) barHost.value = null
  },
}

/** Safe to call twice in a row: each call replaces what the one before it drew. */
const draw = async () => {
  await nextTick()
  viewer?.destroy()
  viewer = null
  if (!expanded.value || !editorEl.value) return
  selectedSpan.value = null
  selectedLines.value = null
  clearOwnSelection()
  barHost.value = null
  viewer = mountDiff(editorEl.value, lines.value, props.file.path, highlight.value, selectionHooks)
}

/**
 * "Open file": the whole file at the commit the diff is of — before it, for a deleted file — at
 * the first selected line, else at the line at the top of the tab when the person has scrolled
 * into this diff. Otherwise at no line, so a markdown file opens rendered.
 */
const deleted = computed(() => props.file.status === 'removed')
const openUrl = computed(() => urlAt(undefined))
const openTooltip = computed(() =>
  deleted.value ? t('streamB.openTheWholeFileAsItWas.da1a9d') : t('streamB.openTheWholeFile.2728cd')
)

function urlAt(line: number | undefined): string | null {
  const item = linker?.item()
  const sha = deleted.value ? props.refs?.base : props.refs?.head
  if ((!item && !source.value) || !sha) return null
  return (
    source.value?.navigation.file(sha, props.file.path, line) ??
    fileUrl(item, sha, props.file.path, line)
  )
}

const fileName = computed(() => props.file.path.split('/').pop() ?? props.file.path)

/** The folders above the file, each a link to its listing at the commit the file opens at. */
const folders = computed(() => {
  const item = linker?.item()
  const sha = deleted.value ? props.refs?.base : props.refs?.head
  if ((!item && !source.value) || !sha) return []
  return ancestors(props.file.path).map((path) => ({
    name: path.split('/').pop() ?? path,
    url: source.value?.navigation.folder(sha, path) ?? treeUrl(item, sha, path),
  }))
})

const openFolder = (evt: MouseEvent, url: string) => {
  // Obsidian's link handling may have taken it already, when links open in tabs.
  if (evt.defaultPrevented) return
  evt.preventDefault()
  const pane = /^https?:\/\//i.test(url) ? githubLinkClick(evt, false) : paneForClick(evt, false)
  if (pane === 'browser' || pane === null) openExternal(url, '_external')
  else emit('open', url, pane)
}

/** The line to open at, now: the selection's, or the one in view. */
function currentLine(): number | undefined {
  const side = deleted.value ? 'old' : 'new'
  const picked = selectedLines.value?.from ?? viewer?.lineInView() ?? null
  return picked === null ? undefined : lineOnSide(lines.value, picked - 1, side)
}

const currentUrl = () => urlAt(currentLine())

const pathLink = ref<HTMLAnchorElement>()
/** The link's address follows the selection and the scroll; it is read when it is used. */
const refreshLink = () => {
  const url = currentUrl()
  if (url && pathLink.value) pathLink.value.setAttribute('href', url)
}

const openFile = (evt: MouseEvent) => {
  const url = currentUrl()
  if (!url) return
  const pane = paneForClick(evt, false)
  if (pane === null) openExternal(url)
  else emit('open', url, pane)
}

let unpin = () => {}

/** The marked line, or the file itself when the link names no line the diff shows. */
const reveal = async () => {
  await nextTick()
  unpin()
  if (!root.value) return
  // A refresh can reuse this row while replacing its editor. Resolve the current
  // viewer on each measurement instead of retaining one that draw() destroys.
  unpin =
    highlight.value.length && viewer
      ? pinIntoView(root.value, () => viewer?.targetTop() ?? null, LINE_CONTEXT)
      : pinIntoView(
          root.value,
          elementTop(() => root.value)
        )
}

const toggle = (event?: Event) => {
  // The path is text to copy: a drag over it ends in a click on the head, which is not a toggle.
  const head = event?.type === 'click' ? (event.currentTarget as HTMLElement | null) : null
  const selection = head?.ownerDocument.getSelection()
  if (head && selection && !selection.isCollapsed && head.contains(selection.anchorNode)) return
  expanded.value = !expanded.value
}

watch(expanded, (open): void => {
  if (screen) markExpanded(screen, props.file.path, open)
  if (!open) clearOwnSelection()
  void draw()
})
// Pointed at a review comment in this file after it was drawn closed.
watch(
  () => props.initiallyOpen,
  (open) => {
    if (open) expanded.value = true
  }
)
watch(
  () => props.anchor,
  async (a) => {
    if (!a) return
    expanded.value = true
    await draw()
    await reveal()
  }
)

onMounted(async () => {
  if (screen && expanded.value) markExpanded(screen, props.file.path, true)
  await draw()
  if (props.anchor) await reveal()
})

onBeforeUnmount(() => {
  unpin()
  viewer?.destroy()
  viewer = null
  if (screen) markExpanded(screen, props.file.path, false)
  clearOwnSelection()
})
</script>

<style lang="scss">
.abele-github-file {
  border: 1px solid var(--background-modifier-border);
  border-radius: var(--radius-m);
  // Clip rounded corners without introducing a scroll container that traps the sticky head.
  overflow: clip;

  .cm-line {
    scroll-margin-top: calc(var(--abele-github-file-header-height, 0px) + var(--size-4-2));
  }

  &_target {
    border-color: var(--interactive-accent);
  }

  &__head {
    position: sticky;
    top: calc(-1 * var(--size-4-3));
    z-index: 1;
    border-bottom: 1px solid var(--background-modifier-border);
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--size-4-1) var(--size-4-2);
    padding: var(--size-4-2);
    background: var(--background-secondary);
    cursor: var(--cursor);
    font-size: var(--font-ui-small);
  }

  &__path {
    flex: 1 1 12em;
    min-width: 0;
    font-family: var(--font-monospace);
    overflow-wrap: anywhere;
  }

  &__path-link,
  &__folder-link {
    color: inherit;
    text-decoration: none;

    &:hover {
      color: var(--link-external-color-hover);
      text-decoration: underline;
    }
  }

  &__previous {
    color: var(--text-muted);
  }

  &__stats {
    display: flex;
    gap: var(--size-4-1);
    font-family: var(--font-monospace);
  }

  &__add {
    color: var(--color-green);
  }

  &__del {
    color: var(--color-red);
  }

  &__comment-count {
    color: var(--text-muted);
  }

  &__note {
    padding: var(--size-4-2);
    color: var(--text-muted);
    font-size: var(--font-ui-small);
  }

  &__comments {
    display: flex;
    flex-direction: column;
    gap: var(--size-4-2);
    padding: var(--size-4-2);
    border-top: 1px solid var(--background-modifier-border);
  }
}

.abele-github-code {
  font-size: var(--code-size);

  .cm-editor {
    background: var(--background-primary);
  }

  .cm-editor.cm-focused {
    outline: none;
  }

  .cm-content,
  .cm-gutters {
    font-family: var(--font-monospace);
  }

  .cm-gutters {
    background: var(--background-primary-alt);
    color: var(--text-faint);
    border-right: 1px solid var(--background-modifier-border);
  }

  .cm-gutterElement {
    padding: 0 var(--size-4-1);
    text-align: right;
  }

  // A line number selects its line, as on GitHub.
  .abele-github-code__gutter .cm-gutterElement,
  .cm-lineNumbers .cm-gutterElement {
    cursor: var(--cursor-link);
  }

  // The bar under a selection sits in the editor's text, which keeps its spacing.
  &__bar {
    white-space: normal;
    cursor: default;
  }

  &__line_add {
    background: color-mix(in srgb, var(--color-green) 15%, transparent);
  }

  &__line_del {
    background: color-mix(in srgb, var(--color-red) 15%, transparent);
  }

  &__line_hunk {
    background: color-mix(in srgb, var(--color-blue) 10%, transparent);

    &,
    & span {
      color: var(--text-muted);
    }
  }

  &__line_target {
    box-shadow: inset var(--size-4-1) 0 0 var(--interactive-accent);
    background: color-mix(in srgb, var(--color-yellow) 20%, transparent);
  }
}
</style>
