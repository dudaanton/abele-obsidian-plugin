<template>
  <Modal :title="path" size="tall" @close="emit('close')">
    <pre tabindex="0">{{ text }}</pre>
  </Modal>
</template>

<script setup lang="ts">
import Modal from './obsidian/Modal.vue'
defineProps<{ path: string; text: string }>()
const emit = defineEmits<{ close: [] }>()
</script>
