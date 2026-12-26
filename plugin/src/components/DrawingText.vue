<template>
  <span ref="host">
    <template v-if="formula === undefined">
      <template v-for="(run, index) in runs" :key="index">
        <sub v-if="run.script === 'sub'">{{ run.text }}</sub>
        <sup v-else-if="run.script === 'super'">{{ run.text }}</sup>
        <template v-else>{{ run.text }}</template>
      </template>
    </template>
  </span>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { finishRenderMath, loadMathJax, renderMath } from 'obsidian'
import { parseMathLabel } from '@/math/labels'
import { trackPrintTask } from '@/markdown/printReady'

const { text } = defineProps<{ text: string }>()
const emit = defineEmits<{ measured: [] }>()
const host = ref<HTMLElement>()
const formula = computed(() => /^\$([^$]+)\$$/s.exec(text)?.[1])
const runs = computed(() => parseMathLabel(text))

onMounted(() => {
  const element = host.value
  const source = formula.value
  if (!element || source === undefined) return
  const work = (async () => {
    try {
      await loadMathJax()
      const math = renderMath(source, false)
      element.replaceChildren(element.ownerDocument.adoptNode(math))
      await finishRenderMath()
    } catch {
      element.textContent = source
    } finally {
      emit('measured')
    }
  })()
  trackPrintTask(element, work)
})
</script>
