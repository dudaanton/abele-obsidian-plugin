<template>
  <div class="abele-http-request__parts">
    <section v-for="part in parts" :key="part.id" class="abele-http-request__part">
      <FoldHeading
        :text="part.label"
        :count="part.count"
        collapsible
        :collapsed="folded.has(part.id)"
        @toggle="toggle(part.id)"
      />
      <template v-if="!folded.has(part.id)">
        <RequestPairs
          v-if="part.id === 'params' || part.id === 'headers'"
          :pairs="part.id === 'params' ? request.params : request.headers"
          :label="part.label"
          :adding="part.id === 'params' ? 'Add a parameter' : 'Add a header'"
          @change="(i, p) => changePair(part.id, i, p)"
          @remove="(i) => removePair(part.id, i)"
          @add="(p) => addPair(part.id, p)"
        />
        <!-- The body in the plugin's own code editor, coloured for its format; Mod+Enter sends. -->
        <CodeField
          v-else-if="part.id === 'body'"
          class="abele-http-request__body"
          :value="request.body?.text ?? ''"
          :path="`body.${!request.body || request.body.format === 'json' ? 'json' : 'txt'}`"
          :label="t('streamC.6ccaa6415b5ee449')"
          :placeholder="t('streamC.e5c6c6025a921a07')"
          @change="
            (text: string) =>
              emit('change', {
                ...request,
                body: { format: request.body?.format ?? 'json', text },
              })
          "
          @submit="emit('send')"
        />
        <!-- What earlier answers give it: each value as it came, under it the request and
             when; one not sent yet is red with a glyph that sends that request first. -->
        <div
          v-else-if="part.id === 'answers'"
          class="abele-http-request__captures"
          role="table"
          :aria-label="part.label"
        >
          <div
            v-for="c in captures"
            :key="c.expression"
            class="abele-http-pairs__row abele-http-request__capture"
            :class="{ 'abele-http-request__capture_missing': c.value === undefined }"
            role="row"
            :aria-label="c.expression"
          >
            <Icon icon="corner-down-right" size="xs" no-hover />
            <span class="abele-http-pairs__key abele-http-request__capture-name">{{ c.name }}</span>
            <span class="abele-http-request__capture-value">
              <template v-if="c.value !== undefined"
                ><code>{{ c.value }}</code>
                <span class="abele-http-request__capture-from">{{
                  [c.from.name, c.status, c.at].filter(Boolean).join(' · ')
                }}</span></template
              >
              <span v-else>{{ t('requests.capture.notSent', { name: c.from.name }) }}</span>
            </span>
            <Icon
              v-if="c.value === undefined"
              icon="send-horizontal"
              size="xs"
              :tooltip="t('requests.capture.sendFirst', { name: c.from.name })"
              @click="emit('send-first', c.from.id)"
            />
            <span v-else />
          </div>
        </div>
        <!-- A script named runs from here: its row opens it, the glyphs change it or take it
             off. With none, the row is the way to pick one, as Obsidian's own empty slots
             are: a plus and what it is for. -->
        <div v-else-if="part.id === 'scripts'" class="abele-http-request__rows">
          <template v-if="sourceScript">
            <span class="setting-item-description">{{ t('requests.file.scriptShown') }}</span>
            <GithubCode :text="sourceScript" path="response.js" />
          </template>
          <template v-for="when in ['before', 'after'] as const" :key="when" v-if="!request.origin">
            <TreeItem
              v-if="request.scripts[when]"
              flush
              :icon="scriptProblems[when] ? 'file-warning' : 'file-code'"
              :class="[
                'abele-http-request__script',
                { 'abele-http-request__script_problem': scriptProblems[when] },
              ]"
              :text="request.scripts[when]!"
              :note="WHEN[when]"
              :label="
                scriptProblems[when]
                  ? saidWords(scriptProblems[when]!)
                  : t('streamC.3d5ce0e92464fbb0', { v1: String(request.scripts[when]) })
              "
              @click="emit('open-script', request.scripts[when]!)"
            >
              <template #actions>
                <Icon
                  icon="arrow-left-right"
                  size="xs"
                  :tooltip="t('streamC.bd33ba8a6535f6eb', { v1: String(WHEN[when].toLowerCase()) })"
                  @click.stop="emit('pick-script', when)"
                />
                <Icon
                  icon="x"
                  size="xs"
                  :tooltip="t('streamC.5d8a9146b2d9c438')"
                  @click.stop="emit('remove-script', when)"
                />
              </template>
            </TreeItem>
            <TreeItem
              v-else
              flush
              class="abele-http-request__script_none"
              icon="plus"
              :text="WHEN[when]"
              :label="t('streamC.5d6bb3ded416d548', { v1: String(WHEN[when].toLowerCase()) })"
              @click="emit('pick-script', when)"
            />
          </template>
        </div>
        <div v-else class="abele-http-request__rows">
          <TreeItem v-for="(check, i) in request.checks" :key="i" flush plain :text="check.text">
            <template #end>
              <ResultMark
                v-if="check.passed !== undefined"
                :state="check.passed ? 'done' : 'error'"
                :text="check.passed ? t('streamC.7c376836146b9add') : t('streamC.867b3a58d506de5c')"
              />
            </template>
          </TreeItem>
        </div>
      </template>
    </section>
  </div>
</template>

<script setup lang="ts">
// Every part of a request is a fold, so a long body or a dozen headers never push the answer
// out of sight; what is folded is remembered for the tab.
import { computed, reactive, watch } from 'vue'
import { t } from '@/i18n'
import { saidWords } from '@/i18n/saidWords'
import GithubCode from '../../github/GithubCode.vue'
import CodeField from '../../obsidian/CodeField.vue'
import FoldHeading from '../../obsidian/FoldHeading.vue'
import Icon from '../../obsidian/Icon.vue'
import ResultMark from '../../obsidian/ResultMark.vue'
import TreeItem from '../../obsidian/TreeItem.vue'
import RequestPairs from './RequestPairs.vue'
import type { HttpCapture, HttpPair, HttpRequest } from './types'

const props = defineProps<{
  request: HttpRequest
  /** Values earlier answers give it, for a request read from a file of the project. */
  captures: HttpCapture[]
  /** The script written in the file it was read from. */
  sourceScript?: string
  /** Why a named script cannot run, when it cannot: gone, or not made to run around requests. */
  scriptProblems: { before?: string; after?: string }
}>()
const emit = defineEmits<{
  (e: 'change', request: HttpRequest): void
  (e: 'send'): void
  (e: 'open-script', name: string): void
  (e: 'pick-script', when: 'before' | 'after'): void
  (e: 'remove-script', when: 'before' | 'after'): void
  (e: 'send-first', id: string): void
}>()

const WHEN = {
  before: t('streamC.d733f8c9697720a6'),
  after: t('streamC.c01b93eb231f467d'),
} as const

// Scripts start folded, and so does every part with nothing in it: an empty request reads as
// its headings alone, and opening one shows the line to add the first.
const folded = reactive(new Set<string>())
const foldEmpty = () => {
  folded.clear()
  for (const part of parts.value) if (part.id === 'scripts' || part.count === 0) folded.add(part.id)
}
const toggle = (id: string) => (folded.has(id) ? folded.delete(id) : folded.add(id))

const parts = computed(() => [
  { id: 'params', label: t('streamC.7ffdd4b4c44c366a'), count: on(props.request.params) },
  {
    id: 'headers',
    label: t('settings.ai.McpServerModal.headers.194e9fe6'),
    count: on(props.request.headers),
  },
  ...(props.request.method === 'GET' || props.request.method === 'HEAD'
    ? []
    : [{ id: 'body', label: t('streamC.6ccaa6415b5ee449'), count: undefined }]),
  ...(props.captures.length
    ? [{ id: 'answers', label: t('requests.capture.title'), count: props.captures.length }]
    : []),
  {
    id: 'scripts',
    label: t('settings.tabs.scripts'),
    count: [props.request.scripts.before, props.request.scripts.after, props.sourceScript].filter(
      Boolean
    ).length,
  },
  {
    id: 'checks',
    label: t('settings.ai.InterceptorSettings.checks.de07d072'),
    count: props.request.checks.length,
  },
])
// Every line, the ones left out too: they are there to read and to switch back on.
const on = (pairs: HttpPair[]) => pairs.length
foldEmpty()
watch(() => props.request.id, foldEmpty)

function changePair(part: string, i: number, pair: HttpPair) {
  const key = part === 'params' ? 'params' : 'headers'
  emit('change', {
    ...props.request,
    [key]: props.request[key].map((p, j) => (j === i ? pair : p)),
  })
}
function removePair(part: string, i: number) {
  const key = part === 'params' ? 'params' : 'headers'
  emit('change', { ...props.request, [key]: props.request[key].filter((_, j) => j !== i) })
}
function addPair(part: string, pair: HttpPair) {
  const key = part === 'params' ? 'params' : 'headers'
  emit('change', { ...props.request, [key]: [...props.request[key], pair] })
}
</script>

<style lang="scss">
// A script that cannot run says so in red, its tooltip saying why; an empty slot is a quiet line.
.abele-http-request__script_problem .tree-item-inner {
  color: var(--text-error);
}
.abele-http-request__script_none {
  color: var(--text-faint);
}
// The rows light up past the column's edge, as the file explorer's do, so the words stay on it.
.abele-http-request__script > .tree-item-self,
.abele-http-request__script_none > .tree-item-self {
  margin-inline: calc(-1 * var(--size-2-3));
  padding-inline: var(--size-2-3);
}

// What earlier answers give: the pairs' own columns, the name muted, the value as it came and
// faint after it the request and when; red where that request was not sent yet.
.abele-http-request__capture {
  .abele-obsidian-icon:first-child {
    height: auto;
    padding: 0;
    color: var(--text-faint);
  }
}
.abele-http-request__capture-name {
  padding: var(--size-2-1) var(--size-2-2);
  font-family: var(--font-monospace);
  font-size: var(--font-ui-small);
}
.abele-http-request__capture-value {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0 var(--size-4-2);
  min-width: 0;
  padding: var(--size-2-1) var(--size-2-2);
  font-size: var(--font-ui-small);

  code {
    font-family: var(--font-monospace);
    color: var(--text-normal);
    overflow-wrap: anywhere;
  }
}
.abele-http-request__capture-from {
  color: var(--text-faint);
  font-size: var(--font-ui-smaller);
}
.abele-http-request__capture_missing .abele-http-request__capture-value {
  color: var(--text-error);
}

.abele-http-request__parts {
  display: flex;
  flex-direction: column;
  gap: var(--size-4-2);
}

.abele-http-request__part > .abele-fold-heading {
  margin-bottom: var(--size-2-2);
}
</style>
