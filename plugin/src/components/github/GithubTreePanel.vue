<template>
  <aside
    ref="panel"
    class="abele-github-tree"
    :aria-label="t('streamB.theRepositorySFiles.09d59f')"
  >
    <div class="abele-github-tree__head">
      <span class="abele-github-tree__title">{{ t('streamB.files.abc7e9') }}</span>
      <Badge v-if="version" :text="shortRef(version.ref)" />
      <Icon
        class="abele-github-tree__close"
        icon="x"
        :tooltip="t('streamB.closeTheFileTree.e79881')"
        @click="emit('close')"
      />
    </div>
    <Tabs v-if="comparisonIndex" v-model="projectMode" :tabs="projectModes" level="secondary" />
    <Search
      v-model="query"
      class="abele-github-tree__filter"
      :placeholder="t('streamB.filterByName.6e35e2')"
    />
    <div ref="body" class="abele-github-tree__body">
      <div v-if="error" class="abele-github-tree__error">
        <GithubNotice :text="error" @retry="load" />
      </div>
      <EmptyState v-else-if="!tree" :text="t('streamB.loadingTheFiles.83257e')" />
      <template v-else>
        <div
          v-if="tree.truncated && query && (!comparisonIndex || projectMode === 'all')"
          class="abele-github-tree__note"
        >
          {{ t('streamB.theRepositoryIsTooLargeToList.6d980c') }}
        </div>
        <div v-if="query && !filtered?.matches" class="abele-github-tree__note">
          {{ t('streamBMeta.dba9469b3c', { p0: String(query.trim()) }) }}
        </div>
        <div v-else-if="filtered?.capped" class="abele-github-tree__note">
          {{ t('streamBMeta.2e603f4889', { p0: String(filtered.matches) }) }}
        </div>
        <div role="tree">
          <GithubTreeNode
            v-for="child in paged.visible.value"
            :key="`${child.kind}:${child.path}`"
            :node="child"
            :expanded="shownOpen"
            :current="current?.path ?? null"
            :current-kind="current?.kind"
            :changes="changeLabels"
            :count-retry="countEpoch"
            @visible="requestCounts"
            @pick="pick"
            @page="(n: TreeNode) => openFolder(n, false)"
          />
          <div v-if="paged.hasMore.value" ref="sentinel" class="abele-github-tree__note">
            {{
              t('streamBMeta.42adc2e400', {
                p0: String(paged.total.value - paged.visible.value.length),
              })
            }}
          </div>
        </div>
      </template>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { presentUiError } from '@/i18n/streamBErrors'
import { t } from '@/i18n'
import { openExternal } from '@/helpers/openExternal'
import { computed, nextTick, onBeforeUnmount, reactive, ref, shallowRef, watch } from 'vue'
import Tabs from '../obsidian/Tabs.vue'
import { type ComparisonIndex } from '@/github/comparison/service'
import { projectTree } from '@/github/comparison/trees'
import {
  findNode as findTargetNode,
  adoptChildren,
  ancestors,
  filterTree,
  findNode,
  type TreeNode,
} from '@/github/tree/fileTree'
import { Keymap, type PaneType } from 'obsidian'
import Badge from '../obsidian/Badge.vue'
import EmptyState from '../obsidian/EmptyState.vue'
import Icon from '../obsidian/Icon.vue'
import Search from '../obsidian/Search.vue'
import GithubNotice from './GithubNotice.vue'
import GithubTreeNode from './GithubTreeNode.vue'
import type { GithubClient } from '@/github/client'
import { paneForClick } from '@/github/links'
import { usePagedList } from '@/composables/usePagedList'

import { useRepositorySource } from '@/repository/context'
import type { RepositoryTree } from '@/repository/source'

/**
 * The repository's files beside what a tab shows, at the version it shows: a pull request's head,
 * a commit, the ref a file or a folder was read at, the default branch for an issue. The file on
 * screen is marked and its folders are open; a name filter narrows the tree; a click on a file
 * opens it at that same version, by the clicks of any link here.
 *
 * Beside the content on a wide screen; over it, as a drawer, on a narrow one — a phone's code is
 * never squeezed to make room.
 */
const props = defineProps<{
  repo: { host: string; owner: string; repo: string }
  client?: GithubClient
  /** Changes when the version does; empty while the tab does not know it yet. */
  versionKey: string
  /** The branch, tag or commit links are made at, and the commit the tree is read at. */
  resolve: () => Promise<{ ref: string; sha: string }>
  /** What the tab shows, to mark: a file, or a folder. */
  current: { path: string; kind: 'file' | 'dir' } | null
  comparison?: ComparisonIndex
  baseSha?: string
  retryCounts?: number
}>()

const emit = defineEmits<{
  /** A file to open; `overlaid` when the panel covers the content, and should get out of the way. */
  (e: 'open', url: string, pane: PaneType | false, overlaid: boolean): void
  (e: 'close'): void
}>()

const source = useRepositorySource(
  () => props.client,
  () => props.repo
)
const panel = ref<HTMLElement>()
const body = ref<HTMLElement>()
const tree = shallowRef<RepositoryTree | null>(null)
const version = ref<{ ref: string; sha: string } | null>(null)
const error = ref<string | null>(null)
const query = ref('')
const comparisonIndex = shallowRef<ComparisonIndex | null>(null)
const projectMode = ref('all')
const countEpoch = ref(0)
const treeRef = (version: { ref: string; sha: string }) =>
  source.value.identity.provider === 'node' && version.ref === 'Working tree'
    ? version.ref
    : version.sha
watch(
  () => props.retryCounts,
  () => {
    for (const [path, count] of comparisonIndex.value?.counts ?? []) {
      if (count.state === 'unavailable') comparisonIndex.value?.counts.delete(path)
    }
    countEpoch.value++
  }
)
const projectModes = [
  { id: 'all', label: t('streamB.allFiles.866956') },
  { id: 'changed', label: t('streamB.changedFiles.5d4041') },
]
let cancellation = new AbortController()
const changeLabels = computed(() => {
  const index = comparisonIndex.value,
    labels = new Map<string, string>()
  for (const row of index?.changes ?? []) {
    const count = index.counts.get(row.path)
    const stats =
      count?.state === 'ready'
        ? `+${count.additions} −${count.deletions}`
        : count?.state === 'unavailable'
          ? '—'
          : '…'
    labels.set(`${(row.target ?? row.base).kind}:${row.path}`, `${row.status} ${stats}`)
    for (const ancestor of ancestors(row.path)) labels.set(`dir:${ancestor}`, 'changed')
  }
  return labels
})
const requestCounts = (path: string) => {
  const index = comparisonIndex.value
  if (!index || index.counts.has(path) || !index.changes.some((c) => c.path === path)) return
  void source.value.comparisonFile(index, path, false, cancellation.signal).catch(() => {})
}
onBeforeUnmount(() => {
  generation++
  cancellation.abort()
})

/** The folders open in the tree, and — while filtering — in the filtered one. */
const expanded = reactive(new Set<string>())
const filterOpen = reactive(new Set<string>())

let generation = 0
const load = async () => {
  const mine = ++generation
  cancellation.abort()
  cancellation = new AbortController()
  const signal = cancellation.signal
  error.value = null
  if (!props.versionKey) return
  try {
    const v = props.comparison
      ? { ref: props.comparison.targetSha, sha: props.comparison.targetSha }
      : await props.resolve()
    const index =
      props.comparison ??
      (props.baseSha ? await source.value.comparison(props.baseSha, v.sha, signal) : null)
    const translationItem = index?.target ?? (await source.value.tree(treeRef(v)))
    if (mine !== generation) return
    version.value = index ? { ref: index.targetSha, sha: index.targetSha } : v
    comparisonIndex.value = index
    tree.value = translationItem
    void showCurrent()
  } catch (e) {
    if (mine !== generation) return
    console.debug('[Abele] GitHub file tree failed', e)
    error.value = presentUiError(e)
  }
}
/**
 * A node's current files are read again whenever they change on disk, each time under a new
 * observation: the same tree, not another version. It is read beside the one on screen and
 * swapped in with every open folder read again, so nothing collapses, scrolls or flashes.
 */
const workingKey = (key: string) =>
  source.value?.identity.provider === 'node' ? key.replace(/@working-[\w-]+$/, '@working') : null
const refreshInPlace = async () => {
  const mine = ++generation
  const shown = tree.value
  try {
    const v = await props.resolve()
    const next = await source.value.tree(treeRef(v))
    const read = async (paths: string[]) => {
      for (const path of paths.sort((a, b) => a.split('/').length - b.split('/').length)) {
        const node = findNode(next.root, path)
        if (node?.kind === 'dir' && !node.children) await next.expand(node)
      }
    }
    await read([...expanded])
    if (mine !== generation) return
    if (shown) adoptChildren(shown.root, next.root)
    version.value = v
    tree.value = next
    // A folder opened while this was read was read into the tree it replaces.
    await read([...expanded])
  } catch (e) {
    if (mine !== generation) return
    // The tree on screen stays: it is what was there a moment ago.
    console.debug('[Abele] GitHub file tree: refreshing the current files failed', e)
  }
}
watch(
  () => [props.versionKey, props.baseSha, props.comparison] as const,
  ([key, baseSha, comparison], previous) => {
    if (
      previous &&
      tree.value &&
      !comparison &&
      !previous[2] &&
      baseSha === previous[1] &&
      key !== previous[0] &&
      workingKey(key) !== null &&
      workingKey(key) === workingKey(previous[0])
    ) {
      // A tree its source patches from the node's change batches is already current.
      if (tree.value.live) {
        const mine = generation
        void props.resolve().then(
          (v) => {
            if (mine === generation) version.value = v
          },
          () => {}
        )
      } else {
        console.debug('[Abele] GitHub file tree: reading the current files again', {
          from: previous[0],
          to: key,
        })
        void refreshInPlace()
      }
      return
    }
    tree.value = null
    comparisonIndex.value = null
    version.value = null
    expanded.clear()
    void load()
  },
  { immediate: true }
)

const projectRoot = computed(() =>
  tree.value
    ? comparisonIndex.value
      ? projectTree(tree.value.root, comparisonIndex.value.changes, projectMode.value === 'changed')
      : tree.value.root
    : null
)
const filtered = computed(() =>
  projectRoot.value && query.value.trim() ? filterTree(projectRoot.value, query.value) : null
)
watch(filtered, (f) => {
  filterOpen.clear()
  for (const path of f?.open ?? []) filterOpen.add(path)
})
const shownOpen = computed(() => (filtered.value ? filterOpen : expanded))
const shownRoot = computed<TreeNode | null>(() => filtered.value?.root ?? projectRoot.value)

const paged = usePagedList(() => shownRoot.value?.children ?? [], 200)
const sentinel = paged.sentinel

/** The file on screen: its folders opened, read first where the tree is read a folder at a time. */
async function showCurrent() {
  const translationItem = tree.value
  const c = props.current
  if (!translationItem || !c) return
  try {
    await translationItem.reveal(c.path)
    const folder = c.kind === 'dir' ? findNode(translationItem.root, c.path) : null
    if (folder) await translationItem.expand(folder)
  } catch (e) {
    console.debug('[Abele] GitHub file tree: a folder did not load', e)
  }
  if (translationItem !== tree.value) return
  for (const folder of ancestors(c.path)) expanded.add(folder)
  if (c.kind === 'dir' && c.path) expanded.add(c.path)
  await nextTick()
  const row = body.value?.querySelector<HTMLElement>(
    `.tree-item-self[data-path="${CSS.escape(c.path)}"]`
  )
  const box = body.value
  if (!row || !box) return
  // Within the panel only: scrolling the row into view would move the content beside it too.
  const top = row.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop
  if (top < box.scrollTop || top > box.scrollTop + box.clientHeight - row.offsetHeight) {
    box.scrollTop = Math.max(0, top - box.clientHeight / 3)
  }
}
watch(
  () => [props.current?.path, props.current?.kind],
  () => void showCurrent()
)

const shortRef = (ref: string) =>
  source.value?.identity.provider === 'node' && ref.startsWith('working-')
    ? t('streamB.currentFiles.eef7a2')
    : /^[0-9a-f]{40}$/i.test(ref)
      ? ref.slice(0, 7)
      : ref

/** Whether the panel lies over the content — a phone, a narrow pane — rather than beside it. */
const overlaid = () => {
  // The frame around the panel is what the narrow layout moves over the content.
  const el = panel.value?.parentElement ?? panel.value
  return !!el && el.ownerDocument.defaultView?.getComputedStyle(el).position === 'absolute'
}

/** A folder's page — its entries and README — in this tab, or in a new one. */
const openFolder = (node: TreeNode, pane: PaneType | false) => {
  if (!version.value || node.comparisonStatus) return
  emit('open', source.value.navigation.folder(version.value.ref, node.path), pane, overlaid())
}

/**
 * What a Mod-click on a folder asks for. A plain click folds it, so Mod is what opens its page:
 * in this tab; Mod+Shift in a new one, Mod+Alt a split, as elsewhere.
 */
function folderPane(event: MouseEvent): PaneType | false | null {
  const mod = Keymap.isModEvent(event)
  if (!mod) return null
  if (mod === true || mod === 'tab') return event.shiftKey ? 'tab' : false
  return mod
}

const pick = (node: TreeNode, event: MouseEvent) => {
  if (node.kind === 'dir') {
    const pane = folderPane(event)
    if (pane !== null && !node.comparisonStatus) return openFolder(node, pane)
    const open = shownOpen.value
    if (open.has(node.path)) open.delete(node.path)
    else {
      open.add(node.path)
      const targetNode = tree.value ? findTargetNode(tree.value.root, node.path) : null
      if (!targetNode || targetNode.kind !== 'dir') return
      tree.value?.expand(targetNode).catch((e: unknown) => {
        console.debug('[Abele] GitHub file tree: a folder did not load', e)
        open.delete(node.path)
      })
    }
    return
  }
  if (!version.value) return
  const url = source.value.navigation.file(version.value.ref, node.path)
  const pane = paneForClick(event, false)
  // A submodule is another repository, at a commit only GitHub's own page names.
  if (pane === null || (node.kind === 'submodule' && !comparisonIndex.value)) openExternal(url)
  else emit('open', url, pane, overlaid())
}
</script>

<style lang="scss">
.abele-github-tree {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-height: 0;
  background-color: var(--background-secondary);

  &__head {
    display: flex;
    align-items: center;
    gap: var(--size-4-2);
    padding: var(--size-4-2) var(--size-4-2) var(--size-4-1);
  }

  &__title {
    font-weight: var(--font-semibold);
    font-size: var(--font-ui-small);
    color: var(--text-muted);
  }

  &__close {
    margin-inline-start: auto;
  }

  &__filter {
    padding: 0 var(--size-4-2) var(--size-4-2);
  }

  &__body {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    // Room above the first row, so its glyph's light and focus ring are not cut by the edge.
    padding: var(--size-2-2) var(--size-4-2) var(--size-4-4);
  }

  &__note {
    padding: var(--size-4-1) var(--size-4-2);
    color: var(--text-faint);
    font-size: var(--font-ui-small);
  }

  &__error {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--size-4-2);
    white-space: pre-line;
    overflow-wrap: anywhere;
  }
}
</style>
