<template>
  <div v-if="interruptedRun || question || failure" class="abele-local-attention">
    <div
      v-if="interruptedRun"
      class="abele-ai-chat__error"
      :data-attention-id="interruptedRun.id"
      tabindex="-1"
    >
      <span>{{ t('screens.attention.interrupted') }}</span>
      <button @click="retry">{{ t('streamB.continue.31fbef') }}</button>
    </div>
    <div
      v-if="question"
      class="abele-ai-chat__error"
      :data-attention-id="question.id"
      tabindex="-1"
    >
      <span>{{ t('screens.attention.notWaiting') }}</span>
      <p v-for="(item, index) in question.questions" :key="index">
        {{ item.question }} · {{ item.options.join(' · ') }}
        <span v-if="question.answers[index]">
          · {{ t('screens.attention.answer', { answer: question.answers[index] }) }}</span
        >
      </p>
      <button @click="composeAnswer">{{ t('screens.attention.continueMessage') }}</button>
    </div>
    <p v-if="failure" role="alert">{{ failure }}</p>
  </div>
</template>
<script setup lang="ts">
import { t } from '@/i18n'
import { nodeFailure } from '@/node/errorWords'
import { computed, ref } from 'vue'
import type { ChatSession } from '@/ai/ChatSession'
import { ChatService } from '@/ai/ChatService'
const props = defineProps<{ session: ChatSession }>()
const state = computed(() => props.session.attention?.value ?? {})
const question = computed(() =>
  state.value.question?.status === 'interrupted' ? state.value.question : null
)
const interruptedRun = computed(() =>
  state.value.run?.status === 'interrupted' && !question.value && !props.session.error?.value
    ? state.value.run
    : null
)
const failure = ref('')
const composeAnswer = () => {
  const saved = question.value
  if (!saved) return
  ChatService.getInstance().pendingInput.value = {
    tabId: props.session.id,
    focus: true,
    text:
      t('screens.attention.answerTo', {
        question: saved.questions[saved.currentIndex]?.question ?? '',
      }) + ' ',
  }
}
const retry = async () => {
  try {
    await props.session.retryRequest()
  } catch (error) {
    failure.value = nodeFailure(error, t('screens.attention.failed'))
  }
}
</script>
