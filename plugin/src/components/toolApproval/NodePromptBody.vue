<template>
  <div v-if="backgroundWake" class="mod-muted">
    {{ t('chat.backgroundTasks') }} · {{ backgroundWake }}
  </div>
  <div v-if="location && !justified" class="abele-tool-approval__path">
    {{ managerApproval ? visibleText(location) : location }}
  </div>
  <Diff
    v-for="(diff, index) in diffs ?? []"
    :key="index"
    :text-left="diff.old"
    :text-right="diff.new"
    :path="diff.path"
  />
  <div v-if="managerApproval" data-manager-approval>
    <code v-if="integrationLine" data-manager-command
      >{{ integrationLine.source }}
      <span class="abele-integration-head">{{ integrationLine.sourceHead }}</span> →
      {{ integrationLine.target }}
      <span class="abele-integration-head">{{ integrationLine.targetHead }}</span></code
    >
    <code v-else data-manager-command>{{
      managerApproval.argv ? commandLine(managerApproval.argv) : managerApproval.command
    }}</code>
    <MetaLine
      v-if="integrationLine?.rebase"
      :facts="[
        {
          key: 'rebase',
          value: t('streamB.rebaseOnto.c43878', { v0: integrationLine.target }),
        },
      ]"
    />
    <p v-if="managerApproval.reason">{{ managerApproval.reason }}</p>
    <div v-if="managerApproval.folder" class="abele-tool-approval__folder" data-command-folder>
      <Icon icon="folder" size="xs" :interactive="false" />
      <span class="abele-command-folder" :title="managerApproval.folder">{{
        folderLabel || commandFolder(managerApproval.folder)
      }}</span>
    </div>
    <MetaLine
      v-if="nodePrompt?.input?.method === 'git.v1.integrate' && !nodePrompt.input.context_id"
      :facts="[{ key: '0', value: t('node.manager.integrationLegacyApproval') }]"
      data-integration-compatibility
    />
    <Disclosure
      v-model="originalOpen"
      :label="t('streamB.originalAction.67ccdf')"
      data-manager-evidence
    >
      <pre class="abele-tool-approval__code"><code>{{ managerApproval.evidence }}</code></pre>
    </Disclosure>
  </div>
  <template v-else>
    <code data-node-command>{{
      nodeCommand === undefined ? toolSummary(message) : visibleText(nodeCommand)
    }}</code>
    <pre
      v-if="typeof nodePrompt.input?.content === 'string'"
      class="abele-tool-approval__code"
    ><code>{{ nodePrompt.input.content }}</code></pre>
    <Disclosure v-model="originalOpen" :label="t('streamB.originalAction.67ccdf')">
      <pre
        class="abele-tool-approval__code"
      ><code>{{ visibleJson(nodePrompt.input, 2) }}</code></pre>
    </Disclosure>
  </template>
  <Dropdown
    v-if="nodePrompt.kind === 'select'"
    v-model="answer"
    :disabled="disabled || !!answerState"
    :aria-label="t('streamB.questionAnswer.e9700c')"
    :options="[
      { value: '', display: t('streamB.chooseAnAnswer.8cf0e3') },
      ...(nodePrompt.options ?? []).map((value) => ({ value, display: value })),
    ]"
  />
  <Input
    v-if="nodePrompt.kind === 'input'"
    v-model="answer"
    as-text-area
    :disabled="disabled || !!answerState"
    :aria-label="t('streamB.questionAnswer.e9700c')"
  />
  <div v-if="answerState && nodePrompt.state === 'pending'" role="status">
    {{
      t('streamBMeta.7c3c58a4a0', {
        p0: answerState.choice === 'allow' ? t('streamB.allow.e213c1') : t('streamB.deny.05a2d7'),
      })
    }}
    <template v-if="answerState.value !== undefined"> · {{ answerState.value }}</template>
    <template v-if="answerState.state === 'pending'">{{
      t('streamB.waitingForConfirmation.bc8582')
    }}</template>
    <template v-if="answerState.error"
      >{{ t('streamB.notAccepted.0f11a8') }} {{ answerState.error }}</template
    >
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { t } from '@/i18n'
import { toolSummary, commandText } from '@/ai/toolLine'
import type { ChatMessage } from '@/ai/types'
import { commandLine, commandFolder } from '@/node/commandPresentation'
import Diff from '../Diff.vue'
import Disclosure from '../obsidian/Disclosure.vue'
import Dropdown from '../obsidian/Dropdown.vue'
import Icon from '../obsidian/Icon.vue'
import Input from '../obsidian/Input.vue'
import MetaLine from '../obsidian/MetaLine.vue'
import {
  describeIntegration,
  visibleJson,
  visibleText,
  type describeManagerApproval,
} from './commandEvidence'

/** What a node's own request asks, and the answer being given to it. The card decides. */
const props = defineProps<{
  message: ChatMessage
  nodePrompt: import('@abele/node-client').Prompt
  managerApproval: ReturnType<typeof describeManagerApproval>
  /** The card's heading already says why, so the place is not repeated above the command. */
  justified: boolean
  disabled?: boolean
  location?: string
  folderLabel?: string
  answerState?: import('@/node/promptAnswers').PromptAnswerState
  diffs?: { path: string; old: string; new: string }[]
}>()
const answer = defineModel<string>('answer', { required: true })
const originalOpen = defineModel<boolean>('originalOpen', { required: true })

const nodeCommand = computed(() => {
  return commandText(props.nodePrompt.input)
})
const integrationLine = computed(() => describeIntegration(props.nodePrompt))
const backgroundWake = computed(() => {
  if (!props.managerApproval && props.message.toolName !== 'node_command_run') return ''
  const policy = props.message.toolParams?.background as
    | {
        wake?: string
        contains?: string
        stream?: string
      }
    | undefined
  if (!policy) return ''
  return policy.wake === 'output'
    ? [t('chat.backgroundWake'), policy.stream, policy.contains].filter(Boolean).join(' · ')
    : t('chat.backgroundDone', { count: 1 })
})
</script>
