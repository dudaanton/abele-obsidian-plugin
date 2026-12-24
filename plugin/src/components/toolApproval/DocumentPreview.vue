<template>
  <!-- Write: an overwrite of a file that exists, so show what it does to it -->
  <template v-if="message.toolName === 'write'">
    <div class="abele-tool-approval__path">{{ params.path }}</div>
    <Diff
      v-if="currentContent !== null"
      :text-left="currentContent"
      :text-right="String(params.content || '')"
      :path="String(params.path || '')"
      class="abele-tool-approval__diff"
    />
    <pre
      v-else
      class="abele-tool-approval__code"
    ><code><SyntaxText :text="String(params.content || '')" :path="String(params.path || params.file_path || '')" /></code></pre>
  </template>

  <template v-else-if="message.toolName === 'docx_edit' || message.toolName === 'xlsx_write'">
    <div class="abele-tool-approval__path">{{ params.path }}</div>
    <Diff
      v-if="wordPreview"
      :text-left="wordPreview.old"
      :text-right="wordPreview.new"
      class="abele-tool-approval__diff"
    />
    <div v-else>{{ wordPreviewError || t('streamB.preparingOfficeEditPreview.bf8daa') }}</div>
    <pre class="abele-tool-approval__code"><code>{{ JSON.stringify(params, null, 2) }}</code></pre>
  </template>

  <template v-else-if="message.toolName === 'deck_create' || message.toolName === 'deck_edit'">
    <div class="abele-tool-approval__path">{{ params.path }}</div>
    <Diff
      v-if="deckPreview"
      :text-left="deckPreview.old"
      :text-right="deckPreview.new"
      class="abele-tool-approval__diff"
    />
    <div v-else>
      {{ deckPreviewError || t('streamB.preparingPresentationEditPreview.5f5c0f') }}
    </div>
  </template>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import { TFile } from 'obsidian'
import { t } from '@/i18n'
import { errorWords } from '@/i18n/saidWords'
import type { ChatSession } from '@/ai/ChatSession'
import type { ChatMessage } from '@/ai/types'
import { prepareDeckCreate, prepareSlideEdit, type SlideEdit } from '@/slides/core/edit'
import { prepareWorkbookChange } from '@/spreadsheet/vaultAdapter'
import type { WorkbookEdit } from '@/spreadsheet/edit'
import { GlobalStore } from '@/stores/GlobalStore'
import { prepareWordChange } from '@/word/vaultAdapter'
import type { WordEdit } from '@/word/edit'
import Diff from '../Diff.vue'
import SyntaxText from '../SyntaxText.vue'

const props = defineProps<{
  message: ChatMessage
  params: Record<string, unknown>
  /** The arguments with the edit being typed applied: a deck shows what would be allowed now. */
  effectiveParams: Record<string, unknown>
  session: ChatSession | null | undefined
  /** Asked through a node: nothing is read or worked out here. */
  nodeCall: boolean
  read: (file: TFile) => Promise<string>
}>()

/**
 * What the file being written holds right now, or null when there is nothing to compare
 * against — the path names no file, or reading it failed.
 *
 * `write` replaces a file whole, and it only accepts a file that already exists: shown as
 * plain content, its preview says what the file will contain but not what is being taken
 * away. A diff answers the question actually being asked for approval. `create`, whose file
 * does not exist yet, keeps the plain preview: there is nothing to diff against.
 */
const currentContent = ref<string | null>(null)

watch(
  () => [props.message.toolName, props.params.path] as const,
  ([toolName, path]) => {
    currentContent.value = null
    if (props.nodeCall || toolName !== 'write' || typeof path !== 'string' || !path) return

    const { app } = GlobalStore.getInstance()
    const file = app.vault.getAbstractFileByPath(path)
    if (!(file instanceof TFile)) return

    void props
      .read(file)
      .then((content) => {
        // The path can change while the read is in flight; a stale answer must not land.
        if (props.params.path === path) currentContent.value = content
      })
      .catch(() => {
        // An unreadable file is not worth an error in an approval prompt — it falls back to
        // showing the content that would be written.
      })
  },
  { immediate: true }
)

const wordPreview = ref<{ old: string; new: string } | null>(null)
const wordPreviewError = ref('')
let wordPreviewVersion = 0
watch(
  () => JSON.stringify(props.params),
  async () => {
    const version = ++wordPreviewVersion
    wordPreview.value = null
    wordPreviewError.value = ''
    if (props.nodeCall || !['docx_edit', 'xlsx_write'].includes(props.message.toolName ?? ''))
      return
    try {
      const path = String(props.params.path || '')
      if (!props.session?.scopeResolver.isInScope(path))
        throw new Error(t('streamB.documentIsOutsideThisChatSScope.e410dd'))
      if (
        ['image_insert', 'image_replace'].includes(String(props.params.operation)) &&
        !props.session.scopeResolver.isInScope(String(props.params.image_path || ''))
      )
        throw new Error(t('streamB.imageIsOutsideThisChatSScope.06fe27'))
      const app = GlobalStore.getInstance().app
      const file = app.vault.getAbstractFileByPath(path)
      if (!(file instanceof TFile)) throw new Error(t('streamB.documentNotFound.271799'))
      if (!props.session.scopeResolver.isInScope(file.path))
        throw new Error(t('streamB.documentIsOutsideThisChatSScope.e410dd'))
      const prepared =
        props.message.toolName === 'xlsx_write'
          ? await prepareWorkbookChange(
              app,
              file,
              props.params as unknown as WorkbookEdit,
              String(props.params.revision || '')
            )
          : await prepareWordChange(
              app,
              file,
              props.params as unknown as WordEdit,
              String(props.params.revision || '')
            )
      if (version === wordPreviewVersion) wordPreview.value = prepared.diff
    } catch (error) {
      if (version === wordPreviewVersion) wordPreviewError.value = errorWords(error)
    }
  },
  { immediate: true }
)

const deckPreview = ref<{ old: string; new: string } | null>(null)
const deckPreviewError = ref('')
let deckPreviewVersion = 0
watch(
  () => [props.message.toolName, JSON.stringify(props.effectiveParams)],
  async () => {
    const version = ++deckPreviewVersion
    deckPreview.value = null
    deckPreviewError.value = ''
    const name = props.message.toolName
    if (props.nodeCall || (name !== 'deck_create' && name !== 'deck_edit')) return
    try {
      const p = props.effectiveParams
      let old = ''
      if (name === 'deck_edit') {
        if (!props.session?.scopeResolver.isInScope(String(p.path || '')))
          throw new Error(t('streamB.presentationIsOutsideThisChatSScope.9783f3'))
        const app = GlobalStore.getInstance().app
        const file = app.vault.getAbstractFileByPath(String(p.path || ''))
        if (!(file instanceof TFile)) throw new Error(t('streamB.presentationNotFound.427397'))
        old = await props.read(file)
      }
      const next =
        name === 'deck_create'
          ? prepareDeckCreate(p)
          : prepareSlideEdit(old, p as unknown as SlideEdit)
      if (version === deckPreviewVersion) deckPreview.value = { old, new: next }
    } catch (error) {
      if (version === deckPreviewVersion) deckPreviewError.value = errorWords(error)
    }
  },
  { immediate: true }
)
</script>
