<template>
  <ObsidianModal :title="t('screens.protocol.title')" size="wide" @close="emit('close')">
    <div class="abele-protocol-write">
      <p>
        {{
          t(
            write.creates
              ? 'screens.protocol.asksCreate'
              : write.mode === 'replace'
                ? 'screens.protocol.asksReplace'
                : 'screens.protocol.asksAdd'
          )
        }}
      </p>
      <code class="abele-protocol-write__path">{{ write.path }}</code>
      <details v-if="write.current !== null && write.mode === 'replace'">
        <summary>{{ t('screens.protocol.current') }}</summary>
        <pre>{{ write.current }}</pre>
      </details>
      <p>{{ t('screens.protocol.after') }}</p>
      <pre>{{ write.content }}</pre>
    </div>
    <template #footer>
      <Button
        :text="t('kit.cancel')"
        :tooltip="t('screens.protocol.cancelTip')"
        @click="emit('close')"
      />
      <Button
        :text="write.mode === 'replace' ? t('screens.protocol.replace') : t('screens.protocol.add')"
        :warning="write.mode === 'replace'"
        :accent="write.mode !== 'replace'"
        :tooltip="t('screens.protocol.writeTip')"
        @click="accept"
      />
    </template>
  </ObsidianModal>
</template>

<script setup lang="ts">
import { t } from '@/i18n'
import ObsidianModal from '../obsidian/Modal.vue'
import Button from '../obsidian/Button.vue'
import type { ProtocolWrite } from '@/helpers/protocolWrite'
defineProps<{ write: ProtocolWrite }>()
const emit = defineEmits<{ (e: 'confirm'): void; (e: 'close'): void }>()
function accept(): void {
  emit('confirm')
  emit('close')
}
</script>

<style scoped>
.abele-protocol-write {
  min-width: 0;
}
.abele-protocol-write__path,
.abele-protocol-write pre {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
</style>
